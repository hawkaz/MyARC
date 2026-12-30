import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { isModuleOn } from "@/lib/modules";
import { getSetting } from "@/lib/settings";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import { loadMemberDetails } from "../members/load";
import { MemberSections } from "../members/MemberSections";
import styles from "../members/members.module.css";

export const dynamic = "force-dynamic";

const path = "/membership/me";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("myMembership");
  return { title: t("title") };
}

// A member's own membership (P1-13, docs/specs/my-membership.md): only the signed-in person's record, never anyone else's.
export default async function MyMembershipPage() {
  const { clubId, person } = await viewer();
  const found = await withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "membership"))) return null;
    const details = await loadMemberDetails(tx, clubId, person.id, true);
    return details && { details, directory: await isModuleOn(tx, "directory") };
  });
  if (!found) notFound();
  const { details, directory } = found;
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
      </div>
      <div className={styles.page}>
        <p className={styles.measure}>{t("intro", { name: details.name })}</p>
        <MemberSections data={details} timeZone={timeZone} self showHidden={directory} />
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
