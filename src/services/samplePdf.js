/** Builds a small, valid text-only PDF in the browser. ASCII text only. */

const escapePdf = (text) =>
  String(text)
    .replace(/[^\x20-\x7e]/g, "-")
    .replace(/[\\()]/g, "\\$&");

function wrap(text, width) {
  const lines = [""];
  for (const word of String(text).split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last && last.length + word.length + 1 > width) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}

/**
 * @param {Array<{ title: string, body: string }>} slides
 * @returns {string}
 */
export function buildSamplePdf(slides) {
  const pageId = (i) => 4 + i * 2;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${slides.length} /Kids [${slides.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];
  slides.forEach(({ title, body }, i) => {
    const lines = wrap(body, 52).map((line) => `(${escapePdf(line)}) Tj T*`);
    const stream = [
      "0.03 0.03 0.03 rg 0 0 960 540 re f",
      "1 0.38 0.05 rg 60 452 90 8 re f",
      `BT 1 1 1 rg /F1 40 Tf 60 385 Td (${escapePdf(title)}) Tj ET`,
      `BT 0.98 0.96 0.93 rg /F1 24 Tf 34 TL 60 320 Td ${lines.join(" ")} ET`,
      `BT 1 0.38 0.05 rg /F1 14 Tf 60 45 Td (SAMPLE DATA - Fictional team - ${i + 1} / ${slides.length}) Tj ET`,
    ].join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId(i) + 1} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  });

  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) pdf += `${String(at).padStart(10, "0")} 00000 n \n`;
  return `${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
