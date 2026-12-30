"use client";
import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { FileTrigger } from "react-aria-components";
import { Alert, Button, RadioGroup } from "@/ui";
import { uploadImport, type UploadState } from "./actions";
import styles from "./import.module.css";

const CSV_TYPES = [".csv", "text/csv"];
const MAX_BYTES = 2 * 1024 * 1024;
/** What a file can hold (docs/specs/payment-import.md); the first is chosen at first. */
const KINDS = ["members", "payments"] as const;

/** A problem the browser can see before sending: no file, not a CSV file by its name, empty, or too big. */
function checkFile(file: File | null): string | null {
  if (!file) return "noFile";
  if (!/\.csv$/i.test(file.name)) return "notCsv";
  if (file.size === 0) return "empty";
  return file.size > MAX_BYTES ? "tooBig" : null;
}

/** Step 1's form: say what the file holds, choose a CSV file and upload it; a refused file says why and how to fix it. */
export function UploadForm() {
  const t = useTranslations("memberImport");
  const [state, formAction, pending] = useActionState<UploadState, FormData>(uploadImport, null);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<string>(KINDS[0]);
  // A problem found here, and whether the server's answer is about an earlier file.
  const [local, setLocal] = useState<{ error: string; at: number } | null>(null);
  const [stale, setStale] = useState(false);
  const summary = useRef<HTMLDivElement>(null);
  const shown = local ?? (state && !stale ? state : null);
  useEffect(() => {
    if (shown) summary.current?.focus();
  }, [state, local]); // eslint-disable-line react-hooks/exhaustive-deps -- focus once per new answer
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const problem = checkFile(file);
    if (problem) {
      setLocal({ error: problem, at: Date.now() });
      return;
    }
    setLocal(null);
    setStale(false);
    const data = new FormData();
    data.set("file", file!);
    data.set("kind", kind);
    startTransition(() => formAction(data));
  };
  const line = shown && "line" in shown ? (shown.line ?? 0) : 0;
  const messages: Record<string, string> = {
    noFile: t("noFile"),
    empty: t("fileErrors.empty"),
    unclosedQuote: t("fileErrors.unclosedQuote", { line }),
    duplicateHeader: t("fileErrors.duplicateHeader"),
    tooManyRows: t("fileErrors.tooManyRows"),
    tooBig: t("fileErrors.tooBig"),
    notCsv: t("fileErrors.notCsv"),
  };
  const error = shown && (messages[shown.error] ?? t("fileErrors.failed"));
  const kindLabels = { members: t("kinds.members"), payments: t("kinds.payments") };
  const kindHelp = { members: t("kindHelp.members"), payments: t("kindHelp.payments") };
  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      {shown && (
        <div ref={summary} tabIndex={-1}>
          <Alert tone="danger" title={t("uploadFailed")}>
            <a className="ma-link" href="#import-file">
              {error}
            </a>
          </Alert>
        </div>
      )}
      <RadioGroup
        id="import-kind"
        label={t("kindLabel")}
        value={kind}
        onChange={setKind}
        options={KINDS.map((id) => ({ id, label: kindLabels[id], details: kindHelp[id] }))}
      />
      <div className={`${styles.file}${error ? ` ${styles.invalid}` : ""}`}>
        <span className="ma-label" id="file-label">
          {t("fileLabel")}
        </span>
        <span className="ma-help" id="file-help">
          {t("fileHelp")}
        </span>
        <FileTrigger
          acceptedFileTypes={CSV_TYPES}
          onSelect={(files) => {
            setFile(files?.[0] ?? null);
            setLocal(null);
            setStale(true);
          }}
        >
          <Button
            id="import-file"
            aria-labelledby="file-label import-file"
            aria-describedby="file-help file-chosen file-error"
            aria-invalid={error ? true : undefined}
          >
            {t("chooseFile")}
          </Button>
        </FileTrigger>
        <span id="file-chosen" role="status">
          {file && t("chosen", { name: file.name })}
        </span>
        {error && (
          <span id="file-error" className="ma-error">
            <CircleAlert className="ma-icon" aria-hidden />
            <span>{error}</span>
          </span>
        )}
      </div>
      <div className={styles.actions}>
        <Button type="submit" variant="primary" isUnavailable={pending}>
          {pending ? t("uploading") : t("upload")}
        </Button>
      </div>
    </form>
  );
}
