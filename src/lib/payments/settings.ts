// The payment settings screen's server side (P1-06, docs/specs/payment-settings.md): read, check and save
// each processor's keys in payments.credentials, and test them. A saved key is never returned. Server code only.
import { isDeepStrictEqual } from "node:util";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withClub, type ClubTransaction } from "../../db/index.ts";
import { can } from "../permissions/index.ts";
import { readSetting, writeSetting } from "../settings/index.ts";
import feeGuidanceData from "./fee-guidance.json" with { type: "json" };
import { webhookUrlFor, type ConnectionTest, type PaymentProvider } from "./provider.ts";
import { providers as registered } from "./providers.ts";

/** Where to read a processor's current fees, and the date the entry was written. Never a figure. */
export type FeeGuidance = { provider: string; source: string; date: string };

export const feeGuidance: readonly FeeGuidance[] = Object.entries(
  z.record(z.string(), z.object({ source: z.url({ protocol: /^https$/ }), date: z.iso.date() }).strict()).parse(feeGuidanceData),
).map(([provider, entry]) => ({ provider, ...entry }));

export type ProviderSettingsView = {
  name: string;
  /**
   * Each key the processor needs, whether one is saved and whether it is secret (shown masked as it is typed);
   * a field with choices also gives them and its saved value.
   */
  fields: { key: string; saved: boolean; secret: boolean; choices?: readonly string[]; value?: string }[];
  /** Every key is saved. */
  connected: boolean;
  webhookUrl: string;
};

export type PaymentSettingsView = { providers: ProviderSettingsView[]; addressIsLocal: boolean; manualInstructions: string };

/** The longest text on paying by hand, as payments.manualInstructions allows. */
export const MAX_MANUAL_INSTRUCTIONS = 2000;

/** The save was refused (`forbidden`), named an unknown processor (`unknown`) or had invalid keys (`invalid`); nothing was saved. */
export class PaymentSettingsError extends Error {
  override name = "PaymentSettingsError";
  constructor(
    readonly reason: "forbidden" | "unknown" | "invalid",
    readonly fields: string[] = [],
  ) {
    super(reason === "invalid" ? `Invalid keys: ${fields.join(", ")}` : reason === "unknown" ? "Unknown payment processor" : "Changing payment settings needs the finance.post permission");
  }
}

export type TestConnectionResult = ConnectionTest | { ok: false; reason: "forbidden" | "unknown" | "notSaved" };

type Options = { providers?: Readonly<Record<string, PaymentProvider>> };
const providerNamed = (list: Readonly<Record<string, PaymentProvider>>, name: string) => (Object.hasOwn(list, name) ? list[name] : undefined);
const savedKeys = async (tx: ClubTransaction, clubId: string) => readSetting(tx, clubId, "payments.credentials");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Each processor's keys (saved or not, never their values) and webhook address. The caller checks finance.post first. */
export async function readPaymentSettings(tx: ClubTransaction, clubId: string, { providers = registered }: Options = {}): Promise<PaymentSettingsView> {
  const all = await savedKeys(tx, clubId);
  const address = new URL(await readSetting(tx, clubId, "club.address"));
  return {
    addressIsLocal: LOCAL_HOSTS.has(address.hostname),
    manualInstructions: await readSetting(tx, clubId, "payments.manualInstructions"),
    providers: Object.values(providers).map((provider) => {
      const saved = Object.hasOwn(all, provider.name) ? all[provider.name]! : {};
      const fields = provider.credentialFields.map(({ key, choices, secret }) => {
        const isSaved = Boolean(Object.hasOwn(saved, key) && saved[key]);
        // Only a field with choices returns its value: it is a setting, not a secret.
        return choices ? { key, saved: isSaved, secret: false, choices, ...(isSaved ? { value: saved[key]! } : {}) } : { key, saved: isSaved, secret: secret !== false };
      });
      return {
        name: provider.name,
        fields,
        connected: fields.every((field) => field.saved),
        webhookUrl: webhookUrlFor(address, provider.name),
      };
    }),
  };
}

/**
 * Checks and saves one processor's keys, audited with the person as actor; a blank key keeps the saved one.
 * Every key must be typed or saved and match its format. Throws PaymentSettingsError.
 */
