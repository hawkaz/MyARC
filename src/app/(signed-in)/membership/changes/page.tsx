import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { and, eq } from "drizzle-orm";
import { memberChange, person as personTable, withClub } from "@/db";
import { formatDate } from "@/lib/format";
import { getReviewedFields, listMemberChanges } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";
import { SELF_SERVICE_FIELDS } from "@/lib/settings/club-values";
import { Alert, Button, Checkbox } from "@/ui";
import { SaveResult } from "../../admin/SaveResult";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { changeWords } from "../me/words";
import { saveReviewedFields } from "./actions";
import styles from "./changes.module.css";
import { DecisionButtons } from "./DecisionButtons";

export const dynamic = "force-dynamic";

const path = "/membership/changes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("memberChanges");
  return { title: t("title") };
}

// The membership manager's queue of detail changes members asked for, and which details wait for it (P1-13, docs/specs/my-membership.md).
export default async function MemberChangesPage({ searchParams }: { searchParams: Promise<{ decided?: string; error?: string; settings?: string; at?: string; change?: string }> }) {
  const { clubId, person } = await viewer();
  const { decided, error, settings, at, change: decidedId } = await searchParams;
  const found = await withClub(clubId, async (tx) => {
    if (!(await can(tx, person.id, "membership.manage"))) return null;
    const [changes, reviewed, seesMembers, seesContact] = await Promise.all([
      listMemberChanges(tx),
      getReviewedFields(tx),
      can(tx, person.id, "membership.view"),
      // Phone and address follow the roster's rule, as on the member page: only officers who see every roster field see them.
      can(tx, person.id, "directory.viewAll"),
    ]);
    // Values the viewer may not see never reach the page.
    const shown = changes.map((change) =>
      seesContact || (change.field !== "phone" && change.field !== "address") ? change : { ...change, oldValue: null, newValue: null, hidden: true as const },
    );
    // The change a result is about, to name it.
    const [decidedChange] = decidedId && /^[0-9a-f-]{36}$/i.test(decidedId)
      ? await tx
          .select({ name: personTable.name, field: memberChange.field })
          .from(memberChange)
          .innerJoin(personTable, and(eq(personTable.clubId, memberChange.clubId), eq(personTable.id, memberChange.personId)))
          .where(and(eq(memberChange.clubId, clubId), eq(memberChange.id, decidedId)))
      : [];
    return { changes: shown, reviewed, seesMembers, decidedChange };
  });
  if (!found) notFound();
  const { changes, reviewed, seesMembers, decidedChange } = found;
  const t = await getTranslations("memberChanges");
  const words = await changeWords();
  const timeZone = await getSetting(clubId, "club.timeZone");
  const reasons: Record<string, string> = {
    "callSign.taken": t("errors.callSign.taken"),
    "callSign.invalid": t("errors.callSign.invalid"),
    "name.required": t("errors.name.required"),
    "name.tooLong": t("errors.name.tooLong"),
    "phone.tooLong": t("errors.phone.tooLong"),
    "address.tooLong": t("errors.address.tooLong"),
  };
  const fieldError = error && Object.hasOwn(reasons, error) ? reasons[error] : undefined;
  const decidedWhat = decidedChange ? t("what", { name: decidedChange.name, field: words.field[decidedChange.field as keyof typeof words.field].toLowerCase() }) : t("theChange");

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        {decided && (
          <SaveResult>
            <Alert tone="success" title={decided === "approved" ? t("approved", { what: decidedWhat }) : t("rejected", { what: decidedWhat })} />
          </SaveResult>
        )}
        {error && (
          <SaveResult>
            <Alert tone="danger" title={fieldError ? t("notApproved", { what: decidedWhat }) : t("notDecided", { what: decidedWhat })}>
              {fieldError ? t("notApprovedBecause", { reason: fieldError }) : t("failed")}
            </Alert>
          </SaveResult>
        )}
        <p className={styles.measure}>{t("intro")}</p>
        {changes.length ? (
          <ul className={styles.list} aria-label={t("listLabel")}>
            {changes.map((change) => {
              const what = t("what", { name: change.personName, field: words.field[change.field].toLowerCase() });
              return (
                <li key={change.id} className={`ma-card ${styles.card}`}>
                  <h2 className="ma-title-3">{t("whatTitle", { name: change.personName, field: words.field[change.field] })}</h2>
                  <dl className={styles.values}>
                    <dt>{t("member")}</dt>
                    <dd>
                      {seesMembers ? (
                        <Link className="ma-link" href={`/membership/members/${change.personId}`}>
                          {change.personName}
                        </Link>
                      ) : (
                        change.personName
                      )}
                    </dd>
                    <dt>{t("before")}</dt>
                    <dd>{"hidden" in change ? t("hiddenValue") : (change.oldValue ?? t("empty"))}</dd>
                    <dt>{t("after")}</dt>
                    <dd>{"hidden" in change ? t("hiddenValue") : (change.newValue ?? t("empty"))}</dd>
                    <dt>{t("askedBy")}</dt>
                    <dd>{t("askedOn", { name: change.requestedByName, date: formatDate(change.createdAt, { timeZone }) })}</dd>
                  </dl>
                  {/* A new key after each try, so the buttons come back after a refused decision. */}
                  <DecisionButtons key={`${change.id}-${at ?? ""}`} changeId={change.id} what={what} />
                </li>
              );
            })}
          </ul>
        ) : (
          <p>{t("none")}</p>
        )}
        <section className={styles.section} aria-labelledby="reviewed">
          <h2 id="reviewed" className="ma-title-2">
            {t("settingsTitle")}
          </h2>
          {settings && (
            <SaveResult>
              <Alert tone={settings === "saved" ? "success" : "danger"} title={settings === "saved" ? t("settingsSaved") : t("settingsFailed")} />
            </SaveResult>
          )}
          <form action={saveReviewedFields} className={styles.section}>
            <fieldset className={styles.fieldset} aria-describedby="reviewed-help">
              <legend className="ma-label">{t("settingsLegend")}</legend>
              <p id="reviewed-help" className="ma-help">
                {t("settingsHelp")}
              </p>
              {SELF_SERVICE_FIELDS.map((field) => (
                <Checkbox key={field} name="reviewed" value={field} defaultSelected={reviewed.includes(field)}>
                  {words.field[field]}
                </Checkbox>
              ))}
            </fieldset>
            <div>
              <Button type="submit">{t("settingsSave")}</Button>
            </div>
          </form>
        </section>
      </div>
    </SignedInShell>
  );
}
