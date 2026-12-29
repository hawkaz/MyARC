import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { defaultLocale } from "@/i18n/config";
import { getDashboardTiles } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { DASHBOARD_LEVELS, DASHBOARD_TILES, type DashboardLevel, type DashboardTile } from "@/lib/settings/club-values";
import { Alert, Button, Select } from "@/ui";
import { SignedInShell } from "../../SignedInShell";
import { viewer } from "../../viewer";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import { saveDashboardTilesForm } from "./actions";

export const dynamic = "force-dynamic";

const path = "/admin/dashboard";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("dashboardTiles");
  return { title: t("title") };
}

// Which membership tiles members see on the dashboard (P1-22, docs/specs/membership-dashboard.md). Only people with membership.manage open it.
export default async function DashboardTilesPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const { clubId, person } = await viewer();
  const tiles = await withClub(clubId, async (tx) => ((await can(tx, person.id, "membership.manage")) ? getDashboardTiles(tx) : null));
  const { saved, error } = await searchParams;
  const t = await getTranslations("dashboardTiles");
  // A save refused because the permission went away lands here: say nothing changed, without the form.
  if (!tiles && error === "forbidden") {
    return (
      <SignedInShell current={path}>
        <div className="ma-pagehead">
          <h1 className="ma-title-1">{t("title")}</h1>
        </div>
        <SaveResult>
          <Alert tone="danger" title={t("error")}>
            {t("forbidden")}
          </Alert>
        </SaveResult>
      </SignedInShell>
    );
  }
  if (!tiles) notFound();
  const tTiles = await getTranslations("dashboard.tiles");
  // Literal keys, so the message test can check them.
  const tileNames: Record<DashboardTile, string> = {
    // "Members" alone would read like the level of the same name.
    members: t("memberCount"),
    movement: tTiles("movement.title"),
    history: tTiles("history.title"),
    officers: tTiles("officers.title"),
    arrl: tTiles("arrl.title"),
  };
  const levels: Record<DashboardLevel, string> = { members: t("levels.members"), board: t("levels.board") };
  const options = DASHBOARD_LEVELS.map((level) => ({ id: level, label: levels[level] }));
  const shown = new Intl.ListFormat(defaultLocale).format(DASHBOARD_TILES.filter((tile) => tiles[tile] === "members").map((tile) => tileNames[tile]));

  return (
    <SignedInShell current={path}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <section className={styles.section}>
        {saved && (
          <SaveResult>
            <Alert tone="success" title={t("saved")}>
              {shown ? t("savedShown", { tiles: shown }) : t("savedNone")}
            </Alert>
          </SaveResult>
        )}
        {error && (
          <SaveResult>
            <Alert tone="danger" title={t("error")}>
              {t("failed")}
            </Alert>
          </SaveResult>
        )}
        <p>{t("intro")}</p>
        <dl className="ma-facts">
          <dt>{levels.members}</dt>
          <dd>{t("levelDetails.members")}</dd>
          <dt>{levels.board}</dt>
          <dd>{t("levelDetails.board")}</dd>
        </dl>
        <p>
          <Link className="ma-link" href="/">
            {t("viewDashboard")}
          </Link>
        </p>
        <form action={saveDashboardTilesForm} className={styles.form}>
          {DASHBOARD_TILES.map((tile) => (
            <Select key={tile} name={tile} label={tileNames[tile]} options={options} defaultSelectedKey={tiles[tile]} isRequired />
          ))}
          <Button type="submit" variant="primary">
            {t("save")}
          </Button>
        </form>
      </section>
    </SignedInShell>
  );
}
