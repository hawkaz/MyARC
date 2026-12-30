import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { formatCalendarDate, formatDate, formatDateTime } from "@/lib/format";
import { LIST_LIMIT } from "@/lib/payments/refunds";
import type { StatusTone } from "@/ui";
import { paymentWords } from "../../finance/payments/words";
import { memberLabels } from "./labels";
import type { loadMemberDetails } from "./load";
import { HouseholdTable, MemberPaymentsTable, TermsTable } from "./MemberTables";
import styles from "./members.module.css";

const tones: Record<string, StatusTone> = { pending: "info", active: "success", grace: "warning", lapsed: "danger", cancelled: "danger" };

export type MemberDetails = NonNullable<Awaited<ReturnType<typeof loadMemberDetails>>>;

/**
 * The member page's sections (license and ARRL, contact, terms, household, payments), also on a member's own My membership page,
 * which passes self for its empty states and showHidden false when there is no roster to hide anything from.
 */
export async function MemberSections({
  data,
  timeZone,
  self = false,
  showHidden = true,
  licenseExtra,
}: {
  data: MemberDetails;
  timeZone: string;
  self?: boolean;
  showHidden?: boolean;
  /** Shown at the end of the License and ARRL section: the member page's license flags. */
  licenseExtra?: ReactNode;
}) {
  const t = await getTranslations("members");
  const own = await getTranslations("myMembership");
  const ownEmpty = { terms: own("noTerms"), payments: own("noPayments") };
  const labels = await memberLabels();
  const { record, terms, household, contact, payments } = data;
  const words = await paymentWords();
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
    <>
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
        {licenseExtra}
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
                  {showHidden && hidden && <span className={`ma-help ${styles.hiddenNote}`}>{t("hiddenFromMembers")}</span>}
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
          {...(self && { empty: ownEmpty.terms })}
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
          {...(self && { empty: ownEmpty.payments })}
          rows={payments.slice(0, LIST_LIMIT).map((p) => ({
            id: p.id,
            date: formatDate(p.paidAt, { timeZone }),
            method: words.provider(p.provider),
            gross: words.money(p.grossCents, p.currency),
            ...words.status(p),
          }))}
        />
      </section>
    </>
  );
}
