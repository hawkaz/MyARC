# 0030. PDF tests read the PDF back with pdf.js; PDFKit gets TrueType fonts and one patch

Status: Accepted (December 29, 2026)

## Decision

- Tests read generated PDFs back with **pdfjs-dist 6.5.438** (Apache-2.0), a development dependency only, as is **@types/pdfkit 0.17.7** (MIT), PDFKit's type definitions: its text, structure tree, document language, title and marked flag. This is how tests check what [0017](0017-pdf.md) asks for, and that a roster PDF holds only what its viewer may see ([roster-export.md](../specs/roster-export.md)).
- PDFKit embeds Atkinson Hyperlegible Next 400 and 700 as TrueType files in `docs/design/system/fonts`, converted without change from the design system's WOFF2 files with fontTools. The image copies that folder and its licenses.
- `patches/pdfkit@0.21.0.patch` fixes one bug in PDFKit's tables: a cell's text was drawn at the width of its last line, so a cell whose first line was longer, such as an address, wrapped again and lost its last line. The patch changes the same line in each of PDFKit's four builds. A unit test in `src/lib/pdf` fails without it.

## Reasons

- PDFKit writes text as glyph codes in compressed streams, so a test can't search the bytes for a value; it needs a parser that applies the fonts' Unicode maps, as a screen reader does.
- pdf.js is Mozilla's PDF reader, maintained by Mozilla (6.5.438 published November 1, 2026), and it reads the structure tree. Its one dependency, `@napi-rs/canvas`, is optional and only draws pages, which the tests don't do.
- fontkit 3.1, which PDFKit uses, fails with a range error when it subsets these WOFF2 files; it subsets the same fonts as TrueType.

## Alternatives

- **pdf-parse** (MIT): text only, no structure tree, and it wraps an old copy of pdf.js.
- **Uncompressed PDFs in tests**: still glyph codes, not text.
- **Drawing tables without PDFKit's `table`**: more of our own layout code, and the cell tags (header scope, `Headers`) would also be ours to write.

## Consequences

- When PDFKit is upgraded, check whether the table bug is fixed upstream and drop or redo the patch; the unit test shows which.
- The fonts have the WOFF2 files' characters (Latin letters and common punctuation): a character outside them shows as an empty box in a PDF.

## Sources

- [npm: pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist), 6.5.438, license Apache-2.0, checked December 29, 2026 with `npm view`
- [npm: @types/pdfkit](https://www.npmjs.com/package/@types/pdfkit), 0.17.7, license MIT, checked December 29, 2026 with `npm view`
- [npm: pdfkit](https://www.npmjs.com/package/pdfkit), 0.21.0, license MIT, checked December 29, 2026 with `npm view`
