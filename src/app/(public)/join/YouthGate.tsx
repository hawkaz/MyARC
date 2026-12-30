"use client";
import { useMessages, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, TextField } from "@/ui";
import { askConsent, checkAge } from "./actions";
import { JoinForm, type JoinType } from "./JoinForm";
import styles from "./join.module.css";

type Field = "dateOfBirth" | "guardianName" | "guardianEmail";
type Problem = { field: Field; code: string };
type Failure = "expired" | "tooFast" | "rateLimited" | "closed" | "network";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const F = { dateOfBirth: "dateOfBirth", guardianName: "guardianName", guardianEmail: "guardianEmail" } as const;
const FIELDS: Field[] = Object.values(F);
const AGE = "age";

/**
 * With youth membership on, the join form starts here (docs/specs/youth-consent.md): the date of
 * birth only, then for an applicant under 13 only the guardian's name and email. The rest of the
 * form opens for 13 or over, or later from the guardian's consent link.
 */
export function YouthGate({ types, token: firstToken, clubName }: { types: JoinType[]; token: string; clubName: string }) {
  const t = useTranslations("youthJoin");
  // Per-field and per-failure text is read by key from the message file, which a literal t() call can't do.
  const text = useMessages().youthJoin;
  const [step, setStep] = useState<"age" | "guardian" | "join" | "sent">("age");
  const [values, setValues] = useState<Record<Field, string>>({ dateOfBirth: "", guardianName: "", guardianEmail: "" });
  const [errors, setErrors] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<Failure | "noEmail" | "">("");
  const [busy, setBusy] = useState(false);
  const [moves, setMoves] = useState(0);
  const token = useRef(firstToken);
  const website = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  // A new step, new errors or a failure move focus, so screen readers say where the applicant is.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (errors.length || failure ? summary.current : heading.current)?.focus();
  }, [step, errors, failure, moves]);
  const show = (next: typeof step, problems: Problem[] = [], failed: typeof failure = "") => {
    moved.current = true;
    setMoves((n) => n + 1);
    setStep(next);
    setErrors(problems);
    setFailure(failed);
  };

  if (step === "join") return <JoinForm types={types} token={firstToken} clubName={clubName} dateOfBirth={values.dateOfBirth.trim()} />;

  const codes = (field: Field): Record<string, string> => text.errors[field];
  const message = (problem: Problem) => codes(problem.field)[problem.code] ?? "";
  const known = (problem: Problem) => Object.hasOwn(codes(problem.field), problem.code);
  const invalid = (field: Field) => {
    const error = errors.find((e) => e.field === field);
    return error ? { isInvalid: true, errorMessage: message(error) } : {};
  };
  const set = (field: Field) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((all) => all.filter((e) => e.field !== field));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const date = values.dateOfBirth.trim();
    if (step === "age") {
      if (!date) return show("age", [{ field: "dateOfBirth", code: "required" }]);
      if (!DATE.test(date)) return show("age", [{ field: "dateOfBirth", code: "notDate" }]);
    } else {
      const problems: Problem[] = [];
      if (!values.guardianName.trim()) problems.push({ field: "guardianName", code: "required" });
      else if (values.guardianName.trim().length > 200) problems.push({ field: "guardianName", code: "tooLong" });
      if (!EMAIL.test(values.guardianEmail.trim()) || values.guardianEmail.trim().length > 254) problems.push({ field: "guardianEmail", code: "invalid" });
      if (problems.length) return show("guardian", problems);
    }
    setBusy(true);
    try {
      if (step === "age") {
        const age = await checkAge(date);
        if (!age.ok) return age.code === "closed" ? show("age", [], "closed") : show("age", [{ field: "dateOfBirth", code: age.code }]);
        return show(age.under13 ? "guardian" : "join");
      }
      const result = await askConsent({ ...values, token: token.current, website: website.current?.value ?? "" });
      if (result.ok) return result.emailed ? show("sent") : show("guardian", [], "noEmail");
      if (result.token) token.current = result.token;
      const problem = { field: result.field as Field, code: result.code };
      if (FIELDS.includes(problem.field) && known(problem)) return show(problem.field === "dateOfBirth" ? "age" : "guardian", [problem]);
      show(step, [], result.field === "form" ? (result.code as Failure) : "closed");
    } catch {
      show(step, [], "network");
    } finally {
      setBusy(false);
    }
  }

  if (step === "sent") {
    return (
      <section className={styles.form} aria-labelledby="youth-sent">
        <h1 id="youth-sent" ref={heading} tabIndex={-1} className={`ma-title-1 ${styles.heading}`}>
          {t("sentTitle")}
        </h1>
        <Alert tone="success" title={t("sent")}>
          {t("sentBody", { email: values.guardianEmail.trim() })}
        </Alert>
      </section>
    );
  }

  const label = (field: Field) => text[field];
  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-busy={busy}>
      <div>
        {step === "guardian" && <p className="ma-small ma-muted">{t("progress")}</p>}
        <h1 ref={heading} tabIndex={-1} className={`ma-title-1 ${styles.heading}`}>
          {step === "age" ? t("ageTitle") : t("guardianTitle")}
        </h1>
        <p className="ma-muted">{step === "age" ? t("ageIntro") : t("guardianIntro", { clubName })}</p>
      </div>
      {(errors.length > 0 || failure) && (
        <div ref={summary} tabIndex={-1} className={styles.summary}>
          {failure ? (
            <Alert tone="danger" title={text.failed[failure]} />
          ) : (
            <Alert
              tone="danger"
              title={t("problem")}
              action={
                <ul className={styles.summaryList}>
                  {errors.map((error) => (
                    <li key={error.field}>
                      <a className="ma-link" href={`#youth-${error.field}`}>
                        {`${label(error.field)}: ${message(error)}`}
                      </a>
                    </li>
                  ))}
                </ul>
              }
            />
          )}
        </div>
      )}
      {step === "age" ? (
        <TextField id="youth-dateOfBirth" label={t("dateOfBirth")} description={t("dateOfBirthHelp")} autoComplete="bday" value={values.dateOfBirth} onChange={set(F.dateOfBirth)} {...invalid(F.dateOfBirth)} />
      ) : (
        <>
          <TextField id="youth-guardianName" label={t("guardianName")} value={values.guardianName} onChange={set(F.guardianName)} {...invalid(F.guardianName)} />
          <TextField
            id="youth-guardianEmail"
            label={t("guardianEmail")}
            description={t("guardianEmailHelp")}
            type="email"
            value={values.guardianEmail}
            onChange={set(F.guardianEmail)}
            {...invalid(F.guardianEmail)}
          />
        </>
      )}
      {/* Spam protection without a puzzle, as on the rest of the form. */}
      <div className={styles.trap} aria-hidden="true">
        <label>
          {t("website")}
          <input ref={website} name="website" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
      <div className={styles.actions}>
        <Button type="submit" variant="primary" isUnavailable={busy}>
          {step === "age" ? t("continue") : busy ? t("sending") : t("send")}
        </Button>
        {step === "guardian" && (
          <Button isUnavailable={busy} onPress={() => show(AGE)}>
            {t("back")}
          </Button>
        )}
      </div>
    </form>
  );
}
