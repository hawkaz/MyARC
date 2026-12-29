// The tagged PDF helper (ADR 0017), read back with pdf.js.
import { describe, expect, it } from "vitest";
import { finish, heading, table, taggedPdf } from "./index.ts";

type StructNode = { role?: string; type?: string; children?: StructNode[] };
// pdf.js gives every page the whole tree, so count only the cells with content drawn on the page.
const count = (nodes: StructNode[], role: string): number =>
  nodes.reduce((sum, node) => sum + (node.role === role && node.children?.some((child) => child.type === "content") ? 1 : 0) + count(node.children ?? [], role), 0);

/** Each page's text items and the roles in its structure tree. */
async function readPages(bytes: Buffer): Promise<{ text: string[]; tree: StructNode[] }[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
  const pdf = await task.promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const text = (await page.getTextContent()).items.map((item) => ("str" in item ? item.str : "")).filter((item) => item.trim());
    pages.push({ text, tree: ((await page.getStructTree()) as StructNode | null)?.children ?? [] });
  }
  await task.destroy();
  return pages;
}

describe("taggedPdf", () => {
  it("keeps every line of a table cell whose first line is its longest (the PDFKit patch)", async () => {
    const doc = taggedPdf({ title: "Sample", layout: "landscape" });
    heading(doc, "Sample");
    table(doc, ["Name", "Address"], [["Pat Sample", "1 Sample Street\nPhoenix AZ"]]);
    const [page] = await readPages(await finish(doc));
    expect(page!.text).toEqual(["Sample", "Name", "Address", "Pat Sample", "1 Sample Street", "Phoenix AZ"]);
  });

  it("repeats a long table's header row on each page as an artifact, and tags every row once", async () => {
    const doc = taggedPdf({ title: "Sample" });
    const rows = Array.from({ length: 80 }, (_, n) => [`Sample ${n + 1}`, `N${n}CALL`]);
    table(doc, ["Name", "Call sign"], rows);
    const pages = await readPages(await finish(doc));
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect(page.text.slice(0, 2)).toEqual(["Name", "Call sign"]);
    expect(pages.reduce((sum, page) => sum + count(page.tree, "TH"), 0)).toBe(2);
    expect(pages.reduce((sum, page) => sum + count(page.tree, "TD"), 0)).toBe(160);
    expect(pages.at(-1)!.text.at(-1)).toBe("N79CALL");
  });
});
