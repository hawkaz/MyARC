import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { getMemberImport, IMPORT_FIELDS, listImportMappings, PAYMENT_IMPORT_FIELDS, suggestMapping, suggestPaymentMapping } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import styles from "../import.module.css";
import { Steps } from "../Steps";
import { MatchForm, type Choices, type MatchGroup } from "./MatchForm";

export const dynamic = "force-dynamic";

const importPath = "/membership/import";

const GROUPS: MatchGroup[] = [
  { id: "person", fields: ["name", "firstName", "lastName", "email"] },
  { id: "record", fields: ["callSign", "licenseClass", "licenseExpiresOn", "arrlMember", "arrlExpiresOn"] },
  { id: "term", fields: ["membershipType", "startDate", "endDate", "status"] },
  { id: "household", fields: ["household", "householdRule"] },
];
const PAYMENT_GROUPS: MatchGroup[] = [
  { id: "payer", fields: ["callSign", "email", "name", "firstName", "lastName"] },
  { id: "payment", fields: ["paidOn", "amount", "fee", "purpose", "reference"] },
];

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("memberImport");
  return { title: `${t("steps.match")} – ${t("title")}` };
}

/** A matching as each field's column index in this file; a column the file doesn't have is left out. */
function choicesFor(header: string[], mapping: Record<string, string | undefined>, fields: readonly string[]): Choices {
  const choices: Choices = {};
  for (const field of fields) {
    const column = mapping[field];
    const index = column ? header.indexOf(column) : -1;
    choices[field] = index < 0 ? "-" : String(index);
  }
  return choices;
}

// Step 2 of the import wizard: match each column of the file to an import field (members or payments). Needs membership.manage.
export default async function MatchPage({ params }: { params: Promise<{ importId: string }> }) {
  const { clubId, person } = await viewer();
  const { importId } = await params;
  const data = await withClub(clubId, async (tx) => {
    if (!(await can(tx, person.id, "membership.manage"))) return null;
    const found = await getMemberImport(tx, importId);
    return found && { found, saved: await listImportMappings(tx, found.kind) };
  });
  if (!data) notFound();
  const { found, saved } = data;
  // Once started, an import's matching can't change: show where it is instead.
  if (found.status !== "draft") redirect(`/membership/import/${importId}/result`);
  const t = await getTranslations("memberImport");
  const examples = found.header.map((_, index) => found.rows.find((row) => row.cells[index])?.cells[index] ?? null);
  const payments = found.kind === "payments";
  const fields = payments ? PAYMENT_IMPORT_FIELDS : IMPORT_FIELDS;
  const mapping: Record<string, string | undefined> = Object.keys(found.mapping).length
    ? found.mapping
    : payments
      ? suggestPaymentMapping(found.header)
      : suggestMapping(found.header);
  return (
    <SignedInShell current={importPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        <Steps step={2} />
        <p>{t("matchIntro", { file: found.fileName })}</p>
        <MatchForm
          importId={importId}
          header={found.header}
          examples={examples}
          kind={found.kind}
          groups={payments ? PAYMENT_GROUPS : GROUPS}
          initial={choicesFor(found.header, mapping, fields)}
          saved={saved.map(({ id, name, mapping: savedMapping }) => ({
            id,
            name,
            choices: choicesFor(found.header, savedMapping, fields),
            missing: [...new Set(Object.values(savedMapping))].filter((column) => !found.header.includes(column)),
          }))}
          backHref={importPath}
        />
      </div>
    </SignedInShell>
  );
}
