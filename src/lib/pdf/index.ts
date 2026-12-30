// Tagged PDFs (ADR 0017): one place sets the language, title, fonts and structure, so every
// generated PDF can be read by a screen reader. Server code only.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";

// The design system's Atkinson Hyperlegible Next, as TrueType: fontkit can't subset the WOFF2 files.
const FONTS = fileURLToPath(new URL("../../../docs/design/system/fonts/", import.meta.url));
export const BODY = "Atkinson Hyperlegible Next";
export const BOLD = "Atkinson Hyperlegible Next Bold";

export type TaggedPdf = PDFKit.PDFDocument;

/** A new tagged US Letter PDF with its title shown in the reader's title bar, in Atkinson Hyperlegible Next. */
export function taggedPdf({ title, lang = "en-US", layout = "portrait" }: { title: string; lang?: string; layout?: "portrait" | "landscape" }): TaggedPdf {
  const doc = new PDFDocument({ tagged: true, lang, displayTitle: true, pdfVersion: "1.7", size: "LETTER", layout, margin: 54, info: { Title: title } });
  doc.registerFont(BODY, join(FONTS, "atkinson-hyperlegible-next-400.ttf"));
  doc.registerFont(BOLD, join(FONTS, "atkinson-hyperlegible-next-700.ttf"));
  doc.font(BODY).fontSize(11);
  return doc;
}

/** A level 1 heading. */
export function heading(doc: TaggedPdf, text: string): void {
  doc.font(BOLD).fontSize(20);
  doc.addStructure(doc.struct("H1", {}, () => doc.text(text)));
  doc.font(BODY).fontSize(11).moveDown(0.5);
}

/** A paragraph. */
export function paragraph(doc: TaggedPdf, text: string): void {
  doc.addStructure(doc.struct("P", {}, () => doc.text(text)));
  doc.moveDown(0.5);
}

/** A table tagged with header cells for its columns; the header row repeats, as an artifact, on each new page. */
export function table(doc: TaggedPdf, header: string[], rows: string[][]): void {
  doc.table({
    structParent: doc,
    headerRows: 1,
    defaultStyle: { padding: 4, border: 0.5, borderColor: "#6b6b6b" },
    data: [header.map((text) => ({ text, type: "TH", scope: "column", font: { src: BOLD } })), ...rows],
    // structParent and headerRows are in PDFKit 0.21 but not yet in its type definitions.
  } as PDFKit.Mixins.TableOptionsWithData);
}

/** Decorative drawing, marked as an artifact so screen readers skip it. */
export function artifact(doc: TaggedPdf, draw: () => void): void {
  doc.markContent("Artifact", { type: "Layout" });
  draw();
  doc.endMarkedContent();
}

/** Finishes the PDF and returns its bytes. */
export function finish(doc: TaggedPdf): Promise<Buffer> {
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.end();
  return done;
}
