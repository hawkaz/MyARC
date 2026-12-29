"use client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, RadioGroup, Select, TextField } from "@/ui";
import { lookUp } from "./actions";
import styles from "./join.module.css";

/** A kind of household member the type allows, as the page priced it for today. */
export type HouseholdKind = { id: string; name: string; maxMembers: number; dueCents: number; details: string };
export type MemberDetail = "name" | "callSign" | "licenseClass" | "licenseExpiresOn";
/** A household member as the applicant fills them in; key only keeps React's rows apart. */
export type MemberDraft = { key: number } & { householdRuleId: string } & Record<MemberDetail, string>;
type Notice = "checking" | "found" | "foundKept" | "notFound" | "lookupFailed";

export const MEMBER_FIELD = "householdMembers";
const MEMBER_DETAILS: (MemberDetail | "householdRuleId")[] = ["householdRuleId", "name", "callSign", "licenseClass", "licenseExpiresOn"];
type Focus = "last" | "add";
const FOCUS_LAST: Focus = "last";
const FOCUS_ADD: Focus = "add";
const CALL_SIGN = /^[A-Za-z0-9/]{3,12}$/;
const NO_CLASS = "none";

/**
 * The household members step of the join form (docs/specs/application-household-members.md):
 * one group per member, filled in from the FCC records as the main applicant's details are.
 */
