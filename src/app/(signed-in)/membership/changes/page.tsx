import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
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
export default async function MemberChangesPage({ searchParams }: { searchParams: Promise<{ decided?: string; error?: string; settings?: string; at?: string }> }) {
  const { clubId, person } = await viewer();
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
    return { changes: shown, reviewed, seesMembers };
  });
  if (!found) notFound();
  const { changes, reviewed, seesMembers } = found;
  const { decided, error, settings, at } = await searchParams;
  const t = await getTranslations("memberChanges");
  const words = await changeWords();
  const timeZone = await getSetting(clubId, "club.timeZone");
  const fieldError = error && Object.hasOwn(words.errors, error) ? words.errors[error] : undefined;

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        {decided && (
          <SaveResult>
            <Alert tone="success" title={decided === "approved" ? t("approved") : t("rejected")} />
          </SaveResult>
        )}
        {error && (
          <SaveResult>
            <Alert tone="danger" title={fieldError ? t("notApproved") : t("notDecided")}>
              {fieldError ? t("notApprovedBecause", { reason: fieldError }) : t("failed")}
            </Alert>
          </SaveResult>
        )}
        <p className={styles.section}>{t("intro")}</p>
        {changes.length ? (
          <ul className={styles.list} aria-label={t("listLabel")}>
            {changes.map((change) => {
              const what = t("what", { name: change.personName, field: words.field[change.field].toLowerCase() });
              return (
                <li key={change.id} className={`ma-card ${styles.card}`}>
                  <h2 className="ma-title-3">
                    {seesMembers ? (
                      <Link className="ma-link" href={`/membership/members/${change.personId}`}>
                        {change.personName}
                      </Link>
                    ) : (
                      change.personName
                    )}
                    {" · "}
                    {words.field[change.field]}
                  </h2>
                  <dl className={styles.values}>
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
