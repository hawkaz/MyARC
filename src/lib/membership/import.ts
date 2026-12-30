// Member imports and saved column matchings (P1-21, docs/specs/member-import.md, part 2). Every
// function runs inside the caller's withClub transaction; queries filter on the club too.
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { importMapping, memberImport, type ClubTransaction, type ImportKind } from "@/db";
import { recordAudit } from "@/lib/audit";
import { assertPerson, currentClub, fail } from "./households.ts";
import { checkRows, IMPORT_FIELDS, ImportFileError, parseCsv, type ImportMapping } from "./import-file.ts";
import { checkPaymentRows, PAYMENT_IMPORT_FIELDS } from "./import-payments.ts";
import { MAX_NAME_LENGTH } from "./types.ts";

export type MemberImport = typeof memberImport.$inferSelect;
export type SavedImportMapping = { id: string; name: string; mapping: Record<string, string> };

/** The largest file the wizard accepts, in bytes. */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only the kind's fields, each naming a column; anything else is dropped. */
function cleanMapping(kind: ImportKind, mapping: Record<string, unknown>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const field of kind === "payments" ? PAYMENT_IMPORT_FIELDS : IMPORT_FIELDS) {
    const column = mapping[field];
    if (typeof column === "string" && column !== "") clean[field] = column;
  }
  return clean;
}

/**
 * Reads an uploaded file and keeps it as a draft import, with the matching suggested from its
 * column names left for the wizard. Throws ImportFileError for a file that can't be read.
 */
export async function createMemberImport(tx: ClubTransaction, actor: string, fileName: string, bytes: Buffer, kind: ImportKind = "members"): Promise<string> {
  const clubId = await currentClub(tx);
  await assertPerson(tx, clubId, actor);
  if (bytes.length > MAX_IMPORT_BYTES) throw new ImportFileError("tooBig", "The file is larger than 2 MB");
  // A spreadsheet (xlsx is a zip, xls a compound file) or any file with NUL bytes isn't text.
  if (bytes.subarray(0, 4).equals(Buffer.from("504b0304", "hex")) || bytes.subarray(0, 4).equals(Buffer.from("d0cf11e0", "hex")) || bytes.includes(0)) {
    throw new ImportFileError("notCsv", "The file isn't a CSV file");
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const { header, rows } = parseCsv(text);
  const name = fileName.trim().slice(0, MAX_NAME_LENGTH) || "import.csv";
  if (kind !== "members" && kind !== "payments") fail("kind", "unknown", "The import kind is not known");
  const [created] = await tx.insert(memberImport).values({ clubId, kind, fileName: name, header, rows, createdBy: actor }).returning({ id: memberImport.id });
  return created!.id;
}

/** One of the club's imports, or null. */
export async function getMemberImport(tx: ClubTransaction, id: string): Promise<MemberImport | null> {
  if (!UUID.test(id)) return null;
  const clubId = await currentClub(tx);
  const [found] = await tx
    .select()
    .from(memberImport)
    .where(and(eq(memberImport.clubId, clubId), eq(memberImport.id, id)));
  return found ?? null;
}

/** The club's newest imports, without their rows. */
export async function listMemberImports(tx: ClubTransaction, limit = 10) {
  const clubId = await currentClub(tx);
  return tx
    .select({
      id: memberImport.id,
      kind: memberImport.kind,
      fileName: memberImport.fileName,
      status: memberImport.status,
      rowCount: sql<number>`jsonb_array_length(${memberImport.rows})::int`,
      counts: memberImport.counts,
      createdAt: memberImport.createdAt,
      finishedAt: memberImport.finishedAt,
    })
    .from(memberImport)
    .where(eq(memberImport.clubId, clubId))
    .orderBy(desc(memberImport.createdAt))
    .limit(limit);
}

/** Sets a draft import's column matching; throws ImportFileError("mapping") for one that can't be used. */
export async function setImportMapping(tx: ClubTransaction, id: string, mapping: Record<string, unknown>): Promise<void> {
  const found = await getMemberImport(tx, id);
  if (!found) fail("id", "notFound", "The import is not in this club");
  if (found.status !== "draft") fail("status", "notDraft", "The import has already started");
  const clean = cleanMapping(found.kind, mapping);
  if (found.kind === "payments") checkPaymentRows(found.header, [], clean, "2000-01-01");
  else checkRows(found.header, [], clean as ImportMapping, "2000-01-01");
  await tx
    .update(memberImport)
    .set({ mapping: clean, updatedAt: sql`now()` })
    .where(and(eq(memberImport.clubId, found.clubId), eq(memberImport.id, id)));
}

/** Saves a matching under a name, replacing the kind's one with that name, and audits it. */
export async function saveImportMapping(
  tx: ClubTransaction,
  actor: string,
  name: string,
  mapping: Record<string, unknown>,
  kind: ImportKind = "members",
): Promise<string> {
  const clubId = await currentClub(tx);
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (!trimmed) fail("name", "required", "A name is required");
  if (trimmed.length > MAX_NAME_LENGTH) fail("name", "tooLong", `The name is longer than ${MAX_NAME_LENGTH} characters`);
  const clean = cleanMapping(kind, mapping);
  const [saved] = await tx
    .insert(importMapping)
    .values({ clubId, kind, name: trimmed, mapping: clean })
    .onConflictDoUpdate({ target: [importMapping.clubId, importMapping.kind, importMapping.name], set: { mapping: clean, updatedAt: sql`now()` } })
    .returning({ id: importMapping.id });
  await recordAudit(tx, { actor, action: "importMapping.save", targetType: "import_mapping", targetId: saved!.id, after: { kind, name: trimmed, mapping: clean } });
  return saved!.id;
}

/** The club's saved matchings of one kind, by name. */
export async function listImportMappings(tx: ClubTransaction, kind: ImportKind = "members"): Promise<SavedImportMapping[]> {
  const clubId = await currentClub(tx);
  return tx
    .select({ id: importMapping.id, name: importMapping.name, mapping: importMapping.mapping })
    .from(importMapping)
    .where(and(eq(importMapping.clubId, clubId), eq(importMapping.kind, kind)))
    .orderBy(asc(importMapping.name));
}
