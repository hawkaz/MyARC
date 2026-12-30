// Resumable downloads (docs/specs/fcc-license-data.md), against a local server standing in for
// the FCC: it can cut a response short, answers Range requests, and can change the file.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { downloadFile } from "./download.ts";

const root = mkdtempSync(join(tmpdir(), "myarc-fcc-download-"));
let server: Server;
let url: string;
let body = Buffer.alloc(0);
let etag = '"v1"';
// When set, the next response sends only `at` bytes and is cut once the client has written them
// to `part`, so the test doesn't depend on how fast the client reads.
let cut: { at: number; part: string } | null = null;
const ranges: (string | undefined)[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    ranges.push(req.headers.range);
    const match = /^bytes=(\d+)-$/.exec(req.headers.range ?? "");
    const start = match && req.headers["if-range"] === etag ? Number(match[1]) : 0;
    if (start >= body.length && match) {
      res.writeHead(416, { "content-range": `bytes */${body.length}` });
      res.end();
      return;
    }
    const rest = body.subarray(start);
    const headers = start ? { "content-range": `bytes ${start}-${body.length - 1}/${body.length}` } : {};
    res.writeHead(start ? 206 : 200, { etag, "content-length": rest.length, ...headers });
    if (cut) {
      const { at, part } = cut;
      cut = null;
      res.write(rest.subarray(0, at));
      const sizeOf = () => (existsSync(part) ? statSync(part).size : 0);
      // The deadline only stops a client that never writes from hanging the test; it then fails
      // on its assertions instead of on vitest's timeout.
      const deadline = Date.now() + 2000;
      const poll = setInterval(() => {
        if (sizeOf() < at && Date.now() < deadline) return;
        clearInterval(poll);
        res.destroy();
      }, 5);
      res.on("close", () => clearInterval(poll));
      return;
    }
    res.end(rest);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/l_amat.zip`;
});
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  rmSync(root, { recursive: true, force: true });
});

let n = 0;
beforeEach(() => {
  body = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
  etag = '"v1"';
  ranges.length = 0;
});
const dest = () => join(root, String(++n), "l_amat.zip");

describe("downloadFile", () => {
  it("resumes an interrupted download with a Range request", async () => {
    const file = dest();
    cut = { at: 1000, part: `${file}.part` };
    await expect(downloadFile(url, file)).rejects.toThrow();
    expect(existsSync(file)).toBe(false);
    await downloadFile(url, file);
    expect(ranges).toEqual([undefined, "bytes=1000-"]);
    expect(readFileSync(file).equals(body)).toBe(true);
  });

  it("starts over when the file changed since the partial download", async () => {
    const file = dest();
    cut = { at: 1000, part: `${file}.part` };
    await expect(downloadFile(url, file)).rejects.toThrow();
    etag = '"v2"';
    body = Buffer.alloc(3000, 7);
    await downloadFile(url, file);
    expect(ranges).toEqual([undefined, "bytes=1000-"]);
    expect(readFileSync(file).equals(body)).toBe(true);
  });

  it("finishes when the partial file already holds every byte", async () => {
    const file = dest();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.part`, body);
    writeFileSync(`${file}.part.json`, JSON.stringify({ url, validator: etag }));
    await downloadFile(url, file);
    expect(ranges).toEqual([`bytes=${body.length}-`]);
    expect(readFileSync(file).equals(body)).toBe(true);
    expect(existsSync(`${file}.part.json`)).toBe(false);
  });
});
