"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import type { NoticePosition } from "@/lib/payments/settings";
import { Alert, Button, Checkbox } from "@/ui";
import styles from "../admin.module.css";
import { SaveResult } from "../SaveResult";
import { saveNoticePositionsForm, type SaveState } from "./actions";

const idle = { status: "idle" } as const;

/** Which positions are emailed about payments (docs/specs/payment-notifications.md); clearing every box sends none. */
export function NoticePositionsForm({ positions }: { positions: NoticePosition[] }) {
  const t = useTranslations("paymentSettings");
  const [saved, save, saving] = useActionState<SaveState, FormData>(saveNoticePositionsForm, idle);
  if (!positions.length) {
    return (
      <p>
        {t("noticeNone")}{" "}
        <Link className="ma-link" href="/admin/positions">
          {t("noticeAddPositions")}
        </Link>
      </p>
    );
  }
  return (
    <form action={save} className={styles.form}>
      <fieldset className={styles.fieldset}>
        <legend className="ma-label">{t("noticeLegend")}</legend>
        {positions.map((position) => (
          <Checkbox key={position.id} name="position" value={position.id} defaultSelected={position.chosen}>
            {position.name}
          </Checkbox>
        ))}
      </fieldset>
      <div>
        {/* Secondary: the page's one primary action is Save instructions, above. */}
        <Button type="submit" isUnavailable={saving}>
          {saving ? t("saving") : t("noticeSave")}
        </Button>
      </div>
      {saved.status !== "idle" && (
        <SaveResult key={saved.at}>
          {saved.status === "saved" ? (
            <Alert tone="success" title={t("noticeSaved")}>
              {saved.names?.length ? t("noticeSavedTo", { positions: saved.names.join(", ") }) : t("noticeSavedNone")}
            </Alert>
          ) : (
            <Alert tone="danger" title={t("noticeError")}>
              {saved.status === "forbidden" ? t("forbidden") : saved.status === "invalid" ? t("noticeInvalid") : t("errorFix")}
            </Alert>
          )}
        </SaveResult>
      )}
    </form>
  );
}