export async function savePaymentCredentials(
  tx: ClubTransaction,
  clubId: string,
  personId: string,
  providerName: string,
  input: Readonly<Record<string, string>>,
  { providers = registered }: Options = {},
): Promise<void> {
  if (!(await can(tx, personId, "finance.post"))) throw new PaymentSettingsError("forbidden");
  const provider = providerNamed(providers, providerName);
  if (!provider) throw new PaymentSettingsError("unknown");
  // One save at a time per club: each writes the whole setting, so two at once could drop the other's keys.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`payments.credentials:${clubId}`}))`);
  const all = await savedKeys(tx, clubId);
  const saved = Object.hasOwn(all, providerName) ? all[providerName]! : {};
  const next: Record<string, string> = { ...saved };
  const invalid: string[] = [];
  for (const { key, pattern } of provider.credentialFields) {
    const typed = (Object.hasOwn(input, key) ? input[key]! : "").trim();
    if (typed) next[key] = typed;
    const value = next[key] ?? "";
    if (value.length > 4096 || !pattern.test(value)) invalid.push(key);
  }
  if (invalid.length) throw new PaymentSettingsError("invalid", invalid);
  if (isDeepStrictEqual(saved, next)) return;
  await writeSetting(tx, clubId, "payments.credentials", { ...all, [providerName]: next }, personId);
}

/** Tests one processor's saved keys with the processor. Calls nothing unless every key is saved. */
export async function testPaymentConnection(clubId: string, personId: string, providerName: string, { providers = registered }: Options = {}): Promise<TestConnectionResult> {
  const found = await withClub(clubId, async (tx) => ((await can(tx, personId, "finance.post")) ? { all: await savedKeys(tx, clubId) } : null));
  if (!found) return { ok: false, reason: "forbidden" };
  const provider = providerNamed(providers, providerName);
  if (!provider) return { ok: false, reason: "unknown" };
  const saved = Object.hasOwn(found.all, providerName) ? found.all[providerName]! : {};
  if (!provider.credentialFields.every(({ key }) => saved[key])) return { ok: false, reason: "notSaved" };
  return provider.testConnection(saved);
}

/**
 * Saves the club's text on paying by Zelle, cash or check (docs/specs/application-checkout.md), trimmed,
 * audited with the person as actor; an unchanged save writes nothing. Throws PaymentSettingsError.
 */
export async function saveManualInstructions(tx: ClubTransaction, clubId: string, personId: string, text: string): Promise<void> {
  if (!(await can(tx, personId, "finance.post"))) throw new PaymentSettingsError("forbidden");
  const value = text.trim();
  if (value.length > MAX_MANUAL_INSTRUCTIONS) throw new PaymentSettingsError("invalid", ["manualInstructions"]);
  if (value === (await readSetting(tx, clubId, "payments.manualInstructions"))) return;
  await writeSetting(tx, clubId, "payments.manualInstructions", value, personId);
}

/** One of the club's positions, and whether it is told about payments (docs/specs/payment-notifications.md). */
export type NoticePosition = { id: string; name: string; chosen: boolean };

/** The club's positions by name, each marked when payments.noticePositions names it (trimmed, in any case). The caller checks finance.post first. */
export async function readNoticePositions(tx: ClubTransaction, clubId: string): Promise<NoticePosition[]> {
  const chosen = new Set((await readSetting(tx, clubId, "payments.noticePositions")).map((name) => name.trim().toLowerCase()));
  const { rows } = await tx.execute<{ id: string; name: string }>(sql`select id, name from position where club_id = ${clubId} order by name, id`);
  return rows.map((row) => ({ ...row, chosen: chosen.has(row.name.trim().toLowerCase()) }));
}

/**
 * Saves which positions are told about payments, given the IDs of the club's positions to tell; an ID
 * that isn't one of them is refused. Audited with the person as actor; an unchanged save writes nothing.
 * Returns the names saved.
 */
export async function saveNoticePositions(tx: ClubTransaction, clubId: string, personId: string, positionIds: string[]): Promise<string[]> {
  if (!(await can(tx, personId, "finance.post"))) throw new PaymentSettingsError("forbidden");
  const positions = await readNoticePositions(tx, clubId);
  const wanted = new Set(positionIds);
  if ([...wanted].some((id) => !positions.some((p) => p.id === id))) throw new PaymentSettingsError("invalid", ["noticePositions"]);
  const names = positions.filter((p) => wanted.has(p.id)).map((p) => p.name);
  if (!isDeepStrictEqual(names, await readSetting(tx, clubId, "payments.noticePositions"))) await writeSetting(tx, clubId, "payments.noticePositions", names, personId);
  return names;
}
