import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { formatCalendarDate, formatDate, formatDateTime } from "@/lib/format";
import { LIST_LIMIT } from "@/lib/payments/refunds";
import { getSetting } from "@/lib/settings";
import { Alert, Button, StatusBadge, type StatusTone } from "@/ui";
import { SaveResult } from "../../../admin/SaveResult";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import { paymentWords } from "../../../finance/payments/words";
import { clearFlag } from "../actions";
import { memberLabels } from "../labels";
import { loadMember } from "../load";
import { HouseholdTable, MemberPaymentsTable, TermsTable } from "../MemberTables";
import styles from "../members.module.css";

export const dynamic = "force-dynamic";

const listPath = "/membership/members";

const tones: Record<string, StatusTone> = { pending: "info", active: "success", grace: "warning", lapsed: "danger", cancelled: "danger" };

export async function generateMetadata({ params }: { params: Promise<{ personId: string }> }): Promise<Metadata> {
  const { clubId, person: me } = await viewer();
  const { personId } = await params;
  const data = await withClub(clubId, (tx) => loadMember(tx, clubId, me.id, personId));
  const t = await getTranslations("members");
  return { title: data ? t("pageTitle", { name: data.name }) : t("pageTitle", { name: "" }) };
}

// The member page (P1-14): the record, terms and household, behind membership.view.
export default async function MemberPage({ params, searchParams }: { params: Promise<{ personId: string }>; searchParams: Promise<{ saved?: string; cleared?: string; notCleared?: string }> }) {
  const { clubId, person: me } = await viewer();
  const { personId } = await params;
  const { saved, cleared, notCleared } = await searchParams;
  const data = await withClub(clubId, (tx) => loadMember(tx, clubId, me.id, personId));
  if (!data) notFound();
  const t = await getTranslations("members");
  const labels = await memberLabels();
  const timeZone = await getSetting(clubId, "club.timeZone");
  const { name, record, flags, terms, household, canManage, contact, payments } = data;
  const words = await paymentWords();
  const flagKinds = { expired: t("flagKinds.expired"), cancelled: t("flagKinds.cancelled"), classChanged: t("flagKinds.classChanged") };
  const flagTones: Record<keyof typeof flagKinds, StatusTone> = { expired: "danger", cancelled: "danger", classChanged: "info" };
  const date = (value: string | null, empty: string) => (value ? formatCalendarDate(value) : empty);
  const callSign = record.callSign && <span className="ma-callsign">{record.callSign}</span>;
  const details: [string, ReactNode][] = [
    [t("callSign"), callSign || t("noCallSign")],
    [t("licenseClass"), record.licenseClass ? labels.classes[record.licenseClass] : t("notSet")],
    [t("licenseExpiresOn"), date(record.licenseExpiresOn, t("notSet"))],
    [t("arrlMember"), record.arrlMember ? t("yes") : t("no")],
    ...(record.arrlMember ? [[t("arrlExpiresOn"), date(record.arrlExpiresOn, t("noExpiry"))] as [string, ReactNode]] : []),
    [t("fccRefreshedAt"), record.fccRefreshedAt ? formatDateTime(record.fccRefreshedAt, { timeZone }) : t("never")],
  ];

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
        {cleared !== undefined && (
          <SaveResult>
            <Alert tone="success" title={t("flagCleared")}>
              {t("flagClearedText", { name, kind: cleared in flagKinds ? flagKinds[cleared as keyof typeof flagKinds] : t("flags") })}
            </Alert>
          </SaveResult>
        )}
        {notCleared !== undefined && (
          <SaveResult>
            <Alert tone="danger" title={t("flagNotCleared")}>
              {notCleared === "failed" ? t("flagNotClearedFailed") : t("flagNotClearedGone")}
            </Alert>
          </SaveResult>
        )}
        <section className={styles.section} aria-labelledby="license">
          <h2 id="license" className="ma-title-2">
            {t("license")}
          </h2>
          <dl className={styles.details}>
            {details.map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {flags.length > 0 && (
            <div className={styles.flags}>
              <h3 className="ma-title-3">{t("flags")}</h3>
              <p className="ma-help">{t("flagsHelp")}</p>
              <ul className={styles.flagList}>
                {flags.map((flag) => {
                  const flagged = formatDate(flag.flaggedAt, { timeZone });
                  return (
                    <li key={flag.id}>
                      <StatusBadge tone={flagTones[flag.kind]}>{flagKinds[flag.kind]}</StatusBadge>
                      <span>
                        <span className="ma-callsign">{flag.callSign}</span>.{" "}
                        {flag.previousClass && flag.newClass && (
                          <>{t("flagClassChange", { previousClass: labels.classes[flag.previousClass], newClass: labels.classes[flag.newClass] })} </>
                        )}
                        {t("flaggedOn", { date: flagged })}
                      </span>
                      {canManage && (
                        <form action={clearFlag}>
                          <input type="hidden" name="personId" value={personId} />
                          <input type="hidden" name="flagId" value={flag.id} />
                          <Button type="submit" aria-label={t("clearFlagNamed", { kind: flagKinds[flag.kind], date: flagged })}>
                            {t("clearFlag")}
                          </Button>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
        {contact && (
          <section className={styles.section} aria-labelledby="contact">
            <h2 id="contact" className="ma-title-2">
              {t("contact")}
            </h2>
            <dl className={styles.details}>
              {(
                [
                  [t("email"), contact.email, contact.hidden.hideEmail],
                  [t("phone"), contact.phone, contact.hidden.hidePhone],
                  [t("address"), contact.address, contact.hidden.hideAddress],
                ] as const
              ).map(([term, value, hidden]) => (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd className={styles.contactValue}>
                    {value || t("notSet")}
                    {hidden && <span className={`ma-help ${styles.hiddenNote}`}>{t("hiddenFromMembers")}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <section className={styles.section} aria-labelledby="terms">
          <h2 id="terms" className="ma-title-2">
            {t("terms")}
          </h2>
          <TermsTable
            rows={terms.map((term) => ({
              id: term.id,
              type: term.typeName,
              dates: t("termDates", { start: formatCalendarDate(term.startDate), end: date(term.endDate, t("neverExpires")) }),
              status: labels.statuses[term.status],
              tone: tones[term.status]!,
            }))}
          />
        </section>
        <section className={styles.section} aria-labelledby="household">
          <h2 id="household" className="ma-title-2">
            {t("household")}
          </h2>
          {household ? (
            <>
              <p>{t("householdOf", { type: household.typeName })}</p>
              <HouseholdTable rows={household.members.map((member) => ({ id: member.id, name: member.name, role: member.primary ? t("primary") : member.rule }))} />
            </>
          ) : (
            <p>{t("noHousehold")}</p>
          )}
        </section>
        <section className={styles.section} aria-labelledby="payments">
          <h2 id="payments" className="ma-title-2">
            {t("payments")}
          </h2>
          {payments.length > LIST_LIMIT && <p>{t("morePayments", { count: LIST_LIMIT })}</p>}
          <MemberPaymentsTable
            rows={payments.slice(0, LIST_LIMIT).map((p) => ({
              id: p.id,
              date: formatDate(p.paidAt, { timeZone }),
              method: words.provider(p.provider),
              gross: words.money(p.grossCents, p.currency),
              ...words.status(p),
            }))}
          />
        </section>
      </div>
    </SignedInShell>
  );
}
