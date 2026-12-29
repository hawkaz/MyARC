"use server";
import { notFound, redirect } from "next/navigation";
import { withClub } from "@/db";
import { createMemberImport, getMemberImport, IMPORT_FIELDS, ImportFileError, MembershipError, PAYMENT_IMPORT_FIELDS, saveImportMapping, setImportMapping, startImport } from "@/lib/membership";
import { can } from "@/lib/permissions";
import { viewer } from "../../viewer";

export type UploadState = { error: string; line?: number } | null;
export type MatchState = { error: string } | null;

/** Step 1: keeps the uploaded CSV as a draft import and goes on to matching its columns; needs membership.manage. */
export async function uploadImport(_previous: UploadState, form: FormData): Promise<UploadState> {
  const { clubId, person } = await viewer();
  const file = form.get("file");
  const kind = form.get("kind") === "payments" ? "payments" : "members";
  let id: string | null;
  try {
    id = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return null;
      if (!(file instanceof File)) throw new ImportFileError("empty", "No file was sent");
      // An empty file has no header row; parseCsv refuses it as "empty".
      return createMemberImport(tx, person.id, file.name, Buffer.from(await file.arrayBuffer()), kind);
    });
  } catch (error) {
    if (error instanceof ImportFileError) return { error: error.code, ...(error.line !== undefined && { line: error.line }) };
    console.error("Uploading a member import failed:", error instanceof Error ? error.name : "unknown error");
    return { error: "failed" };
  }
  if (!id) notFound();
  redirect(`/membership/import/${id}`);
}

/**
 * Step 2: sets the draft's column matching from the form's selects (each holds a column's
 * index, or "-"), saves it under a name when one is given, and goes on to the preview.
 */
export async function saveMatching(_previous: MatchState, form: FormData): Promise<MatchState> {
  const { clubId, person } = await viewer();
  const importId = String(form.get("importId") ?? "");
  const saveAs = String(form.get("saveAs") ?? "").trim();
  let result: "saved" | "forbidden" | "missing" | MatchState;
  try {
    result = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return "forbidden";
      const found = await getMemberImport(tx, importId);
      if (!found) return "missing";
      const mapping: Record<string, string> = {};
      for (const field of found.kind === "payments" ? PAYMENT_IMPORT_FIELDS : IMPORT_FIELDS) {
        const choice = String(form.get(field) ?? "-");
        const column = choice === "-" ? undefined : found.header[Number(choice)];
        if (column) mapping[field] = column;
      }
      await setImportMapping(tx, importId, mapping);
      if (saveAs) await saveImportMapping(tx, person.id, saveAs, mapping, found.kind);
      return "saved";
    });
  } catch (error) {
    if (error instanceof ImportFileError) return { error: "mapping" };
    if (error instanceof MembershipError) return { error: error.field === "name" ? "name" : error.code === "notDraft" ? "notDraft" : "failed" };
    console.error("Saving a member import matching failed:", error instanceof Error ? error.name : "unknown error");
    return { error: "failed" };
  }
  if (result === "forbidden" || result === "missing") notFound();
  if (result !== "saved") return result;
  redirect(`/membership/import/${importId}/preview`);
}

export type StartState = { error: "problems" | "notDraft" | "empty" | "failed" } | null;

/** Step 3: starts the import (startImport refuses one with problems) and goes on to its result; needs membership.manage. */
export async function startMemberImport(_previous: StartState, form: FormData): Promise<StartState> {
  const { clubId, person } = await viewer();
  const importId = String(form.get("importId") ?? "");
  let result: "started" | "forbidden" | NonNullable<StartState>;
  try {
    result = await withClub(clubId, async (tx) => {
      if (!(await can(tx, person.id, "membership.manage"))) return "forbidden";
      await startImport(tx, person.id, importId);
      return "started";
    });
  } catch (error) {
    if (error instanceof MembershipError && error.field === "id") notFound();
    if (error instanceof MembershipError && (error.code === "exist" || error.code === "notDraft")) return { error: error.code === "exist" ? "problems" : "notDraft" };
    if (error instanceof MembershipError && error.code === "empty") return { error: "empty" };
    console.error("Starting a member import failed:", error instanceof Error ? error.name : "unknown error");
    return { error: "failed" };
  }
  if (result === "forbidden") notFound();
  if (result !== "started") return result;
  redirect(`/membership/import/${importId}/result`);
}
