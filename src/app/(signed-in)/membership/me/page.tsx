import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { pendingChanges, selfServicePeople } from "@/lib/membership";
import { isModuleOn } from "@/lib/modules";
import { SELF_SERVICE_FIELDS, type SelfServiceField } from "@/lib/settings/club-values";
import { Alert } from "@/ui";
import { SaveResult } from "../../admin/SaveResult";
import { getSetting } from "@/lib/settings";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { loadMemberDetails } from "../members/load";
import { MemberSections } from "../members/MemberSections";
import styles from "../members/members.module.css";
import { changeWords } from "./words";

export const dynamic = "force-dynamic";

const path = "/membership/me";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("myMembership");
  return { title: t("title") };
}

// A member's own membership (P1-13, docs/specs/my-membership.md): only the signed-in person's record, never anyone else's.
const fieldsIn = (value: string | undefined): SelfServiceField[] => SELF_SERVICE_FIELDS.filter((field) => (value ?? "").split(",").includes(field));

export default async function MyMembershipPage({ searchParams }: { searchParams: Promise<{ saved?: string; changed?: string; queued?: string }> }) {
  const { clubId, person } = await viewer();
  const found = await withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "membership"))) return null;
    const details = await loadMemberDetails(tx, clubId, person.id, true);
    if (!details) return null;
    const people = await selfServicePeople(tx, person.id);
    const waiting = await pendingChanges(tx, people.map((one) => one.personId));
    return { details, people, waiting, directory: await isModuleOn(tx, "directory") };
  });
  if (!found) notFound();
  const { details, people, waiting, directory } = found;
  const { saved, changed, queued } = await searchParams;
  const words = await changeWords();
  const savedChanged = fieldsIn(changed);
  const savedQueued = fieldsIn(queued);
  const savedName = people.find((one) => one.personId === saved)?.name;
  const household = people.filter((one) => !one.self);
  // With the directory module off there is no roster, so nothing is hidden from anyone.
  const roster = directory ? details.contact!.hidden : null;
  const format = await getFormatter();
  const t = await getTranslations("myMembership");
  const timeZone = await getSetting(clubId, "club.timeZone");
  const hidden = roster ? [roster.hideEmail && t("fields.email"), roster.hidePhone && t("fields.phone"), roster.hideAddress && t("fields.address")].filter((field): field is string => Boolean(field)) : [];

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
        <Link className="ma-btn" href="/membership/me/edit">
          {t("edit")}
        </Link>
      </div>
      <div className={styles.page}>
        {savedName && (
          <SaveResult>
            <Alert tone="success" title={saved === person.id ? t("saved") : t("savedFor", { name: savedName })}>
              {savedChanged.length > 0 && <p>{t("savedChanged", { fields: words.list(savedChanged) })}</p>}
              {savedQueued.length > 0 && <p>{t("savedQueued", { fields: words.list(savedQueued) })}</p>}
              {!savedChanged.length && !savedQueued.length && <p>{t("savedNothing")}</p>}
            </Alert>
          </SaveResult>
        )}
        <p className={styles.measure}>{t("intro", { name: details.name })}</p>
        <p>
          <Link className="ma-link" href="/membership/me/card">
            {t("card")}
          </Link>
        </p>
        {waiting.length > 0 && (
          <Alert tone="info" title={t("waitingTitle")}>
            <ul>
              {waiting.map((change) => (
                <li key={change.id}>
                  {change.personId !== person.id && <>{change.personName} · </>}
                  {t("waitingItem", { field: words.field[change.field], value: change.newValue ?? t("empty") })}
                </li>
              ))}
            </ul>
          </Alert>
        )}
        <MemberSections data={details} timeZone={timeZone} self showHidden={directory} />
        {household.length > 0 && (
          <section className={styles.section} aria-labelledby="household-details">
            <h2 id="household-details" className="ma-title-2">
              {t("householdDetails")}
            </h2>
            <p className={styles.measure}>{t("editHousehold")}</p>
            <ul className={styles.links}>
              {household.map((one) => (
                <li key={one.personId}>
                  <Link className="ma-link" href={`/membership/me/edit?person=${one.personId}`}>
                    {t("editOther", { name: one.name })}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {roster && (
          <section className={styles.section} aria-labelledby="preferences">
            <h2 id="preferences" className="ma-title-2">
              {t("preferences")}
            </h2>
            <p className={styles.measure}>{hidden.length ? t("hidden", { fields: format.list(hidden, { type: "conjunction" }) }) : t("nothingHidden")}</p>
            <p>
              <Link className="ma-link" href="/account/roster">
                {t("changePrivacy")}
              </Link>
            </p>
          </section>
        )}
      </div>
    </SignedInShell>
  );
}
