"use server";
import { revalidatePath } from "next/cache";
import { withClub } from "@/db";
import { PaymentSettingsError, saveManualInstructions, saveNoticePositions, savePaymentCredentials, testPaymentConnection, type TestConnectionResult } from "@/lib/payments/settings";
import { viewer } from "../../viewer";

export type SaveState =
  | { status: "idle" }
  | { status: "saved"; at: number; names?: string[] }
  | { status: "invalid"; at: number; fields: string[] }
  | { status: "forbidden" | "unknown" | "error"; at: number };

export type TestState = { status: "idle" } | (TestConnectionResult & { status: "done"; at: number });

/** Saves one processor's keys, named by the form's provider field; a blank key keeps the saved one. */
export async function saveKeys(_state: SaveState, form: FormData): Promise<SaveState> {
  const { clubId, person } = await viewer();
  const provider = String(form.get("provider") ?? "");
  const input: Record<string, string> = {};
  for (const [name, value] of form) if (name.startsWith("key.") && typeof value === "string") input[name.slice(4)] = value;
  const at = Date.now();
  try {
    await withClub(clubId, (tx) => savePaymentCredentials(tx, clubId, person.id, provider, input));
  } catch (error) {
    if (error instanceof PaymentSettingsError) return error.reason === "invalid" ? { status: "invalid", at, fields: error.fields } : { status: error.reason, at };
    return { status: "error", at };
  }
  revalidatePath("/admin/payments", "layout");
  return { status: "saved", at };
}

/** Tests one processor's saved keys with the processor. */
export async function testKeys(_state: TestState, form: FormData): Promise<TestState> {
  const { clubId, person } = await viewer();
  return {
    status: "done",
    at: Date.now(),
    ...(await testPaymentConnection(clubId, person.id, String(form.get("provider") ?? ""))),
  };
}

/** Saves the club's text on paying by Zelle, cash or check, which applicants read on their status page. */
export async function saveInstructions(_state: SaveState, form: FormData): Promise<SaveState> {
  const { clubId, person } = await viewer();
  const at = Date.now();
  try {
    await withClub(clubId, (tx) => saveManualInstructions(tx, clubId, person.id, String(form.get("manualInstructions") ?? "")));
  } catch (error) {
    if (error instanceof PaymentSettingsError) return error.reason === "invalid" ? { status: "invalid", at, fields: error.fields } : { status: error.reason, at };
    return { status: "error", at };
  }
  revalidatePath("/admin/payments");
  return { status: "saved", at };
}

/** Saves which positions are emailed about payments: the ticked boxes' position IDs. */
export async function saveNoticePositionsForm(_state: SaveState, form: FormData): Promise<SaveState> {
  const { clubId, person } = await viewer();
  const ids = form.getAll("position").filter((value): value is string => typeof value === "string");
  const at = Date.now();
  let names: string[];
  try {
    names = await withClub(clubId, (tx) => saveNoticePositions(tx, clubId, person.id, ids));
  } catch (error) {
    if (error instanceof PaymentSettingsError) return error.reason === "invalid" ? { status: "invalid", at, fields: error.fields } : { status: error.reason, at };
    return { status: "error", at };
  }
  revalidatePath("/admin/payments");
  return { status: "saved", at, names };
}
