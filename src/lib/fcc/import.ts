// Loads the FCC's weekly amateur file into fcc_license (P1-15, docs/specs/fcc-license-data.md).
// Each file is streamed line by line into a temporary staging table in batches, then the
// table is replaced in the caller's transaction: if anything fails, the old rows stay.
import { sql, type SQL } from "drizzle-orm";
import type { ClubTransaction } from "../../db/index.ts";
import { AM, EN, FILES, HD, fccDate, licenseeName } from "./records.ts";
import { readZipEntries, zipEntryChunks, ZipError, type ZipEntryInfo } from "./zip.ts";

export interface ImportCounts {
  /** Record lines read from each file. */
  lines: { HD: number; EN: number; AM: number };
  /** Lines that were blank or not a record of the file's type. */
  skipped: number;
  licenses: number;
}

const BATCH = 1000;
/** Held by an import until it commits; the license check takes it to wait for that. */
export const FCC_IMPORT_LOCK = "myarc:fcc_import";

// PostgreSQL text can't hold NUL; a line ends with LF or CRLF.
const clean = (line: string) => line.replace(/\r$/, "").replaceAll("\0", "");

async function* lines(chunks: AsyncIterable<Buffer>): AsyncGenerator<string> {
  // The FCC writes the files in UTF-8 (checked against a real file; see the spec). A byte that
  // isn't valid UTF-8 becomes U+FFFD rather than failing the import.
  const decoder = new TextDecoder("utf-8");
  let rest = "";
  for await (const chunk of chunks) {
    const text = rest + decoder.decode(chunk, { stream: true });
    const parts = text.split("\n");
    rest = parts.pop()!;
    for (const line of parts) yield clean(line);
  }
  rest += decoder.decode();
  if (rest) yield clean(rest);
}

type Row = (string | number | null)[];

interface Staging {
  type: "HD" | "EN" | "AM";
  /** A line with fewer fields is skipped. */
  fields: number;
  table: string;
  row: (fields: string[]) => Row;
}

const STAGING: Staging[] = [
  {
    type: "HD",
    fields: HD.cancelledOn + 1,
    table: "fcc_stage_hd",
    row: (f) => [Number(f[HD.id]), f[HD.callSign]!.trim().toUpperCase(), f[HD.status]!.trim(), fccDate(f[HD.grantedOn]), fccDate(f[HD.expiresOn]), fccDate(f[HD.cancelledOn])],
  },
  { type: "EN", fields: EN.lastName + 1, table: "fcc_stage_en", row: (f) => [Number(f[EN.id]), f[EN.entityType]?.trim() ?? "", licenseeName(f)] },
  { type: "AM", fields: AM.operatorClass + 1, table: "fcc_stage_am", row: (f) => [Number(f[AM.id]), f[AM.operatorClass]?.trim() || null] },
];

async function insertBatch(tx: ClubTransaction, table: string, rows: Row[]): Promise<void> {
  const values: SQL[] = rows.map((row) => sql`(${sql.join(row.map((v) => sql`${v}`), sql`, `)})`);
  await tx.execute(sql`insert into ${sql.identifier(table)} values ${sql.join(values, sql`, `)}`);
}

async function stage(tx: ClubTransaction, path: string, entry: ZipEntryInfo, staging: Staging, counts: ImportCounts): Promise<void> {
  let batch: Row[] = [];
  for await (const line of lines(zipEntryChunks(path, entry))) {
    const fields = line.split("|");
    const id = Number(fields[1]);
    if (fields[0] !== staging.type || fields.length < staging.fields || !Number.isSafeInteger(id) || id <= 0 || (staging.type === "HD" && !fields[HD.callSign]?.trim())) {
      counts.skipped++;
      continue;
    }
    counts.lines[staging.type]++;
    batch.push(staging.row(fields));
    if (batch.length === BATCH) {
      await insertBatch(tx, staging.table, batch);
      batch = [];
    }
  }
  if (batch.length) await insertBatch(tx, staging.table, batch);
}

/** Replaces every row of fcc_license with the licenses in the zip at path, inside tx. */
export async function importLicenses(tx: ClubTransaction, path: string): Promise<ImportCounts> {
  const entries = await readZipEntries(path);
  const found = FILES.map((name) => entries.find((e) => e.name.toUpperCase() === name.toUpperCase()));
  const missing = FILES.filter((_, i) => !found[i]);
  if (missing.length) throw new ZipError(`The FCC file lacks ${missing.join(", ")}`);

  await tx.execute(sql`create temporary table fcc_stage_hd (id bigint, call_sign text, status text, granted_on date, expires_on date, cancelled_on date) on commit drop`);
  await tx.execute(sql`create temporary table fcc_stage_en (id bigint, entity_type text, name text) on commit drop`);
  await tx.execute(sql`create temporary table fcc_stage_am (id bigint, operator_class text) on commit drop`);
  // One import at a time; the table's write policy lets only the import write it (src/db/schema/fcc.ts).
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${FCC_IMPORT_LOCK}))`);
  await tx.execute(sql`select set_config('app.fcc_import', 'on', true)`);
  const counts: ImportCounts = { lines: { HD: 0, EN: 0, AM: 0 }, skipped: 0, licenses: 0 };
  for (const [i, staging] of STAGING.entries()) await stage(tx, path, found[i]!, staging, counts);
  if (counts.lines.HD === 0) throw new Error("The FCC file holds no licenses");
  await tx.execute(sql`create index on fcc_stage_en (id)`);
  await tx.execute(sql`create index on fcc_stage_am (id)`);

  const { rows } = await tx.execute<{ n: number }>(sql`select count(*)::int as n from fcc_license`);
  const before = rows[0]?.n ?? 0;
  await tx.execute(sql`delete from fcc_license`);
  const inserted = await tx.execute(sql`
    insert into fcc_license (call_sign, name, license_class, status, granted_on, expires_on, cancelled_on)
    select distinct on (hd.call_sign) hd.call_sign, coalesce(en.name, ''), am.operator_class, hd.status, hd.granted_on, hd.expires_on, hd.cancelled_on
    from fcc_stage_hd hd
    left join lateral (select name from fcc_stage_en e where e.id = hd.id order by (e.entity_type = 'L') desc limit 1) en on true
    left join lateral (select operator_class from fcc_stage_am a where a.id = hd.id limit 1) am on true
    order by hd.call_sign, (hd.status = 'A') desc, hd.granted_on desc nulls last, hd.id desc`);
  counts.licenses = inserted.rowCount ?? 0;
  if (counts.licenses * 2 < before) {
    throw new Error(`The FCC file holds ${counts.licenses} licenses, fewer than half of the ${before} already loaded; the old data is kept`);
  }
  return counts;
}
