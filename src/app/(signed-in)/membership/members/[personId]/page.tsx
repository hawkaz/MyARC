import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withClub } from "@/db";
import { membershipCard } from "@/lib/membership";
import { formatDate } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { Alert, Button, StatusBadge, type StatusTone } from "@/ui";
import { SaveResult } from "../../../admin/SaveResult";
import { SignedInShell } from "../../../SignedInShell";
import { viewer } from "../../../viewer";
import { clearFlag } from "../actions";
import { CreatePdfButton } from "../../../../(public)/roster/CreatePdfButton";
import { createCardPdf } from "../../card/actions";
import { memberLabels } from "../labels";
import { loadMember } from "../load";
import { MemberSections } from "../MemberSections";
import styles from "../members.module.css";

export const dynamic = "force-dynamic";

const listPath = "/membership/members";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ personId: string }>;
}): Promise<Metadata> {
  const { clubId, person: me } = await viewer();
  const { personId } = await params;
  const data = await withClub(clubId, (tx) =>
    loadMember(tx, clubId, me.id, personId),
  );
  const t = await getTranslations("members");
  return {
    title: data
      ? t("pageTitle", { name: data.name })
      : t("pageTitle", { name: "" }),
  };
}

// The member page (P1-14): the record, terms and household, behind membership.view.
export default async function MemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ personId: string }>;
  searchParams: Promise<{
    saved?: string;
    cleared?: string;
    notCleared?: string;
  }>;
}) {
  const { clubId, person: me } = await viewer();
  const { personId } = await params;
  const { saved, cleared, notCleared } = await searchParams;
  const data = await withClub(clubId, async (tx) => {
    const member = await loadMember(tx, clubId, me.id, personId);
    // The membership manager prints any member's card (P1-16) while the member has one.
    return member && { ...member, hasCard: member.canManage && (await membershipCard(tx, personId)) !== null };
  });
  if (!data) notFound();
  const t = await getTranslations("members");
  const timeZone = await getSetting(clubId, "club.timeZone");
  const labels = await memberLabels();
  const { name, record, flags, canManage, hasCard } = data;
  // The button's label is in the card PDF's messages, shared by both pages that offer it.
  const createLabel = (await getTranslations("cardPdf"))("create");
  const flagKinds = {
    expired: t("flagKinds.expired"),
    cancelled: t("flagKinds.cancelled"),
    classChanged: t("flagKinds.classChanged"),
  };
  const flagTones: Record<keyof typeof flagKinds, StatusTone> = {
    expired: "danger",
    cancelled: "danger",
    classChanged: "info",
  };
  const callSign = record.callSign && (
    <span className="ma-callsign">{record.callSign}</span>
  );
  return (
    <SignedInShell current={listPath}>
      <div className="ma-pagehead">
        <h1 className="ma-title-1">
          {name}
          {callSign && <> · {callSign}</>}
        </h1>
        {/* The page's actions stay together beside the heading. */}
        <div className={styles.actions}>
          {/* One edit page for the license, ARRL and contact details, so its button sits above every section. */}
          {canManage && (
            <Link
              className="ma-btn"
              href={`/membership/members/${personId}/edit`}
            >
              {t("edit")}
            </Link>
          )}
          {hasCard && (
            <form action={createCardPdf}>
              <input type="hidden" name="person" value={personId} />
              <CreatePdfButton>{createLabel}</CreatePdfButton>
            </form>
          )}
        </div>
      </div>
      <div className={styles.page}>
        {saved !== undefined && (
          <SaveResult>
            <Alert tone="success" title={t("saved")}>
              {t("savedText", { name })}
            </Alert>
          </SaveResult>
        )}
        {cleared !== undefined && (
          <SaveResult>
            <Alert tone="success" title={t("flagCleared")}>
              {t("flagClearedText", {
                name,
                kind:
                  cleared in flagKinds
                    ? flagKinds[cleared as keyof typeof flagKinds]
                    : t("flags"),
              })}
            </Alert>
          </SaveResult>
        )}
        {notCleared !== undefined && (
          <SaveResult>
            <Alert tone="danger" title={t("flagNotCleared")}>
              {notCleared === "failed"
                ? t("flagNotClearedFailed")
                : t("flagNotClearedGone")}
            </Alert>
          </SaveResult>
        )}
        <MemberSections
          data={data}
          timeZone={timeZone}
          licenseExtra={
            flags.length > 0 && (
              <div className={styles.flags}>
                <h3 className="ma-title-3">{t("flags")}</h3>
                <p className="ma-help">{t("flagsHelp")}</p>
                <ul className={styles.flagList}>
                  {flags.map((flag) => {
                    const flagged = formatDate(flag.flaggedAt, { timeZone });
                    return (
                      <li key={flag.id}>
                        <StatusBadge tone={flagTones[flag.kind]}>
                          {flagKinds[flag.kind]}
                        </StatusBadge>
                        <span>
                          <span className="ma-callsign">{flag.callSign}</span>.{" "}
                          {flag.previousClass && flag.newClass && (
                            <>
                              {t("flagClassChange", {
                                previousClass:
                                  labels.classes[flag.previousClass],
                                newClass: labels.classes[flag.newClass],
                              })}{" "}
                            </>
                          )}
                          {t("flaggedOn", { date: flagged })}
                        </span>
                        {canManage && (
                          <form action={clearFlag}>
                            <input
                              type="hidden"
                              name="personId"
                              value={personId}
                            />
                            <input
                              type="hidden"
                              name="flagId"
                              value={flag.id}
                            />
                            <Button
                              type="submit"
                              aria-label={t("clearFlagNamed", {
                                kind: flagKinds[flag.kind],
                                date: flagged,
                              })}
                            >
                              {t("clearFlag")}
                            </Button>
                          </form>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )
          }
        />
      </div>
    </SignedInShell>
  );
}
