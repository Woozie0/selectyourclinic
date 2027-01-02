import sharp from "sharp";
import { UnprocessableEntityError } from "../../security/errors.js";

// Keep libvips memory bounded on constrained containers across multi-photo uploads
sharp.cache(false);
sharp.concurrency(1);

export type AllowedMedicalMime =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "application/pdf";

export const MAX_MEDICAL_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MiB

const FORBIDDEN_PDF_DIRECTIVES = [
  /\/JavaScript\b/i,
  /\/JS\b/,
  /\/OpenAction\b/i,
  /\/Launch\b/i,
  /\/EmbeddedFile\b/i,
];

/**
 * Detects file format strictly from binary magic bytes (never trusts Content-Type or filename).
 */
export function detectMedicalMagicMime(buffer: Buffer): AllowedMedicalMime | null {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  if (
    buffer.length >= 5 &&
    buffer.subarray(0, 5).toString("ascii") === "%PDF-"
  ) {
    return "application/pdf";
  }

  return null;
}

export function extensionForMime(mime: AllowedMedicalMime): string {
  switch (mime) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "application/pdf":
      return "pdf";
  }
}

/**
 * Full pixel re-encoding via sharp (libvips prebuilt ARM64 N-API, zero C++ build).
 * Calling sharp without `.keepMetadata()` strips 100% of EXIF, GPS, XMP, ICC,
 * and destroys any appended polyglot payload.
 */
export async function sanitizeMedicalFileBuffer(
  rawBuffer: Buffer,
): Promise<{ cleanBuffer: Buffer; mimeType: AllowedMedicalMime; ext: string }> {
  if (rawBuffer.length === 0) {
    throw new UnprocessableEntityError("Empty upload rejected", "EMPTY_FILE");
  }
  if (rawBuffer.length > MAX_MEDICAL_UPLOAD_BYTES) {
    throw new UnprocessableEntityError(
      "File exceeds 10 MiB upload limit",
      "FILE_TOO_LARGE",
    );
  }

  const detectedMime = detectMedicalMagicMime(rawBuffer);
  if (!detectedMime) {
    throw new UnprocessableEntityError(
      "Unsupported file signature (allowed: JPEG, PNG, WebP, PDF)",
      "INVALID_MAGIC_BYTES",
    );
  }

  if (detectedMime === "application/pdf") {
    const asciiScan = rawBuffer.toString("latin1");
    for (const pattern of FORBIDDEN_PDF_DIRECTIVES) {
      if (pattern.test(asciiScan)) {
        throw new UnprocessableEntityError(
          "PDF contains forbidden active directives",
          "UNSAFE_PDF_DIRECTIVE",
        );
      }
    }
    return {
      cleanBuffer: rawBuffer,
      mimeType: "application/pdf",
      ext: "pdf",
    };
  }

  try {
    const pipeline = sharp(rawBuffer, { failOn: "error" }).rotate();
    let cleanBuffer: Buffer;
    if (detectedMime === "image/jpeg") {
      cleanBuffer = await pipeline.jpeg({ quality: 90 }).toBuffer();
    } else if (detectedMime === "image/png") {
      cleanBuffer = await pipeline.png({ compressionLevel: 9 }).toBuffer();
    } else {
      cleanBuffer = await pipeline.webp({ quality: 90 }).toBuffer();
    }

    return {
      cleanBuffer,
      mimeType: detectedMime,
      ext: extensionForMime(detectedMime),
    };
  } catch {
    throw new UnprocessableEntityError(
      "Image decoding failed or payload is corrupted",
      "CORRUPTED_IMAGE",
    );
  }
}
