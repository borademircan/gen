// A PDF made of whole-page JPEG images, one image a page, in order: a design's pages as one
// document (LinkedIn's document posts, the swipeable "carousels" there). Written by hand, since
// a PDF that only shows JPEGs needs no library: the JPEG bytes go in as they are (DCTDecode).

export type PdfImage = { jpeg: Buffer; width: number; height: number };

/** Pixels to PDF points at 96 pixels an inch, so a 1080-wide page is 810 points (11.25 inches) wide. */
const PT = 0.75;

export function imagesToPdf(pages: PdfImage[]): Buffer {
  if (!pages.length) throw new Error("A PDF needs at least one page");
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const write = (b: Buffer | string) => {
    const buf = typeof b === "string" ? Buffer.from(b, "latin1") : b;
    parts.push(buf);
    length += buf.length;
  };
  // Objects: 1 catalog, 2 page tree, then three a page: the page, its drawing, its image.
  const pageObj = (i: number) => 3 + i * 3;
  const object = (n: number, body: () => void) => {
    offsets[n] = length;
    write(`${n} 0 obj\n`);
    body();
    write("\nendobj\n");
  };

  write("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
  object(1, () => write("<< /Type /Catalog /Pages 2 0 R >>"));
  object(2, () => write(`<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`));
  pages.forEach((p, i) => {
    if (!(p.width > 0 && p.height > 0)) throw new Error(`Page ${i + 1} has no size`);
    const w = +(p.width * PT).toFixed(2);
    const h = +(p.height * PT).toFixed(2);
    const [page, draw, image] = [pageObj(i), pageObj(i) + 1, pageObj(i) + 2];
    object(page, () => write(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im${i} ${image} 0 R >> >> /Contents ${draw} 0 R >>`));
    const ops = `q ${w} 0 0 ${h} 0 0 cm /Im${i} Do Q`;
    object(draw, () => write(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`));
    object(image, () => {
      write(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      write(p.jpeg);
      write("\nendstream");
    });
  });
  const count = 3 + pages.length * 3;
  const xref = length;
  write(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) write(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  write(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}
