// Uploaded files (P0-06): kept on the uploads volume, in a folder per club, under the club's
// uploads.path setting. Server code only. Each kind of upload has its own types and size limit.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ClubTransaction } from "../../db/index.ts";
import { LOGO_MAX_BYTES, LOGO_TYPES, UPLOAD_FILE } from "../settings/club-values.ts";
import { readSetting } from "../settings/index.ts";

type ImageType = (typeof LOGO_TYPES)[number];

const EXTENSIONS: Record<ImageType, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

// The first bytes each accepted type starts with, so a type can't be claimed falsely.
const SIGNATURES: Record<ImageType, (bytes: Buffer) => boolean> = {
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
  "image/jpeg": (b) => b.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")),
  "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};

export const UPLOAD_KINDS = {
  logo: { types: LOGO_TYPES, maxBytes: LOGO_MAX_BYTES },
} as const;

export type UploadKind = keyof typeof UPLOAD_KINDS;

/** Why an upload was refused: no bytes, a type that isn't allowed (or bytes that don't match it), or too big. */
export class UploadError extends Error {
  // A plain field, not a constructor parameter property, so the worker can run this file as is.
  readonly code: "empty" | "type" | "tooBig";
  constructor(code: "empty" | "type" | "tooBig") {
    super(`The upload was refused: ${code}.`);
    this.name = "UploadError";
    this.code = code;
  }
}

/** Throws UploadError unless bytes are an allowed, matching type within the kind's size limit. */
export function checkUpload(kind: UploadKind, bytes: Buffer, type: string): asserts type is ImageType {
  const { types, maxBytes } = UPLOAD_KINDS[kind];
  if (bytes.length === 0) throw new UploadError("empty");
  if (!(types as readonly string[]).includes(type) || !SIGNATURES[type as ImageType](bytes)) throw new UploadError("type");
  if (bytes.length > maxBytes) throw new UploadError("tooBig");
}

/** Checks and writes an upload in the club's folder; returns its name for readUpload. */
export async function saveUpload(tx: ClubTransaction, clubId: string, kind: UploadKind, bytes: Buffer, type: string): Promise<string> {
  checkUpload(kind, bytes, type);
  const root = await readSetting(tx, clubId, "uploads.path");
  const name = `${clubId}/${kind}-${randomUUID()}.${EXTENSIONS[type]}`;
  await mkdir(join(root, clubId), { recursive: true });
  await writeFile(join(root, name), bytes, { flag: "wx" });
  return name;
}

/** The bytes of one of the club's uploads, or null when it is missing or the name isn't the club's. */
export async function readUpload(tx: ClubTransaction, clubId: string, name: string): Promise<Buffer | null> {
  if (UPLOAD_FILE.exec(name)?.[1] !== clubId) return null;
  const root = await readSetting(tx, clubId, "uploads.path");
  try {
    return await readFile(join(root, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
