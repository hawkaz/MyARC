import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { getSetting } from "@/lib/settings";
import { Alert } from "@/ui";
import { SaveResult } from "../../../admin/SaveResult";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import { loadMember } from "../load";
import { MemberSections } from "../MemberSections";
import styles from "../members.module.css";

export const dynamic = "force-dynamic";

const listPath = "/membership/members";

export async function generateMetadata({ params }: { params: Promise<{ personId: string }> }): Promise<Metadata> {
  const { clubId, person: me } = await viewer();
  const { personId } = await params;
  const data = await withClub(clubId, (tx) => loadMember(tx, clubId, me.id, personId));
  const t = await getTranslations("members");
  return { title: data ? t("pageTitle", { name: data.name }) : t("pageTitle", { name: "" }) };
}

// The member page (P1-14): the record, terms and household, behind membership.view.
export default async function MemberPage({ params, searchParams }: { params: Promise<{ personId: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { clubId, person: me } = await viewer();
  const { personId } = await params;
  const { saved } = await searchParams;
  const data = await withClub(clubId, (tx) => loadMember(tx, clubId, me.id, personId));
  if (!data) notFound();
  const t = await getTranslations("members");
  const timeZone = await getSetting(clubId, "club.timeZone");
  const { name, record, canManage } = data;
  const callSign = record.callSign && <span className="ma-callsign">{record.callSign}</span>;
  return (
    <SignedInShell current={listPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{name}
          {callSign && <> · {callSign}</>}</h1>
        {/* One edit page for the license, ARRL and contact details, so its button sits above every section. */}
        {canManage && (
          <Link className="ma-btn" href={`/membership/members/${personId}/edit`}>
            {t("edit")}
          </Link>
        )}
      </div>
      <div className={styles.page}>
        {saved !== undefined && (
          <SaveResult>
            <Alert tone="success" title={t("saved")}>
              {t("savedText", { name })}
            </Alert>
          </SaveResult>
        )}
        <MemberSections data={data} timeZone={timeZone} />
      </div>
    </SignedInShell>
  );
}
