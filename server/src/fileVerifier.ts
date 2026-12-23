import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { ApiError } from "./errors.js";

export const MAX_DECK_BYTES = 20 * 1024 * 1024; // 20,971,520 bytes
const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_TOTAL_UNCOMPRESSED = 100 * 1024 * 1024;
const MAX_XML_INSPECT_BYTES = 512 * 1024;

export interface VerifiedDeckContent {
  format: "pdf" | "pptx";
  canonicalMimeType: string;
  sizeBytes: number;
  sha256: string;
}

interface ZipCentralEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function readZipEntryBytes(buffer: Buffer, entry: ZipCentralEntry): Buffer {
  const offset = entry.localHeaderOffset;
  if (offset + 30 > buffer.length || buffer.readUInt32LE(offset) !== 0x04034b50) {
    throw new ApiError(400, "VALIDATION_ERROR", "Corrupt presentation archive (bad local header).");
  }
  const nameLen = buffer.readUInt16LE(offset + 26);
  const extraLen = buffer.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buffer.length) {
    throw new ApiError(400, "VALIDATION_ERROR", "Corrupt presentation archive (truncated entry).");
  }

  const slice = buffer.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) {
    if (slice.length > MAX_XML_INSPECT_BYTES) {
      throw new ApiError(400, "VALIDATION_ERROR", "Presentation metadata exceeds safe size limit.");
    }
    return slice;
  }
  if (entry.compressionMethod === 8) {
    try {
      return inflateRawSync(slice, { maxOutputLength: MAX_XML_INSPECT_BYTES });
    } catch {
      throw new ApiError(400, "VALIDATION_ERROR", "Corrupt or oversized compressed presentation entry.");
    }
  }
  throw new ApiError(400, "VALIDATION_ERROR", "Unsupported compression method in presentation archive.");
}

function verifyPdfBuffer(buffer: Buffer, declaredMime: string): void {
  if (declaredMime.includes("presentationml") || declaredMime.includes("zip")) {
    throw new ApiError(400, "VALIDATION_ERROR", "File content does not match declared PPTX type.");
  }

  const head = buffer.subarray(0, Math.min(1024, buffer.length)).toString("latin1");
  if (!/%PDF-[12]\.\d/.test(head)) {
    throw new ApiError(400, "VALIDATION_ERROR", "File is not a valid PDF document.");
  }

  const tailStart = Math.max(0, buffer.length - 2048);
  const tail = buffer.subarray(tailStart).toString("latin1");
  if (!tail.includes("%%EOF")) {
    throw new ApiError(400, "VALIDATION_ERROR", "PDF document appears incomplete or corrupted.");
  }

  const inspectWindow = buffer.subarray(0, Math.min(buffer.length, 512 * 1024)).toString("latin1");
  if (!/\b\d+\s+\d+\s+obj\b/.test(inspectWindow) || !inspectWindow.includes("endobj")) {
    throw new ApiError(400, "VALIDATION_ERROR", "PDF structure could not be verified.");
  }
}

function verifyPptxBuffer(buffer: Buffer, declaredMime: string): void {
  if (declaredMime === "application/pdf") {
    throw new ApiError(400, "VALIDATION_ERROR", "File content does not match declared PDF type.");
  }

  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw new ApiError(400, "VALIDATION_ERROR", "File is not a valid PPTX archive.");
  }

  // Locate End of Central Directory (PK\x05\x06) within the tail 65,557 bytes
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new ApiError(400, "VALIDATION_ERROR", "Corrupt PPTX archive (missing central directory).");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (
    totalEntries === 0 ||
    totalEntries > MAX_ZIP_ENTRIES ||
    cdOffset + cdSize > eocdOffset
  ) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid or oversized PPTX archive directory.");
  }

  const entries = new Map<string, ZipCentralEntry>();
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > cdOffset + cdSize || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new ApiError(400, "VALIDATION_ERROR", "Corrupt PPTX central directory entry.");
    }

    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > cdOffset + cdSize) {
      throw new ApiError(400, "VALIDATION_ERROR", "Corrupt PPTX entry filename.");
    }
    const name = buffer.subarray(cursor + 46, nameEnd).toString("utf8");

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED) {
      throw new ApiError(400, "VALIDATION_ERROR", "PPTX uncompressed size exceeds safety limits.");
    }

    entries.set(name, {
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor = nameEnd + extraLen + commentLen;
  }

  const contentTypesEntry = entries.get("[Content_Types].xml");
  const relsEntry = entries.get("_rels/.rels");
  const presentationEntry = entries.get("ppt/presentation.xml");
  const hasSlideOrPresRels =
    entries.has("ppt/_rels/presentation.xml.rels") ||
    Array.from(entries.keys()).some((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k));

  if (!contentTypesEntry || !relsEntry || !presentationEntry || !hasSlideOrPresRels) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Archive does not contain required PowerPoint presentation structure.",
    );
  }

  const contentTypesXml = readZipEntryBytes(buffer, contentTypesEntry).toString("utf8");
  if (!contentTypesXml.includes("presentationml")) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "File is an Office archive, not a valid PPTX presentation.",
    );
  }

  const presentationXml = readZipEntryBytes(buffer, presentationEntry).toString("utf8");
  if (!/<(?:[a-z0-9]+:)?presentation\b/i.test(presentationXml)) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid ppt/presentation.xml content.");
  }
}

export function verifyDeckBuffer(
  buffer: Buffer,
  fileName: string,
  declaredMimeType = "",
): VerifiedDeckContent {
  if (!buffer || buffer.byteLength <= 0 || buffer.byteLength > MAX_DECK_BYTES) {
    throw new ApiError(400, "VALIDATION_ERROR", "Choose a non-empty PDF or PPTX up to 20 MB.");
  }

  const lowerName = fileName.toLowerCase();
  const normalizedMime = declaredMimeType.toLowerCase().trim();
  const sha256 = createHash("sha256").update(buffer).digest("hex");

  if (lowerName.endsWith(".pdf")) {
    verifyPdfBuffer(buffer, normalizedMime);
    return {
      format: "pdf",
      canonicalMimeType: "application/pdf",
      sizeBytes: buffer.byteLength,
      sha256,
    };
  }

  if (lowerName.endsWith(".pptx")) {
    verifyPptxBuffer(buffer, normalizedMime);
    return {
      format: "pptx",
      canonicalMimeType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      sizeBytes: buffer.byteLength,
      sha256,
    };
  }

  throw new ApiError(400, "VALIDATION_ERROR", "Choose a non-empty PDF or PPTX up to 20 MB.");
}
