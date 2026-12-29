// A resumable download to disk (docs/specs/fcc-license-data.md). The body is streamed to a
// .part file; if the download breaks, the next call asks for the rest with Range and If-Range.
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

interface PartInfo {
  url: string;
  validator: string;
}

async function sizeOf(path: string): Promise<number> {
  return stat(path).then((s) => s.size, () => 0);
}

async function readPartInfo(path: string): Promise<PartInfo | null> {
  return readFile(path, "utf8").then((text) => JSON.parse(text) as PartInfo, () => null);
}

/** Downloads url to dest. A break leaves dest.part, which the next call for the same url resumes. */
export async function downloadFile(url: string, dest: string): Promise<void> {
  const part = `${dest}.part`;
  const infoPath = `${part}.json`;
  await mkdir(dirname(dest), { recursive: true });
  const have = await sizeOf(part);
  const info = await readPartInfo(infoPath);
  const resume = have > 0 && info?.url === url && info.validator ? info : null;
  const headers: Record<string, string> = resume ? { range: `bytes=${have}-`, "if-range": resume.validator } : {};
  const response = await fetch(url, { headers, redirect: "follow" });
  // 416: the partial file already holds every byte (the last try stopped before the rename).
  if (response.status === 416 && resume && response.headers.get("content-range") === `bytes */${have}`) {
    await response.body?.cancel();
    await rename(part, dest);
    await rm(infoPath, { force: true });
    return;
  }
  if (response.status !== 200 && response.status !== 206) throw new Error(`The download answered HTTP ${response.status}`);
  if (!response.body) throw new Error("The download has no body");
  const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
  if (response.status === 206 && (!resume || Number(range?.[1]) !== have)) {
    await response.body.cancel();
    await rm(part, { force: true });
    throw new Error("The download answered with a different range than asked; it starts over on the next try");
  }
  const appending = response.status === 206;
  const start = appending ? have : 0;
  const total = appending ? Number(range![2]) : Number(response.headers.get("content-length") ?? NaN);
  // Only a strong ETag or a Last-Modified date can safely resume; a weak ETag starts over next time.
  const etag = response.headers.get("etag");
  const validator = etag && !etag.startsWith("W/") ? etag : (response.headers.get("last-modified") ?? "");
  await writeFile(infoPath, JSON.stringify({ url, validator } satisfies PartInfo));
  // Each chunk is written before the next is read, so a break keeps every byte read so far for the next try.
  const out = await open(part, appending ? "a" : "w");
  try {
    for await (const chunk of response.body) await out.write(chunk);
  } finally {
    await out.close();
  }
  const size = await sizeOf(part);
  if (Number.isFinite(total) && size !== total) throw new Error(`The download stopped at ${size} of ${total} bytes`);
  if (start > 0) console.log(`Download resumed at ${start} bytes.`);
  await rename(part, dest);
  await rm(infoPath, { force: true });
}
