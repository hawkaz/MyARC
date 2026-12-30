import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { cardLines, membershipCard } from "@/lib/membership";
import { isModuleOn } from "@/lib/modules";
import { readSetting } from "@/lib/settings";
import { Alert } from "@/ui";
import { CreatePdfButton } from "../../../../(public)/roster/CreatePdfButton";
import { createCardPdf } from "../../card/actions";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import styles from "./card.module.css";

export const dynamic = "force-dynamic";

// My membership's menu item stays selected on this page.
const menuPath = "/membership/me";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("membershipCard");
  return { title: t("title") };
}

// The signed-in person's own membership card (P1-16, docs/specs/membership-cards.md): only their own
// card, never anyone else's; no address or form value chooses whose card it shows. No loading file,
// so the not-found answer keeps its status.
export default async function MyCardPage() {
  const { clubId, person } = await viewer();
  const found = await withClub(clubId, async (tx) => {
    if (!(await isModuleOn(tx, "membership"))) return null;
    const [card, logo, colors] = await Promise.all([membershipCard(tx, person.id), readSetting(tx, clubId, "club.logo"), readSetting(tx, clubId, "club.colors")]);
    return { card, logo, secondary: Boolean(colors.secondary) };
  });
  if (!found) notFound();
  const { card, logo, secondary } = found;
  const t = await getTranslations("membershipCard");
  // The button's label is in the card PDF's messages, shared by both pages that offer it.
  const createLabel = (await getTranslations("cardPdf"))("create");
  const back = (
    <Link className="ma-link" href={menuPath}>
      {t("back")}
    </Link>
  );
  return (
    <SignedInShell current={menuPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">{t("title")}</h1>
      </div>
      <div className={styles.page}>
        {card ? (
          <>
            <p className={styles.measure}>{t("intro")}</p>
            {/* The band is the club's header color, or its brand color without one, as on the PDF; both pairs pass the contrast check. */}
            <section className={styles.card} aria-labelledby="card-name">
              <div className={secondary ? styles.band : styles.brandBand}>
                {/* The logo is checked against the header color only, so it stays off the brand band; the club's name follows it, so it is decorative. */}
                {/* eslint-disable-next-line @next/next/no-img-element -- served from the uploads volume, not optimized */}
                {logo && secondary && <img className={styles.logo} src={`/club-logo?v=${encodeURIComponent(logo.file)}`} alt="" />}
                <p className={styles.club}>
                  {card.clubName}
                  {card.clubCallSign && (
                    <>
                      {" · "}
                      <span className="ma-callsign">{card.clubCallSign}</span>
                    </>
                  )}
                </p>
              </div>
              <div className={styles.body}>
                <h2 id="card-name" className={`ma-title-3 ${styles.wrap}`}>
                  {card.name}
                </h2>
                <dl className={`ma-facts ${styles.facts}`}>
                  {cardLines(card).map(({ label, value }, n) => (
                    <div key={label} className={styles.fact}>
                      <dt>{label}</dt>
                      <dd className={styles.wrap}>{n === 0 && card.callSign ? <span className="ma-callsign">{value}</span> : value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </section>
            <form action={createCardPdf}>
              <CreatePdfButton>{createLabel}</CreatePdfButton>
            </form>
            <p>{back}</p>
          </>
        ) : (
          <Alert tone="info" title={t("emptyTitle")} action={back}>
            {t("emptyBody")}
          </Alert>
        )}
      </div>
    </SignedInShell>
  );
}
