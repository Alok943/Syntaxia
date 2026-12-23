import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_DECK_BYTES, verifyDeckBuffer } from "../src/fileVerifier.js";
import { buildMinimalPdf, buildMinimalPptx, buildZip } from "./fixtures.js";

describe("Server deck file content verification", () => {
  it("accepts a valid PDF and a valid PPTX", () => {
    const pdf = buildMinimalPdf();
    const resPdf = verifyDeckBuffer(pdf, "deck.pdf", "application/pdf");
    assert.equal(resPdf.format, "pdf");
    assert.equal(resPdf.canonicalMimeType, "application/pdf");
    assert.equal(resPdf.sizeBytes, pdf.byteLength);
    assert.equal(resPdf.sha256.length, 64);

    const pptx = buildMinimalPptx();
    const resPptx = verifyDeckBuffer(
      pptx,
      "deck.pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    );
    assert.equal(resPptx.format, "pptx");
    assert.equal(resPptx.sizeBytes, pptx.byteLength);
  });

  it("enforces exact 20 MiB boundary and rejects empty or oversized files", () => {
    assert.throws(() => verifyDeckBuffer(Buffer.alloc(0), "empty.pdf"), /non-empty PDF or PPTX/);

    // Exact 20 MiB PDF constructed cleanly with valid header, obj, and %%EOF tail
    const head = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", "latin1");
    const tail = Buffer.from("\n%%EOF\n", "latin1");
    const pad = Buffer.alloc(MAX_DECK_BYTES - head.length - tail.length, 0x20);
    const exact = Buffer.concat([head, pad, tail]);
    assert.equal(exact.byteLength, MAX_DECK_BYTES);
    const verifiedExact = verifyDeckBuffer(exact, "exact.pdf", "application/pdf");
    assert.equal(verifiedExact.sizeBytes, MAX_DECK_BYTES);

    const oversized = Buffer.concat([exact, Buffer.from("x")]);
    assert.throws(() => verifyDeckBuffer(oversized, "too-big.pdf"), /non-empty PDF or PPTX/);
  });

  it("rejects spoofed, truncated, and non-PPTX ZIP archives", () => {
    // Plain text spoofed as PDF
    assert.throws(
      () => verifyDeckBuffer(Buffer.from("plain text pretending to be pdf"), "spoof.pdf"),
      /not a valid PDF/,
    );

    // Truncated PDF missing %%EOF
    assert.throws(
      () => verifyDeckBuffer(Buffer.from("%PDF-1.4\n1 0 obj\nendobj\n"), "truncated.pdf"),
      /incomplete or corrupted/,
    );

    // Plain ZIP renamed to .pptx without presentation structure
    const plainZip = buildZip([{ name: "readme.txt", content: Buffer.from("hello") }]);
    assert.throws(() => verifyDeckBuffer(plainZip, "fake.pptx"), /PowerPoint presentation structure/);

    // DOCX disguised as .pptx
    const docxAsPptx = buildZip([
      {
        name: "[Content_Types].xml",
        content: Buffer.from(
          '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        ),
      },
      { name: "_rels/.rels", content: Buffer.from("<Relationships/>") },
      { name: "ppt/presentation.xml", content: Buffer.from("<p:presentation/>") },
      { name: "ppt/slides/slide1.xml", content: Buffer.from("<p:sld/>") },
    ]);
    assert.throws(() => verifyDeckBuffer(docxAsPptx, "word.pptx"), /not a valid PPTX/);

    // MIME mismatch (PPTX bytes sent with application/pdf)
    assert.throws(
      () => verifyDeckBuffer(buildMinimalPptx(), "deck.pptx", "application/pdf"),
      /does not match declared PDF/,
    );
  });
});
