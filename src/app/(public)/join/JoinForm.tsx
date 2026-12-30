"use client";
import { useMessages, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { Alert, Button, RadioGroup, Select, TextField } from "@/ui";
import { lookUp, sendApplication } from "./actions";
import { HouseholdStep, MEMBER_FIELD, type HouseholdKind, type MemberDraft } from "./HouseholdStep";
import styles from "./join.module.css";

type Kind = "text" | "choice" | "yes_no" | "date";
export type JoinType = {
  id: string;
  name: string;
  /** Price, term and who can apply, in one sentence for the option's details. */
  details: string;
  fields: { id: string; label: string; helpText: string; kind: Kind; choices: string[]; required: boolean }[];
  /** What the main applicant's term costs if sent today. */
  dueCents: number;
  /** The household members the type allows; empty when it allows none. */
  householdKinds: HouseholdKind[];
};
type Detail = "callSign" | "name" | "email" | "licenseClass" | "licenseExpiresOn";
type Problem = { field: string; code: string; fixed?: boolean };
type StepKey = "type" | "details" | "household" | "questions" | "check";
type Notice = "checking" | "found" | "foundKept" | "notFound" | "lookupFailed" | "";
type Failure = "expired" | "tooFast" | "rateLimited" | "closed" | "network" | "retired" | "changed" | "consent";

const DETAILS: Detail[] = ["callSign", "name", "email", "licenseClass", "licenseExpiresOn"];
const CLASSES = ["Technician", "General", "Amateur Extra", "Advanced", "Novice", "Technician Plus"];
const NO_CLASS = "none";
const YES = "yes";
const NO = "no";
const UNANSWERED = "unanswered";
const TYPE_FIELD = "membershipTypeId";
const LIST_SEPARATOR = ", ";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CALL_SIGN = /^[A-Za-z0-9/]{3,12}$/;
const focusField = (field: string) => document.querySelector<HTMLElement>(`#field-${CSS.escape(field)} :is(input, button)`)?.focus();
// A date on the check page in the club's format; anything else as typed.
function asDate(value: string): string {
  try {
    return formatCalendarDate(value);
  } catch {
    return value;
  }
}

/** The public application form, in short steps with a check-your-answers page: docs/specs/join-form.md. */
export function JoinForm({
  types,
  token: firstToken,
  clubName,
  dateOfBirth,
  consentToken,
}: {
  types: JoinType[];
  token: string;
  clubName: string;
  /** With youth membership on, the date of birth given before the form (docs/specs/youth-consent.md). */
  dateOfBirth?: string;
  /** From a guardian's consent link, for an applicant under 13. */
  consentToken?: string;
}) {
  const t = useTranslations("join");
  // Per-field and per-step text is read by key from the message file, which a literal t() call can't do.
  const text = useMessages().join;
  const [step, setStep] = useState(0);
  const [typeId, setTypeId] = useState(types.length === 1 ? types[0]!.id : "");
  const [details, setDetails] = useState<Record<Detail, string>>({ callSign: "", name: "", email: "", licenseClass: "", licenseExpiresOn: "" });
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [members, setMembers] = useState<MemberDraft[]>([]);
  const [notice, setNotice] = useState<Notice>("");
  const [errors, setErrors] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<Failure | "">("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ emailed: boolean; payUrl?: string | undefined; dueCents?: number | undefined } | null>(null);
  const [changing, setChanging] = useState(false);
  const token = useRef(firstToken);
  const website = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  // Opened after the date of birth step, the form takes focus at once, as a new step does.
  const moved = useRef(Boolean(dateOfBirth));
  // The call sign as typed now, so a lookup reply for an older one is dropped.
  const typedCallSign = useRef("");
  const onDetails = useRef(false);
  // Counts moves, so the same failure twice still moves focus back to the summary.
  const [moves, setMoves] = useState(0);

  const type = types.find((candidate) => candidate.id === typeId);
  const fields = type?.fields ?? [];
  // Before a type is chosen, count the questions step if any type has one.
  const hasQuestions = type ? fields.length > 0 : types.some((candidate) => candidate.fields.length > 0);
  const kinds = type?.householdKinds ?? [];
  // Likewise the household step: shown for a type with household kinds, or before a type is chosen if any has them.
  const hasHousehold = type ? kinds.length > 0 : types.some((candidate) => candidate.householdKinds.length > 0);
  const steps: StepKey[] = ["type", "details", ...(hasHousehold ? (["household"] as const) : []), ...(hasQuestions ? (["questions"] as const) : []), "check"];
  // Members are sent only for a type that takes them, and only kinds of that type.
  const sentMembers = members.filter((member) => kinds.some((kind) => kind.id === member.householdRuleId));
  const totalCents = (type?.dueCents ?? 0) + sentMembers.reduce((sum, member) => sum + (kinds.find((kind) => kind.id === member.householdRuleId)?.dueCents ?? 0), 0);
  const current = steps[step]!;
  useEffect(() => {
    onDetails.current = current === "details";
  }, [current]);
  const last = steps.length - 1;
  // The step a field from the server is on, or -1 for a problem with the whole form.
  const stepOf = (field: string) =>
    field === TYPE_FIELD
      ? 0
      : DETAILS.includes(field as Detail)
        ? 1
        : field === MEMBER_FIELD || field.startsWith(`${MEMBER_FIELD}.`)
          ? steps.indexOf("household")
          : fields.some((f) => f.id === field)
            ? steps.indexOf("questions")
            : -1;

  // A new step, new errors or the result move focus, so screen readers say where the applicant is.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (errors.length || failure ? summary.current : heading.current)?.focus();
  }, [step, errors, failure, sent, moves]);

  const go = (next: number, nextErrors: Problem[] = []) => {
    moved.current = true;
    setMoves((n) => n + 1);
    setStep(next);
    setErrors(nextErrors);
    setFailure("");
  };
  const fail = (reason: Failure) => {
    moved.current = true;
    setMoves((n) => n + 1);
    setFailure(reason);
  };
  // A field's error goes once the applicant changes it; the summary stays until the next Continue.
  const clear = (field: string) => setErrors((all) => all.map((e) => (e.field === field ? { ...e, fixed: true } : e)));
  const message = ({ field, code }: Problem) => {
    if (field === TYPE_FIELD) return text.errors.type;
    if (field === MEMBER_FIELD) return code === "notAllowed" ? text.errors.householdNotAllowed : text.errors.answerInvalid;
    if (field.startsWith(`${MEMBER_FIELD}.`)) {
      const detail = field.split(".")[2];
      if (code === "full") return text.errors.householdFull;
      if (code === "duplicate") return text.errors.householdDuplicate;
      if (detail === "householdRuleId") return text.errors.householdKind;
      if (detail === "name") return code === "tooLong" ? text.errors.tooLong : text.errors.householdName;
      return text.errors[detail as Detail] ?? text.errors.answerInvalid;
    }
    if (code === "tooLong" && (field === "name" || field === "email")) return text.errors.tooLong;
    if (DETAILS.includes(field as Detail)) return text.errors[field as Detail];
    return code === "required" ? text.errors.answerRequired : code === "notDate" ? text.errors.answerDate : text.errors.answerInvalid;
  };
  const labelOf = (field: string) => {
    if (field === TYPE_FIELD) return text.type;
    if (DETAILS.includes(field as Detail)) return text[field as Detail];
    if (field === MEMBER_FIELD) return text.steps.household;
    if (field.startsWith(`${MEMBER_FIELD}.`)) {
      const [, index, detail] = field.split(".");
      const label = detail === "householdRuleId" ? text.householdKind : (text[detail as Detail] ?? "");
      return t("householdFieldLabel", { number: Number(index) + 1, field: label });
    }
    return fields.find((f) => f.id === field)?.label ?? field;
  };

  function check(key: StepKey): Problem[] {
    const problems: Problem[] = [];
    if (key === "type" && !type) problems.push({ field: TYPE_FIELD, code: "required" });
    if (key === "details") {
      if (details.callSign.trim() && !CALL_SIGN.test(details.callSign.trim())) problems.push({ field: "callSign", code: "invalid" });
      if (!details.name.trim()) problems.push({ field: "name", code: "required" });
      else if (details.name.trim().length > 200) problems.push({ field: "name", code: "tooLong" });
      if (details.email.trim().length > 254) problems.push({ field: "email", code: "tooLong" });
      else if (!EMAIL.test(details.email.trim())) problems.push({ field: "email", code: "invalid" });
      if (details.licenseExpiresOn.trim() && !DATE.test(details.licenseExpiresOn.trim())) problems.push({ field: "licenseExpiresOn", code: "notDate" });
    }
    if (key === "household") {
      members.forEach((member, index) => {
        const at = `${MEMBER_FIELD}.${index}`;
        if (!kinds.some((kind) => kind.id === member.householdRuleId)) problems.push({ field: `${at}.householdRuleId`, code: "required" });
        if (!member.name.trim()) problems.push({ field: `${at}.name`, code: "required" });
        else if (member.name.trim().length > 200) problems.push({ field: `${at}.name`, code: "tooLong" });
        if (member.callSign.trim() && !CALL_SIGN.test(member.callSign.trim())) problems.push({ field: `${at}.callSign`, code: "invalid" });
        if (member.licenseExpiresOn.trim() && !DATE.test(member.licenseExpiresOn.trim())) problems.push({ field: `${at}.licenseExpiresOn`, code: "notDate" });
      });
      for (const kind of kinds) {
        const over = members.map((member, index) => ({ member, index })).filter(({ member }) => member.householdRuleId === kind.id).slice(kind.maxMembers);
        for (const { index } of over) problems.push({ field: `${MEMBER_FIELD}.${index}.householdRuleId`, code: "full" });
      }
    }
    if (key === "questions") {
      for (const field of fields) {
        const value = answers[field.id];
        if (value === undefined || value === "") {
          if (field.required) problems.push({ field: field.id, code: "required" });
        } else if (field.kind === "date" && typeof value === "string" && !DATE.test(value.trim())) problems.push({ field: field.id, code: "notDate" });
      }
    }
    return problems;
  }

  async function fillFromLicense() {
    const callSign = details.callSign.trim();
    if (!CALL_SIGN.test(callSign)) return setNotice("");
    // A reply for a call sign changed since, or arriving after the applicant moved on, is dropped.
    const stale = () => typedCallSign.current.trim() !== callSign || onDetails.current !== true;
    setNotice("checking");
    try {
      const found = await lookUp(callSign);
      if (stale()) return;
      if (!found.found) return setNotice("notFound");
      // Only fields still empty when the reply arrives are filled, so nothing typed meanwhile is overwritten.
      const filled = { name: found.name, licenseClass: found.licenseClass ?? "", licenseExpiresOn: found.expiresOn ?? "" };
      const keys = Object.keys(filled) as (keyof typeof filled)[];
      const empty = (d: Record<Detail, string>) => keys.filter((field) => !d[field] && filled[field]);
      setNotice(empty(details).length ? "found" : "foundKept");
      empty(details).forEach(clear);
      setDetails((d) => ({ ...d, ...Object.fromEntries(empty(d).map((field) => [field, filled[field]])) }));
    } catch {
      if (!stale()) setNotice("lookupFailed");
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (current !== "check") {
      const problems = check(current);
      if (problems.length) return go(step, problems);
      if (!changing) return go(step + 1);
      // After a Change, go back to Check your answers, unless a later step now needs answers
      // (another type with required questions, say).
      const pending = steps.findIndex((key, index) => index > step && index < last && check(key).length > 0);
      if (pending < 0) setChanging(false);
      return go(pending >= 0 ? pending : last);
    }
    setBusy(true);
    const kept = Object.fromEntries(Object.entries(answers).filter(([id]) => fields.some((field) => field.id === id)));
    try {
      const householdMembers = sentMembers.map(({ householdRuleId, name, callSign, licenseClass, licenseExpiresOn }) => ({ householdRuleId, name, callSign, licenseClass, licenseExpiresOn }));
      const result = await sendApplication({ membershipTypeId: typeId, ...details, answers: kept, householdMembers, ...(dateOfBirth ? { dateOfBirth } : {}), ...(consentToken ? { consentToken } : {}), token: token.current, website: website.current?.value ?? "" });
      if (result.ok) {
        moved.current = true;
        return setSent({ emailed: result.emailed, payUrl: result.payUrl, dueCents: result.dueCents });
      }
      if (result.token) token.current = result.token;
      // A type retired since the page loaded can't be chosen again here: the page must be loaded again.
      if (result.field === TYPE_FIELD && result.code === "retired") return fail("retired");
      // The consent link stopped working since the page loaded (used, or run out).
      if (result.field === "consent") return fail("consent");
      const problems = result.field === "answers" ? (result.problems ?? []).map((p) => ({ field: p.fieldId, code: p.code })) : [{ field: result.field, code: result.code }];
      const first = problems.map((p) => stepOf(p.field)).find((index) => index >= 0);
      // A question this page doesn't show, or a refusal of the whole form.
      if (first === undefined || problems.some((p) => stepOf(p.field) < 0)) {
        return fail(result.field === "form" ? (result.code as Failure) : result.field === "club" ? "closed" : "changed");
      }
      go(first, problems);
    } catch {
      fail("network");
    } finally {
      setBusy(false);
    }
  }

  const email = details.email.trim();
  // Refusals that only loading the page again can fix.
  const deadEnd = failure === "retired" || failure === "changed" || failure === "closed" || failure === "consent";
  if (sent) {
    return (
      <section className={styles.form} aria-labelledby="join-sent">
        <h1 id="join-sent" ref={heading} tabIndex={-1} className={`ma-title-1 ${styles.heading}`}>
          {t("sentTitle")}
        </h1>
        <Alert tone="success" title={t("sent", { clubName })}>
          {sent.emailed ? t("sentEmail", { email }) : t("sentNoEmail", { email })}
        </Alert>
        {sent.payUrl && sent.dueCents && (
          <>
            <p className={styles.heading}>{sent.emailed ? t("sentPay", { amount: formatMoney(sent.dueCents) }) : t("sentPayNoEmail", { amount: formatMoney(sent.dueCents) })}</p>
            <div>
              <a href={sent.payUrl} className={`ma-btn ma-btn-primary ${styles.buttonLink}`}>
                {t("sentPayLink", { amount: formatMoney(sent.dueCents) })}
              </a>
            </div>
          </>
        )}
      </section>
    );
  }

  const invalid = (field: string) => {
    const error = errors.find((e) => e.field === field && !e.fixed);
    return error ? { isInvalid: true, errorMessage: message(error) } : {};
  };
  const setDetail = (field: Detail) => (value: string | null) => {
    setDetails((d) => ({ ...d, [field]: value ?? "" }));
    clear(field);
  };
  // Each detail's value, change handler and error, so the fields below need no literal names.
  const props = Object.fromEntries(DETAILS.map((field) => [field, { value: details[field], onChange: setDetail(field), ...invalid(field) }])) as Record<
    Detail,
    { value: string; onChange: (value: string | null) => void; isInvalid?: boolean; errorMessage?: string }
  >;
  const yesNo = [
    { id: YES, label: t("yes") },
    { id: NO, label: t("no") },
  ];
  const shown = (value: string | boolean | undefined, kind?: Kind) =>
    value === true ? t("yes") : value === false ? t("no") : !value ? t("notGiven") : kind === "date" ? asDate(value) : value;
  const callSign = details.callSign.trim().toUpperCase();
  const answerRows: { label: string; value: ReactNode; target: StepKey; mono?: boolean }[] = [
    { label: text.type, value: type?.name ?? "", target: "type" },
    { label: text.callSign, value: shown(callSign), target: "details", mono: Boolean(callSign) },
    { label: text.name, value: shown(details.name), target: "details" },
    { label: text.email, value: shown(email), target: "details" },
    { label: text.licenseClass, value: shown(details.licenseClass), target: "details" },
    { label: text.licenseExpiresOn, value: shown(details.licenseExpiresOn, "date"), target: "details" },
    ...(kinds.length
      ? sentMembers.length
        ? sentMembers.map((member, index) => ({
            label: t("householdMember", { number: index + 1 }),
            value: (
              <>
                {[member.name.trim(), kinds.find((kind) => kind.id === member.householdRuleId)?.name].filter(Boolean).join(LIST_SEPARATOR)}
                {member.callSign.trim() && (
                  <>
                    {LIST_SEPARATOR}
                    <span className="ma-callsign">{member.callSign.trim().toUpperCase()}</span>
                  </>
                )}
              </>
            ),
            target: "household" as const,
          }))
        : [{ label: text.steps.household, value: t("householdNone"), target: "household" as const }]
      : []),
    ...fields.map((field) => ({ label: field.label, value: shown(answers[field.id], field.kind), target: "questions" as const })),
  ];

  return (
    <form className={styles.form} onSubmit={submit} noValidate aria-busy={busy}>
      <div>
        <p className="ma-small ma-muted">{t("progress", { step: step + 1, total: steps.length })}</p>
        <h1 ref={heading} tabIndex={-1} className={`ma-title-1 ${styles.heading}`}>
          {text.steps[current]}
        </h1>
        <p className="ma-muted">{text.intro[current]}</p>
      </div>
      {(errors.length > 0 || failure) && (
        <div ref={summary} tabIndex={-1} className={styles.summary}>
          {failure ? (
            <Alert
              tone="danger"
              title={text.failed[failure]}
              {...(deadEnd
                ? {
                    action: (
                      <a className="ma-link" href={consentToken ? `/join/consent/${consentToken}` : "/join"}>
                        {t("reload")}
                      </a>
                    ),
                  }
                : {})}
            />
          ) : (
            <Alert
              tone="danger"
              title={t("problem")}
              action={
                <ul className={styles.summaryList}>
                  {errors.map((error) => (
                    <li key={error.field}>
                      <a
                        className="ma-link"
                        href={`#field-${error.field}`}
                        onClick={(event) => {
                          event.preventDefault();
                          requestAnimationFrame(() => focusField(error.field));
                        }}
                      >
                        {/[?.!:]$/.test(labelOf(error.field)) ? `${labelOf(error.field)} ${message(error)}` : `${labelOf(error.field)}: ${message(error)}`}
                      </a>
                    </li>
                  ))}
                </ul>
              }
            />
          )}
        </div>
      )}
      {current === "type" && (
        <div id={`field-${TYPE_FIELD}`}>
          <RadioGroup
            label={t("type")}
            options={types.map(({ id, name, details: about }) => ({ id, label: name, details: about }))}
            value={typeId || null}
            onChange={(value) => {
              setTypeId(value);
              clear(TYPE_FIELD);
            }}
            {...invalid(TYPE_FIELD)}
          />
        </div>
      )}
      {current === "details" && (
        <>
          <div id="field-callSign">
            <TextField
              label={t("callSign")}
              description={t("callSignHelp")}
              callsign
              {...props.callSign}
              onChange={(value) => {
                typedCallSign.current = value;
                props.callSign.onChange(value);
                setNotice("");
              }}
              onBlur={fillFromLicense}
            />
            {/* Always in the page, so screen readers announce the text when it arrives. */}
            <p role="status" className={styles.lookup}>
              {notice === "checking" && t("lookupChecking", { callSign })}
              {notice === "found" && t("lookupFound", { callSign })}
              {notice === "foundKept" && t("lookupFoundKept", { callSign })}
              {notice === "notFound" && t("lookupNotFound", { callSign })}
              {notice === "lookupFailed" && t("lookupFailed")}
            </p>
          </div>
          <div id="field-name">
            <TextField label={t("name")} autoComplete="name" {...props.name} />
          </div>
          <div id="field-email">
            <TextField label={t("email")} description={t("emailHelp")} type="email" autoComplete="email" {...props.email} />
          </div>
          <div id="field-licenseClass">
            <Select
              label={t("licenseClass")}
              description={t("optionalHelp")}
              options={[{ id: NO_CLASS, label: t("noClass") }, ...CLASSES.map((name) => ({ id: name, label: name }))]}
              {...props.licenseClass}
              value={details.licenseClass || NO_CLASS}
              onChange={(value) => props.licenseClass.onChange(value === NO_CLASS ? "" : value)}
            />
          </div>
          <div id="field-licenseExpiresOn">
            <TextField label={t("licenseExpiresOn")} description={t("licenseExpiresOnHelp")} {...props.licenseExpiresOn} />
          </div>
        </>
      )}
      {current === "household" && (
        <HouseholdStep
          kinds={kinds}
          classes={CLASSES}
          members={members}
          busy={busy}
          invalid={invalid}
          clear={clear}
          onChange={(next) => {
            // Adding or removing renumbers members, so their fields' errors go; the summary stays until the next Continue.
            if (next.length !== members.length) setErrors((all) => all.map((e) => (e.field.startsWith(`${MEMBER_FIELD}`) ? { ...e, fixed: true } : e)));
            setMembers(next);
          }}
        />
      )}
      {current === "questions" &&
        fields.map((field) => {
          const help = [field.required ? "" : t("optionalHelp"), field.helpText, field.kind === "date" ? t("dateHelp") : ""].filter(Boolean).join(" ");
          const common = { label: field.label, ...(help ? { description: help } : {}), ...invalid(field.id) };
          const value = answers[field.id];
          const answer = (next: string | boolean | null) => {
            setAnswers((a) => ({ ...a, [field.id]: next ?? "" }));
            clear(field.id);
          };
          return (
            <div id={`field-${field.id}`} key={field.id}>
              {field.kind === "choice" || field.kind === "yes_no" ? (
                <Select
                  {...common}
                  placeholder={t("chooseAnswer")}
                  options={[
                    // An optional question can be put back to unanswered.
                    ...(field.required ? [] : [{ id: UNANSWERED, label: t("notAnswered") }]),
                    ...(field.kind === "choice" ? field.choices.map((choice) => ({ id: choice, label: choice })) : yesNo),
                  ]}
                  value={field.kind === "yes_no" ? (value === true ? YES : value === false ? NO : null) : typeof value === "string" && value ? value : null}
                  onChange={(next) => answer(next === null || next === UNANSWERED ? null : field.kind === "yes_no" ? next === YES : next)}
                />
              ) : (
                <TextField {...common} value={typeof value === "string" ? value : ""} onChange={answer} />
              )}
            </div>
          );
        })}
      {current === "check" && (
        <dl className={`ma-facts ${styles.answers}`}>
          {answerRows.map((row, index) => (
            <div key={index} className={styles.answer}>
              <dt>{row.label}</dt>
              <dd className={row.mono ? "ma-callsign" : undefined}>{row.value}</dd>
              <dd>
                <Button
                  variant="quiet"
                  isUnavailable={busy || deadEnd}
                  aria-label={t("changeLabel", { field: row.label })}
                  onPress={() => {
                    setChanging(true);
                    go(steps.indexOf(row.target));
                  }}
                >
                  {t("change")}
                </Button>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {(current === "household" || current === "check") && kinds.length > 0 && (
        <p className={`ma-title-3 ${styles.total}`} aria-live="polite">
          {t("total", { amount: totalCents === 0 ? t("free") : formatMoney(totalCents) })}
        </p>
      )}
      {/* Spam protection without a puzzle: people never see or fill this field. */}
      <div className={styles.trap} aria-hidden="true">
        <label>
          {t("website")}
          <input ref={website} name="website" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
      {/* After a refusal that sending again can't fix, the reload link in the summary is the way on. */}
      {!deadEnd && (
        <div className={styles.actions}>
          <Button type="submit" variant="primary" isUnavailable={busy}>
            {current === "check" ? (busy ? t("sending") : t("send")) : t("continue")}
          </Button>
          {step > 0 && (
            <Button isUnavailable={busy} onPress={() => go(step - 1)}>
              {t("back")}
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
