import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { clubDate, dashboardFor } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { readSetting } from "@/lib/settings";
import styles from "./dashboard.module.css";
import { MembershipTiles } from "./MembershipTiles";
import { SignedInShell } from "../SignedInShell";
import { viewer } from "../viewer";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("dashboard");
  return { title: t("title") };
}

// The Dashboard page type (docs/design/system/brand/3-layout.md): a card grid of tasks, then the membership tiles
// the viewer may see (P1-22, docs/specs/membership-dashboard.md).
export default async function DashboardPage() {
  const t = await getTranslations("dashboard");
  const { clubId, person } = await viewer();
  const { canSetUp, canManagePositions, dashboard } = await withClub(clubId, async (tx) => {
    const today = clubDate(new Date(), await readSetting(tx, clubId, "club.timeZone"));
    return {
      canSetUp: await can(tx, person.id, "admin.access"),
      canManagePositions: await can(tx, person.id, "admin.positions"),
      dashboard: await dashboardFor(tx, person.id, today),
    };
  });
  return (
    <SignedInShell current="/">
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.grid}>
        <section className="ma-card" aria-labelledby="dashboard-empty">
          <h2 id="dashboard-empty" className="ma-card-title">
            {t("emptyTitle")}
          </h2>
          <p className="ma-muted">{t("emptyBody")}</p>
          {canSetUp && (
            <p>
              <Link className="ma-link" href="/admin">
                {t("chooseModules")}
              </Link>
            </p>
          )}
        </section>
        <MembershipTiles tiles={dashboard.tiles} canManagePositions={canManagePositions} />
      </div>
    </SignedInShell>
  );
}
