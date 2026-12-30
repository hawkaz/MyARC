import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { signedInPerson } from "@/lib/auth";
import { Download } from "lucide-react";
import { MembershipError, ROSTER_FILTER_STATUSES, rosterFilterOptions, rosterFor, type LicenseClass, type RosterFilter } from "@/lib/membership";
import { Button, Select } from "@/ui";
import { clubBranding, PublicPage } from "../../PublicPage";
import { memberLabels } from "../../(signed-in)/membership/members/labels";
import { SignedInShell } from "../../(signed-in)/SignedInShell";
import { createRosterPdf } from "./actions";
import { CreatePdfButton } from "./CreatePdfButton";
import { rosterFilter, rosterQuery, type RosterSearch } from "./filter";
import { RosterTable, type RosterTableRow } from "./RosterTable";
import styles from "./roster.module.css";

// Who sees what depends on the session and the club's settings on each request.
export const dynamic = "force-dynamic";

const rosterPath = "/roster";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("roster");
  const branding = await clubBranding();
  return { title: t("pageTitle", { clubName: branding?.name || t("myarc") }) };
}

// The roster (P1-17, P1-18, docs/specs/roster.md): one address for every viewer. rosterFor reads only
// the fields this viewer may see, so the page can't send a hidden value to the browser.
export default async function RosterPage({ searchParams }: { searchParams: Promise<RosterSearch> }) {
  const branding = await clubBranding();
  if (!branding) notFound();
  const { clubId } = branding;
  const viewer = await signedInPerson(clubId, await headers());
  // As on every signed-in page: someone who needs strong sign-in gets it before seeing anything more.
  if (viewer?.needsStrong && !viewer.strong) redirect("/account/security");
  const filter: RosterFilter = rosterFilter(await searchParams);
  const filtered = Object.keys(filter).length > 0;
  // A filter this viewer may not use, or an invalid one, answers not found, as the CSV download does.
  const found = await withClub(clubId, async (tx) => ({ roster: await rosterFor(tx, viewer?.id ?? null, filter), options: await rosterFilterOptions(tx, viewer?.id ?? null, filter.membershipTypeId) })).catch(
    (error: unknown) => {
      if (error instanceof MembershipError) return null;
      throw error;
    },
  );
  if (!found) notFound();
  const { roster, options } = found;
  const t = await getTranslations("roster");
  const { classes, statuses } = await memberLabels();
  const all = { id: "", label: t("filterAll") };
  const filters = roster.fields.length > 0 && (options.types || options.statusAndHousehold) && (
    <form method="get" action={rosterPath} className={styles.filter} aria-label={t("filterLabel")}>
      {options.types && (
        <Select label={t("filterType")} name="type" options={[all, ...options.types.map(({ id, name }) => ({ id, label: name }))]} defaultSelectedKey={filter.membershipTypeId ?? ""} />
      )}
      {options.statusAndHousehold && (
        <>
          <Select label={t("filterStatus")} name="status" options={[all, ...ROSTER_FILTER_STATUSES.map((id) => ({ id, label: statuses[id] }))]} defaultSelectedKey={filter.status ?? ""} />
          <Select label={t("filterHousehold")} name="household" options={[all, ...options.households.map(({ id, name }) => ({ id, label: name }))]} defaultSelectedKey={filter.householdId ?? ""} />
        </>
      )}
      <Button type="submit">{t("filterShow")}</Button>
    </form>
  );
  // Members and the board download what they see; signed out, or without directory.view, the level is public.
  const downloads = viewer && roster.level !== "public" && roster.rows.length > 0 && (
    <section className={styles.downloads} aria-labelledby="roster-downloads">
      <h2 id="roster-downloads" className="ma-title-2">{t("downloadsTitle")}</h2>
      <p>{t("downloadsIntro")}</p>
      <a className="ma-btn" href={`${rosterPath}/csv${rosterQuery(filter)}`} download>
        <Download className="ma-icon" aria-hidden />
        {t("downloadCsv")}
      </a>
      <p>{t("pdfIntro")}</p>
      <form action={createRosterPdf}>
        {filter.membershipTypeId && <input type="hidden" name="type" value={filter.membershipTypeId} />}
        {filter.status && <input type="hidden" name="status" value={filter.status} />}
        {filter.householdId && <input type="hidden" name="household" value={filter.householdId} />}
        <CreatePdfButton>{t("createPdf")}</CreatePdfButton>
      </form>
    </section>
  );
  const rows: RosterTableRow[] = roster.rows.map((row, index) => ({
    ...row,
    id: row.personId ?? String(index),
    ...(row.licenseClass && { licenseClass: classes[row.licenseClass as LicenseClass] }),
  }));
  const body = (intro: string, nothing: string, after?: ReactNode) => (
    <div className={styles.page}>
      <h1 className="ma-title-1">{t("title")}</h1>
      {roster.fields.length === 0 ? (
        <p>{nothing}</p>
      ) : (
        <>
          <p>{intro}</p>
          {filters}
          {rows.length > 0 && <p className="ma-muted">{t("count", { count: rows.length })}</p>}
          {/* Above the list, so a phone needn't scroll past every member to reach it. */}
          {downloads}
          {rows.length === 0 && filtered ? (
            <p>
              {t("filteredEmpty")}{" "}
              <Link className="ma-link" href={rosterPath}>
                {t("showAll")}
              </Link>
            </p>
          ) : (
            <RosterTable fields={roster.fields} rows={rows} />
          )}
        </>
      )}
      {after}
    </div>
  );

  if (viewer) return <SignedInShell current={rosterPath}>{body(t("intro"), t("nothingShared"))}</SignedInShell>;
  return (
    <PublicPage branding={branding}>
      {body(
        t("publicIntro"),
        t("notShared"),
        <p>
          {roster.fields.length > 0 && <>{t("signInForMore")} </>}
          <Link className="ma-link" href="/sign-in">{t("signIn")}</Link>
        </p>,
      )}
    </PublicPage>
  );
}

