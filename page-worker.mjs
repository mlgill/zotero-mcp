// Only the hashed buffer on stdin, no file names or network resources.
import { readFileSync } from "node:fs";
import { PDFDocument, PDFName, PDFArray } from "pdf-lib";
try {
  const doc = await PDFDocument.load(readFileSync(0), { updateMetadata: false });
  const embedded = [],
    otherTypes = new Set();
  let embeddedStatus = "available";
  for (const [index, p] of doc.getPages().entries()) {
    const a = p.node.Annots();
    if (!a) continue;
    for (let i = 0; i < a.size(); i++)
      try {
        const entry = a.lookup(i);
        const field = (k) => entry.lookup(PDFName.of(k));
        const type = field("Subtype").toString();
        if (type !== "/Highlight") {
          if (type !== "/Link") otherTypes.add(type);
          continue;
        }
        const points = field("QuadPoints");
        if (!(points instanceof PDFArray) || !points.size() || points.size() % 8) throw Error();
        const quads = Array.from({ length: points.size() }, (_, j) => points.lookup(j).asNumber());
        if (!quads.every(Number.isFinite)) throw Error();
        embedded.push({ page: index + 1, quads, comment: field("Contents")?.decodeText() ?? "" });
      } catch {
        embeddedStatus = "partial";
      }
  }
  process.stdout.write(
    JSON.stringify({ pageCount: doc.getPageCount(), embedded, otherTypes: [...otherTypes], embeddedStatus }),
  );
} catch {
  process.exitCode = 1;
}
