import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { joinFormToken } from "@/lib/membership";
import { clubContact, openConsent } from "@/lib/membership/youth-request";
import { Alert } from "@/ui";
import { clubBranding, PublicPage } from "../../../../PublicPage";
import { JoinForm } from "../../JoinForm";
import styles from "../../join.module.css";
import { offeredTypes } from "../../offered";
import { ConsentForm } from "./ConsentForm";

// Reads the link on each request.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("youthConsent");
  const branding = await clubBranding();
  // The address is a bearer link: never sent on to another site, never indexed.
  return { title: t("pageTitle", { clubName: branding?.name ?? "" }), referrer: "no-referrer", robots: { index: false, follow: false } };
}

// A guardian's consent link (P1-20, docs/specs/youth-consent.md): the notice and "Give consent",
// then the rest of the application. Opening it changes nothing, so link scanners can't consent.
export default async function ConsentPage({ params }: Props) {
  const { token } = await params;
  const branding = await clubBranding();
  if (!branding) notFound();
  const t = await getTranslations("youthConsent");
  const request = await openConsent(branding.clubId, token);
  const contact = await clubContact(branding.clubId);
  const types = request?.consentedAt ? await offeredTypes(branding.clubId) : [];

  if (!request) {
    return (
      <PublicPage branding={branding}>
        <div className={styles.form}>
          <h1 className="ma-title-1">{t("refusedTitle")}</h1>
          <p>{t("refusedText")}</p>
          <p>{t("refusedNext", { clubName: branding.name })}</p>
          <p>
            <a href="/join" className="ma-link">
              {t("startAgain")}
            </a>
          </p>
        </div>
      </PublicPage>
    );
  }

  if (request.consentedAt) {
    return (
      <PublicPage branding={branding}>
        <div className={styles.form}>
          <Alert tone="success" title={t("given")}>
            {t("givenText")}
          </Alert>
          {types.length ? <JoinForm types={types} token={joinFormToken()} clubName={branding.name} consentToken={token} /> : <Alert tone="info" title={t("closed")} />}
        </div>
      </PublicPage>
    );
  }

  return (
    <PublicPage branding={branding}>
      <div className={styles.form}>
        <div>
          <h1 className={`ma-title-1 ${styles.heading}`}>{t("title")}</h1>
          <p className="ma-muted">{t("intro", { clubName: branding.name, guardianName: request.guardianName })}</p>
        </div>
        <section aria-labelledby="consent-collected" className={styles.notice}>
          <h2 id="consent-collected" className="ma-title-3">
            {t("collectedTitle")}
          </h2>
          <p>{t("collectedNow")}</p>
          <p>{t("collectedNext")}</p>
        </section>
        <section aria-labelledby="consent-use" className={styles.notice}>
          <h2 id="consent-use" className="ma-title-3">
            {t("useTitle")}
          </h2>
          <p>{t("use", { clubName: branding.name })}</p>
        </section>
        <section aria-labelledby="consent-rights" className={styles.notice}>
          <h2 id="consent-rights" className="ma-title-3">
            {t("rightsTitle")}
          </h2>
          <p>{t("rights", { clubName: branding.name })}</p>
          <p>
            {t("contact", { clubName: branding.name })}{" "}
            <a className="ma-link" href={contact.includes("@") ? `mailto:${contact}` : contact}>
              {contact}
            </a>
          </p>
        </section>
        <ConsentForm token={token} clubName={branding.name} />
      </div>
    </PublicPage>
  );
}
