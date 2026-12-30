import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, eq } from "drizzle-orm";
import { person, withClub } from "@/db";
import { getMemberRecord, getReviewedFields, MAX_ADDRESS_LENGTH, MAX_PERSON_NAME_LENGTH, MAX_PHONE_LENGTH, pendingChanges, selfServicePeople } from "@/lib/membership";
import { isModuleOn } from "@/lib/modules";
import type { SelfServiceField } from "@/lib/settings/club-values";
import { Alert, Button, TextField } from "@/ui";
import { SaveResult } from "../../../admin/SaveResult";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import styles from "../../members/members.module.css";
import { saveOwnDetails } from "../actions";
import { changeWords } from "../words";

export const dynamic = "force-dynamic";

const path = "/membership/me";
// After a refused save only the chosen person stays in the address, so a reload doesn't repeat the error.
const KEEP = ["person"];

/** The person the signed-in member may change (themselves by default), their stored details, what is reviewed and what waits; null for anyone else. */
async function load(clubId: string, me: string, chosen: string | undefined) {
  return withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "membership"))) return null;
    const people = await selfServicePeople(tx, me);
    const target = people.find((one) => one.personId === (chosen ?? me));
    if (!target) return null;
    const [[contact], record, reviewed, waiting] = await Promise.all([
      tx.select({ phone: person.phone, address: person.address }).from(person).where(and(eq(person.clubId, clubId), eq(person.id, target.personId))),
      getMemberRecord(tx, target.personId),
      getReviewedFields(tx),
      pendingChanges(tx, [target.personId]),
    ]);
    const stored: Record<SelfServiceField, string> = { name: target.name, phone: contact?.phone ?? "", address: contact?.address ?? "", callSign: record?.callSign ?? "" };
    return { target, stored, reviewed, waiting };
  });
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ person?: string }> }): Promise<Metadata> {
  const { clubId, person: me } = await viewer();
  const found = await load(clubId, me.id, (await searchParams).person);
  const t = await getTranslations("myMembership");
  return { title: found && !found.target.self ? t("editOtherTitle", { name: found.target.name }) : t("editTitle") };
}

// A member changes their own details, or a household member's as its primary member (P1-13, docs/specs/my-membership.md).
export default async function EditOwnDetailsPage({ searchParams }: { searchParams: Promise<{ person?: string; error?: string }> }) {
  const { clubId, person: me } = await viewer();
  const { person: chosen, error } = await searchParams;
  const found = await load(clubId, me.id, chosen);
  if (!found) notFound();
  const { target, stored, reviewed, waiting } = found;
  const t = await getTranslations("myMembership");
  const words = await changeWords();
  const text = error && Object.hasOwn(words.errors, error) ? words.errors[error] : undefined;
  const fieldError = text ? { field: error!.split(".")[0] as SelfServiceField, text } : null;
  const field = (key: SelfServiceField) => ({
    id: key,
    name: key,
    // aria validation: a server error marks the field but must not block the next save, as native validity would.
    validationBehavior: "aria" as const,
    defaultValue: stored[key],
    description: [target.self ? words.help[key] : words.helpOther[key], reviewed.includes(key) && t("reviewedHelp")].filter(Boolean).join(" "),
    ...(fieldError?.field === key && { isInvalid: true, errorMessage: fieldError.text }),
  });

  const fields = { name: field("name"), phone: field("phone"), address: field("address"), callSign: field("callSign") };

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{target.self ? t("editTitle") : t("editOtherTitle", { name: target.name })}</h1>
      </div>
      <form action={saveOwnDetails} className={styles.form}>
        {error && (
          <SaveResult keep={KEEP}>
            <Alert tone="danger" title={target.self ? t("failed") : t("failedFor", { name: target.name })}>
              {fieldError && (
                <a className={`ma-link ${styles.problem}`} href={`#${fieldError.field}`}>
                  {fieldError.text}
                </a>
              )}
              <p>{fieldError ? t("detailsReset") : t("failedFix")}</p>
            </Alert>
          </SaveResult>
        )}
        <p>{reviewed.length ? t("reviewedIntro", { fields: words.list(reviewed) }) : t("noneReviewed")}</p>
        {waiting.length > 0 && (
          <Alert tone="info" title={t("waitingTitle")}>
            <ul>
              {waiting.map((change) => (
                <li key={change.id}>{t("waitingItem", { field: words.field[change.field], value: change.newValue ?? t("empty") })}</li>
              ))}
            </ul>
          </Alert>
        )}
        <input type="hidden" name="personId" value={target.personId} />
        <TextField {...fields.name} autoComplete="off" maxLength={MAX_PERSON_NAME_LENGTH} label={words.field.name} />
        <TextField {...fields.phone} type="tel" autoComplete="off" maxLength={MAX_PHONE_LENGTH} label={words.field.phone} />
        <TextField {...fields.address} multiline autoComplete="off" maxLength={MAX_ADDRESS_LENGTH} label={words.field.address} />
        <TextField {...fields.callSign} autoComplete="off" maxLength={12} label={words.field.callSign} callsign />
        <div className={styles.actions}>
          <Link className="ma-btn" href={path}>
            {t("cancel")}
          </Link>
          <Button type="submit" variant="primary">
            {t("save")}
          </Button>
        </div>
      </form>
    </SignedInShell>
  );
}
