"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Alert, Button, Select, TextField } from "@/ui";
import { saveMatching, type MatchState } from "../actions";
import styles from "../import.module.css";

/** A field's column: the column's index in the file, or "-" when the file doesn't have it. */
export type Choices = Record<string, string>;
export type MatchGroup = { id: "person" | "record" | "term" | "household" | "payer" | "payment"; fields: string[] };

const NONE = "-";
const DATES = new Set(["licenseExpiresOn", "arrlExpiresOn", "startDate", "endDate", "paidOn"]);

/** Step 2's form: a select of the file's columns for each import field, saved column choices to start from, and a name to save these. */
export function MatchForm(props: {
  importId: string;
  header: string[];
  examples: (string | null)[];
  kind: "members" | "payments";
  groups: MatchGroup[];
  initial: Choices;
  saved: { id: string; name: string; choices: Choices; missing: string[] }[];
  backHref: string;
}) {
  const t = useTranslations("memberImport");
  const [state, formAction, pending] = useActionState<MatchState, FormData>(saveMatching, null);
  const [choices, setChoices] = useState<Choices>(props.initial);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saveAs, setSaveAs] = useState("");
  const summary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state) summary.current?.focus();
  }, [state]);
  const labels: Record<string, string> = {
    name: t("fields.name"),
    firstName: t("fields.firstName"),
    lastName: t("fields.lastName"),
    email: t("fields.email"),
    callSign: t("fields.callSign"),
    licenseClass: t("fields.licenseClass"),
    licenseExpiresOn: t("fields.licenseExpiresOn"),
    arrlMember: t("fields.arrlMember"),
    arrlExpiresOn: t("fields.arrlExpiresOn"),
    membershipType: t("fields.membershipType"),
    startDate: t("fields.startDate"),
    endDate: t("fields.endDate"),
    status: t("fields.status"),
    household: t("fields.household"),
    householdRule: t("fields.householdRule"),
    paidOn: t("fields.paidOn"),
    amount: t("fields.amount"),
    fee: t("fields.fee"),
    purpose: t("fields.purpose"),
    reference: t("fields.reference"),
  };
  const label = (field: string) => labels[field] ?? field;
  const payments = props.kind === "payments";
  const helps: Record<string, string> = {
    ...(payments ? { callSign: t("payerHelp"), amount: t("amountHelp"), fee: t("feeHelp"), purpose: t("purposeHelp"), reference: t("referenceHelp") } : { name: t("nameHelp") }),
    membershipType: t("membershipTypeHelp"),
    status: t("statusHelp"),
    arrlMember: t("arrlMemberHelp"),
    licenseClass: t("licenseClassHelp"),
    household: t("householdHelp"),
    householdRule: t("householdRuleHelp"),
  };
  const groups: Record<MatchGroup["id"], string> = {
    person: t("groups.person"),
    record: t("groups.record"),
    term: t("groups.term"),
    household: t("groups.household"),
    payer: t("groups.payer"),
    payment: t("groups.payment"),
  };
  const mappingError = payments ? t("matchErrors.paymentMapping") : t("matchErrors.mapping");
  // The link and the error go to the first required field without a column.
  const missing = (field: string) => (choices[field] ?? NONE) === NONE;
  const firstField = !payments ? "name" : missing("paidOn") ? "paidOn" : missing("amount") ? "amount" : "callSign";
  const matchErrors: Record<string, string> = { name: t("matchErrors.name"), notDraft: t("matchErrors.notDraft") };
  // A column with no name can't be matched, so it isn't offered. Each option shows the column's first value.
  const columns = [
    { id: NONE, label: t("notInFile") },
    ...props.header.flatMap((name, index) => {
      if (!name) return [];
      const example = props.examples[index];
      return [{ id: String(index), label: example ? t("columnWithExample", { name, value: example }) : t("columnEmpty", { name }) }];
    }),
  ];
  const fieldsFor = (choice: string) => Object.keys(choices).filter((field) => choices[field] === choice);
  const describe = (field: string) => {
    const choice = choices[field] ?? NONE;
    const help = helps[field] ?? (DATES.has(field) ? t("dateHelp") : null);
    const others = choice === NONE ? [] : fieldsFor(choice).filter((other) => other !== field);
    const twice = others.length ? t("alsoChosen", { fields: others.map(label).join(", ") }) : null;
    return [help, twice].filter(Boolean).join(" ") || undefined;
  };
  const chosen = new Set(Object.values(choices));
  const unused = props.header.filter((name, index) => name && !chosen.has(String(index)));
  const savedNote = savedId ? props.saved.find((saved) => saved.id === savedId) : undefined;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const data = new FormData();
    data.set("importId", props.importId);
    data.set("saveAs", saveAs);
    for (const [field, choice] of Object.entries(choices)) data.set(field, choice);
    startTransition(() => formAction(data));
  };
  // The link goes to the field's button, which React Aria gives no id of its own.
  const toName = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    document.querySelector<HTMLButtonElement>(`#match-${firstField} button`)?.focus();
  };
  const nameError = state?.error === "mapping" ? mappingError : undefined;
  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      {state && (
        <div ref={summary} tabIndex={-1}>
          <Alert tone="danger" title={t("matchFailed")}>
            {state.error === "mapping" ? (
              <a className="ma-link" href={`#match-${firstField}`} onClick={toName}>
                {mappingError}
              </a>
            ) : (
              (matchErrors[state.error] ?? t("matchErrors.failed"))
            )}
          </Alert>
        </div>
      )}
      {props.saved.length > 0 && (
        <div className={styles.stack}>
          <Select
            id="match-saved"
            label={t("useSaved")}
            placeholder={t("chooseSaved")}
            options={props.saved.map(({ id, name }) => ({ id, label: name }))}
            value={savedId}
            onChange={(id) => {
              setSavedId(id);
              const found = props.saved.find((saved) => saved.id === id);
              if (found) setChoices(found.choices);
            }}
          />
          <span role="status" className="ma-help">
            {savedNote &&
              (savedNote.missing.length
                ? t("usedSavedMissing", { name: savedNote.name, count: savedNote.missing.length, columns: savedNote.missing.join(", ") })
                : t("usedSaved", { name: savedNote.name }))}
          </span>
        </div>
      )}
      {props.groups.map((group) => (
        <fieldset key={group.id} className={styles.group}>
          <legend className="ma-title-3">{groups[group.id]}</legend>
          {group.fields.map((field) => {
            const description = describe(field);
            return (
              <Select
                key={field}
                id={`match-${field}`}
                label={label(field)}
                options={columns}
                value={choices[field] ?? NONE}
                onChange={(choice) => setChoices((current) => ({ ...current, [field]: choice ?? NONE }))}
                {...(description && { description })}
                {...(field === firstField && nameError && { isInvalid: true, errorMessage: nameError })}
              />
            );
          })}
        </fieldset>
      ))}
      <p role="status" className="ma-muted">
        {unused.length ? t("notImported", { count: unused.length, columns: unused.join(", ") }) : t("allImported")}
      </p>
      <TextField
        id="match-save-as"
        label={t("saveAs")}
        description={t("saveAsHelp")}
        value={saveAs}
        onChange={setSaveAs}
        maxLength={100}
        {...(state?.error === "name" && { isInvalid: true, errorMessage: t("matchErrors.name") })}
      />
      <div className={styles.actions}>
        <Button type="submit" variant="primary" isUnavailable={pending}>
          {pending ? t("previewing") : t("preview")}
        </Button>
        <Link className="ma-btn" href={props.backHref}>
          {t("back")}
        </Link>
      </div>
    </form>
  );
}