export function HouseholdStep(props: {
  kinds: HouseholdKind[];
  classes: string[];
  members: MemberDraft[];
  onChange: (members: MemberDraft[]) => void;
  /** Field ids are householdMembers.<index>.<detail>, as the server names them. */
  invalid: (field: string) => { isInvalid?: boolean; errorMessage?: string };
  clear: (field: string) => void;
  busy: boolean;
}) {
  const { kinds, members, onChange, invalid, clear } = props;
  const t = useTranslations("join");
  const [notices, setNotices] = useState<Record<number, { notice: Notice; callSign: string }>>({});
  // The members as they are now, for lookup replies that arrive after a change.
  const latest = useRef(members);
  useEffect(() => {
    latest.current = members;
  }, [members]);
  // After an add, focus goes to the new member's group; after a remove, to the add button or heading.
  const focusNext = useRef<Focus | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLDivElement>(null);
  const limit = kinds.reduce((sum, kind) => sum + kind.maxMembers, 0);
  useEffect(() => {
    if (focusNext.current === FOCUS_LAST) list.current?.querySelector<HTMLElement>("fieldset:last-of-type legend")?.focus();
    if (focusNext.current === FOCUS_ADD) (add.current?.querySelector<HTMLElement>("button") ?? list.current)?.focus();
    focusNext.current = null;
  }, [members.length]);

  const set = (index: number, field: MemberDetail | "householdRuleId", value: string) => {
    onChange(members.map((member, i) => (i === index ? { ...member, [field]: value } : member)));
    clear(`${MEMBER_FIELD}.${index}.${field}`);
  };

  const forget = (key: number) => setNotices((all) => Object.fromEntries(Object.entries(all).filter(([k]) => Number(k) !== key)));

  async function fill(index: number) {
    const key = members[index]!.key;
    const callSign = members[index]!.callSign.trim();
    if (!CALL_SIGN.test(callSign)) return forget(key);
    const shown = callSign.toUpperCase();
    setNotices((all) => ({ ...all, [key]: { notice: "checking", callSign: shown } }));
    const now = () => latest.current.findIndex((member) => member.key === key);
    try {
      const found = await lookUp(callSign);
      // A member removed, or a call sign changed, since the lookup started gets nothing.
      const at = now();
      if (at < 0 || latest.current[at]!.callSign.trim() !== callSign) return;
      if (!found.found) return setNotices((all) => ({ ...all, [key]: { notice: "notFound", callSign: shown } }));
      const filled = { name: found.name, licenseClass: found.licenseClass ?? "", licenseExpiresOn: found.expiresOn ?? "" };
      const member = latest.current[at]!;
      const empty = (Object.keys(filled) as (keyof typeof filled)[]).filter((field) => !member[field] && filled[field]);
      setNotices((all) => ({ ...all, [key]: { notice: empty.length ? "found" : "foundKept", callSign: shown } }));
      empty.forEach((field) => clear(`${MEMBER_FIELD}.${at}.${field}`));
      onChange(latest.current.map((m, i) => (i === at ? { ...m, ...Object.fromEntries(empty.map((field) => [field, filled[field]])) } : m)));
    } catch {
      if (now() >= 0) setNotices((all) => ({ ...all, [key]: { notice: "lookupFailed", callSign: shown } }));
    }
  }

  return (
    <div className={styles.household} id={`field-${MEMBER_FIELD}`} ref={list} tabIndex={-1}>
      {/* A refusal of the whole list (a type that stopped taking household members) shows at the group. */}
      {invalid(MEMBER_FIELD).errorMessage && <Alert tone="danger" title={invalid(MEMBER_FIELD).errorMessage!} />}
      {members.length === 0 && <p className="ma-muted">{t("householdEmpty")}</p>}
      {members.map((member, index) => {
        const id = (field: string) => `${MEMBER_FIELD}.${index}.${field}`;
        // Each detail's element id, value, change handler and error, so the fields below need no literal names.
        const f = Object.fromEntries(
          MEMBER_DETAILS.map((field) => [field, { box: `field-${id(field)}`, value: member[field], onChange: (value: string) => set(index, field, value), ...invalid(id(field)) }]),
        ) as Record<MemberDetail | "householdRuleId", { box: string; value: string; onChange: (value: string) => void; isInvalid?: boolean; errorMessage?: string }>;
        const without = (detail: (typeof f)[MemberDetail]) => Object.fromEntries(Object.entries(detail).filter(([key]) => key !== "box")) as Omit<typeof detail, "box">;
        const shown = notices[member.key];
        return (
          <fieldset key={member.key} className={styles.member}>
            <legend tabIndex={-1} className={`ma-title-3 ${styles.legend}`}>
              {t("householdMember", { number: index + 1 })}
            </legend>
            <div id={f.householdRuleId.box}>
              <RadioGroup
                label={t("householdKind")}
                options={kinds.map(({ id: kindId, name, details }) => ({ id: kindId, label: name, details }))}
                {...without(f.householdRuleId)}
                value={member.householdRuleId || null}
              />
            </div>
            <div id={f.name.box}>
              <TextField label={t("name")} {...without(f.name)} />
            </div>
            <div id={f.callSign.box}>
              <TextField
                label={t("callSign")}
                description={t("householdCallSignHelp")}
                callsign
                {...without(f.callSign)}
                onChange={(value) => {
                  f.callSign.onChange(value);
                  forget(member.key);
                }}
                onBlur={() => fill(index)}
              />
              <p role="status" className={styles.lookup}>
                {shown?.notice === "checking" && t("lookupChecking", { callSign: shown.callSign })}
                {shown?.notice === "found" && t("householdLookupFound", { callSign: shown.callSign })}
                {shown?.notice === "foundKept" && t("householdLookupFoundKept", { callSign: shown.callSign })}
                {shown?.notice === "notFound" && t("lookupNotFound", { callSign: shown.callSign })}
                {shown?.notice === "lookupFailed" && t("lookupFailed")}
              </p>
            </div>
            <div id={f.licenseClass.box}>
              <Select
                label={t("licenseClass")}
                description={t("optionalHelp")}
                options={[{ id: NO_CLASS, label: t("noClass") }, ...props.classes.map((name) => ({ id: name, label: name }))]}
                {...without(f.licenseClass)}
                value={member.licenseClass || NO_CLASS}
                onChange={(value) => f.licenseClass.onChange(value === NO_CLASS || value === null ? "" : value)}
              />
            </div>
            <div id={f.licenseExpiresOn.box}>
              <TextField label={t("licenseExpiresOn")} description={t("licenseExpiresOnHelp")} {...without(f.licenseExpiresOn)} />
            </div>
            <div>
              <Button
                isUnavailable={props.busy}
                aria-label={
                  member.name.trim()
                    ? t("householdRemoveLabel", { number: index + 1, name: member.name.trim() })
                    : t("householdRemoveUnnamed", { number: index + 1 })
                }
                onPress={() => {
                  focusNext.current = FOCUS_ADD;
                  onChange(members.filter((_, i) => i !== index));
                }}
              >
                {t("householdRemove")}
              </Button>
            </div>
          </fieldset>
        );
      })}
      <div ref={add}>
        {members.length < limit ? (
          <Button
            isUnavailable={props.busy}
            onPress={() => {
              focusNext.current = FOCUS_LAST;
              onChange([...members, { key: Date.now() + Math.random(), householdRuleId: kinds[0]?.id ?? "", name: "", callSign: "", licenseClass: "", licenseExpiresOn: "" }]);
            }}
          >
            {t("householdAdd")}
          </Button>
        ) : (
          <p className="ma-muted">{t("householdLimit", { max: limit })}</p>
        )}
      </div>
    </div>
  );
}
