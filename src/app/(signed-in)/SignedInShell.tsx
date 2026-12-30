import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { club, withClub } from "@/db";
import { menuFor } from "@/lib/modules";
import { readSetting } from "@/lib/settings";
import { AppShell, type NavItem } from "@/ui";
import { ClubTheme } from "../ClubTheme";
import styles from "./shell.module.css";
import { viewer } from "./viewer";

/** AppShell with the signed-in person's menu: only items from modules that are on and that their roles allow (P0-05). */
export async function SignedInShell({ current, children, allowWeak }: { current: string; children: ReactNode; allowWeak?: boolean }) {
  const { clubId, person } = await viewer({ allowWeak });
  const [items, [row], logo] = await withClub(clubId, (tx) =>
    Promise.all([
      menuFor(tx, person.id),
      tx.select({ name: club.name }).from(club).where(eq(club.id, clubId)),
      readSetting(tx, clubId, "club.logo"),
    ]),
  );
  const tNav = await getTranslations("nav");
  // Every menu label and group in src/lib/modules/registry.ts; a unit test keeps this list complete.
  const labels: Record<string, string> = {
    dashboard: tNav("dashboard"), passkeys: tNav("passkeys"), security: tNav("security"),
    admin: tNav("admin"),
    jobs: tNav("jobs"),
    backups: tNav("backups"),
    email: tNav("email"),
    branding: tNav("branding"),
    export: tNav("export"),
    officers: tNav("officers"),
    officerHistory: tNav("officerHistory"),
    positions: tNav("positions"),
    about: tNav("about"),
    strongSignIn: tNav("strongSignIn"),
    membershipTypes: tNav("membershipTypes"),
    renewals: tNav("renewals"),
    youthMembership: tNav("youthMembership"),
    applicationFields: tNav("applicationFields"),
    approvals: tNav("approvals"),
    memberImport: tNav("memberImport"),
    payments: tNav("payments"),
    paymentList: tNav("paymentList"),
    recordPayment: tNav("recordPayment"),
    roster: tNav("roster"),
    rosterVisibility: tNav("rosterVisibility"),
    dashboardTiles: tNav("dashboardTiles"),
    rosterPrivacy: tNav("rosterPrivacy"),
    paymentEmails: tNav("paymentEmails"),
    myMembership: tNav("myMembership"),
    memberChanges: tNav("memberChanges"),
  };
  const nav: NavItem[] = items.map(({ href, icon, label, group }) => ({
    href,
    label: labels[label] ?? label,
    ...(icon && { icon }),
    ...(group && { group: labels[group] ?? group }),
  }));
  // The club's name follows the logo, so the logo is decorative here.
  // eslint-disable-next-line @next/next/no-img-element -- served from the uploads volume, not optimized
  const logoImage = logo ? <img src={`/club-logo?v=${encodeURIComponent(logo.file)}`} alt="" className={styles.logo} /> : undefined;
  return (
    <>
      <ClubTheme clubId={clubId} />
      <AppShell clubName={row?.name ?? ""} logo={logoImage} nav={nav} current={current} accountName={person.name}>
        {children}
      </AppShell>
    </>
  );
}
