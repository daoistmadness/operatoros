import { createHash } from "node:crypto";
import { decode as decodeJpeg, encode as encodeJpeg } from "jpeg-js";
import { PDFDocument } from "pdf-lib";
import { DEFAULT_REPORT_BRANDING_LOGO_MAX_FILE_SIZE_BYTES } from "../config";

export const SCHOOL_LOGO_MAX_BYTES = DEFAULT_REPORT_BRANDING_LOGO_MAX_FILE_SIZE_BYTES;
export const SCHOOL_LOGO_MAX_DIMENSION = 4096;
export const SCHOOL_LOGO_MAX_PIXELS = 8_000_000;

export type SchoolLogoMimeType = "image/png" | "image/jpeg";
export type ManagedSchoolLogo = {
  mimeType: SchoolLogoMimeType;
  sha256: string;
  sizeBytes: number;
};

const REFERENCE_PREFIX = "operatoros-logo-v1:";
const REFERENCE = /^operatoros-logo-v1:(image\/png|image\/jpeg):([a-f0-9]{64}):([1-9][0-9]*)$/;
const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function jpegExifOrientation(bytes: Uint8Array): number {
  try {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset + 4 <= bytes.byteLength - 2) {
      if (bytes[offset] !== 0xff) return 1;
      while (bytes[offset] === 0xff) offset += 1;
      const marker = bytes[offset++];
      if (marker === undefined || marker === 0xda || marker === 0xd9) return 1;
      if (marker >= 0xd0 && marker <= 0xd7 || marker === 0x01) continue;
      const segmentLength = view.getUint16(offset);
      if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) return 1;
      const payload = offset + 2;
      const segmentEnd = offset + segmentLength;
      if (marker === 0xe1 && payload + 14 <= segmentEnd &&
        String.fromCharCode(...bytes.subarray(payload, payload + 6)) === "Exif\0\0") {
        const tiff = payload + 6;
        const byteOrder = String.fromCharCode(bytes[tiff]!, bytes[tiff + 1]!);
        if (byteOrder !== "II" && byteOrder !== "MM") return 1;
        const littleEndian = byteOrder === "II";
        if (view.getUint16(tiff + 2, littleEndian) !== 42) return 1;
        const ifd = tiff + view.getUint32(tiff + 4, littleEndian);
        if (ifd + 2 > segmentEnd) return 1;
        const entries = view.getUint16(ifd, littleEndian);
        for (let index = 0; index < entries; index++) {
          const entry = ifd + 2 + index * 12;
          if (entry + 12 > segmentEnd) return 1;
          if (view.getUint16(entry, littleEndian) !== 0x0112) continue;
          if (view.getUint16(entry + 2, littleEndian) !== 3 || view.getUint32(entry + 4, littleEndian) < 1) return 1;
          const orientation = view.getUint16(entry + 8, littleEndian);
          return orientation >= 1 && orientation <= 8 ? orientation : 1;
        }
      }
      offset += segmentLength;
    }
  } catch {
    return 1;
  }
  return 1;
}

export function normalizeJpegOrientation(bytes: Uint8Array): Uint8Array {
  const orientation = jpegExifOrientation(bytes);
  if (orientation === 1) return bytes;

  const decoded = decodeJpeg(bytes, {
    useTArray: true,
    tolerantDecoding: false,
    maxResolutionInMP: SCHOOL_LOGO_MAX_PIXELS / 1_000_000,
    maxMemoryUsageInMB: 64,
  });
  const { width, height, data } = decoded;
  const swapsDimensions = orientation >= 5;
  const outputWidth = swapsDimensions ? height : width;
  const outputHeight = swapsDimensions ? width : height;
  const output = new Uint8Array(outputWidth * outputHeight * 4);

  for (let y = 0; y < outputHeight; y++) {
    for (let x = 0; x < outputWidth; x++) {
      let sourceX: number;
      let sourceY: number;
      switch (orientation) {
        case 2: sourceX = width - 1 - x; sourceY = y; break;
        case 3: sourceX = width - 1 - x; sourceY = height - 1 - y; break;
        case 4: sourceX = x; sourceY = height - 1 - y; break;
        case 5: sourceX = y; sourceY = x; break;
        case 6: sourceX = y; sourceY = height - 1 - x; break;
        case 7: sourceX = width - 1 - y; sourceY = height - 1 - x; break;
        case 8: sourceX = width - 1 - y; sourceY = x; break;
        default: sourceX = x; sourceY = y;
      }
      const sourceOffset = (sourceY * width + sourceX) * 4;
      const targetOffset = (y * outputWidth + x) * 4;
      output.set(data.subarray(sourceOffset, sourceOffset + 4), targetOffset);
    }
  }

  return new Uint8Array(encodeJpeg({ data: output, width: outputWidth, height: outputHeight }, 100).data);
}

export class SchoolLogoValidationError extends Error {
  constructor() {
    super("SCHOOL_LOGO_IMAGE_INVALID");
    this.name = "SchoolLogoValidationError";
  }
}

export function parseManagedSchoolLogo(value: unknown): ManagedSchoolLogo | null {
  if (typeof value !== "string" || !value.startsWith(REFERENCE_PREFIX)) return null;
  const match = REFERENCE.exec(value);
  if (!match) throw new Error("REPORT_BRANDING_LOGO_REFERENCE_INVALID");
  const sizeBytes = Number(match[3]);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > SCHOOL_LOGO_MAX_BYTES) {
    throw new Error("REPORT_BRANDING_LOGO_REFERENCE_INVALID");
  }
  return { mimeType: match[1] as SchoolLogoMimeType, sha256: match[2]!, sizeBytes };
}

export function managedSchoolLogoReference(logo: ManagedSchoolLogo): string {
  return `${REFERENCE_PREFIX}${logo.mimeType}:${logo.sha256}:${logo.sizeBytes}`;
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.byteLength < 33 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) {
    throw new SchoolLogoValidationError();
  }
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") throw new SchoolLogoValidationError();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function validatePngStructure(bytes: Uint8Array, canvasWidth: number, canvasHeight: number): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = PNG_SIGNATURE.length;
  let chunkCount = 0;
  let foundEnd = false;
  let declaredFrameCount: number | null = null;
  let frameControlCount = 0;
  while (offset + 12 <= bytes.byteLength) {
    const dataLength = view.getUint32(offset);
    if (dataLength > bytes.byteLength - offset - 12) throw new SchoolLogoValidationError();
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if ((chunkCount === 0 && (type !== "IHDR" || dataLength !== 13)) ||
      (chunkCount > 0 && type === "IHDR")) {
      throw new SchoolLogoValidationError();
    }
    chunkCount += 1;
    if (type === "acTL") {
      if (declaredFrameCount !== null || dataLength !== 8) throw new SchoolLogoValidationError();
      declaredFrameCount = view.getUint32(offset + 8);
      if (declaredFrameCount !== 1) throw new SchoolLogoValidationError();
    }
    if (type === "fcTL") {
      frameControlCount += 1;
      if (declaredFrameCount !== 1 || frameControlCount > 1 || dataLength !== 26) {
        throw new SchoolLogoValidationError();
      }
      const frameWidth = view.getUint32(offset + 12);
      const frameHeight = view.getUint32(offset + 16);
      const frameX = view.getUint32(offset + 20);
      const frameY = view.getUint32(offset + 24);
      if (frameWidth < 1 || frameHeight < 1 || frameX > canvasWidth || frameY > canvasHeight ||
        frameWidth > canvasWidth - frameX || frameHeight > canvasHeight - frameY) {
        throw new SchoolLogoValidationError();
      }
    }
    if (type === "fdAT" && (declaredFrameCount !== 1 || frameControlCount !== 1)) {
      throw new SchoolLogoValidationError();
    }
    offset += 12 + dataLength;
    if (type === "IEND") {
      foundEnd = true;
      break;
    }
  }
  if (!foundEnd || (declaredFrameCount !== null && frameControlCount !== declaredFrameCount)) {
    throw new SchoolLogoValidationError();
  }
}

function jpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.byteLength < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8 ||
    bytes[bytes.byteLength - 2] !== 0xff || bytes[bytes.byteLength - 1] !== 0xd9) {
    throw new SchoolLogoValidationError();
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  let dimensions: { width: number; height: number } | null = null;

  while (offset < bytes.byteLength - 2) {
    if (bytes[offset] !== 0xff) throw new SchoolLogoValidationError();
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === undefined || marker === 0x00 || marker === 0xd9 || marker === 0xd8) {
      throw new SchoolLogoValidationError();
    }
    if (marker >= 0xd0 && marker <= 0xd7 || marker === 0x01) continue;
    if (offset + 2 > bytes.byteLength) throw new SchoolLogoValidationError();
    const segmentLength = view.getUint16(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) throw new SchoolLogoValidationError();

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (dimensions || segmentLength < 8) throw new SchoolLogoValidationError();
      const precision = bytes[offset + 2];
      const height = view.getUint16(offset + 3);
      const width = view.getUint16(offset + 5);
      const components = bytes[offset + 7];
      if (precision !== 8 || !components || ![1, 3, 4].includes(components) || segmentLength < 8 + components * 3) {
        throw new SchoolLogoValidationError();
      }
      dimensions = { width, height };
    }

    if (marker === 0xda) {
      if (!dimensions || segmentLength < 6 || offset + segmentLength >= bytes.byteLength - 2) {
        throw new SchoolLogoValidationError();
      }
      return dimensions;
    }
    offset += segmentLength;
  }
  throw new SchoolLogoValidationError();
}

export async function validateSchoolLogo(
  bytes: Uint8Array,
  declaredMimeType?: string,
): Promise<ManagedSchoolLogo & { width: number; height: number }> {
  if (bytes.byteLength < 1 || bytes.byteLength > SCHOOL_LOGO_MAX_BYTES) throw new SchoolLogoValidationError();
  const mimeType: SchoolLogoMimeType = PNG_SIGNATURE.every((value, index) => bytes[index] === value)
    ? "image/png"
    : bytes[0] === 0xff && bytes[1] === 0xd8
      ? "image/jpeg"
      : (() => { throw new SchoolLogoValidationError(); })();
  if (declaredMimeType && declaredMimeType !== mimeType) throw new SchoolLogoValidationError();

  const { width, height } = mimeType === "image/png" ? pngDimensions(bytes) : jpegDimensions(bytes);
  if (mimeType === "image/png") validatePngStructure(bytes, width, height);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
    width > SCHOOL_LOGO_MAX_DIMENSION || height > SCHOOL_LOGO_MAX_DIMENSION ||
    width * height > SCHOOL_LOGO_MAX_PIXELS) {
    throw new SchoolLogoValidationError();
  }

  try {
    if (mimeType === "image/jpeg") {
      const decoded = decodeJpeg(bytes, {
        useTArray: true,
        tolerantDecoding: false,
        maxResolutionInMP: SCHOOL_LOGO_MAX_PIXELS / 1_000_000,
        maxMemoryUsageInMB: 64,
      });
      if (decoded.width !== width || decoded.height !== height || decoded.data.byteLength !== width * height * 4) {
        throw new SchoolLogoValidationError();
      }
    }
    const document = await PDFDocument.create();
    if (mimeType === "image/png") await document.embedPng(bytes);
    else await document.embedJpg(bytes);
  } catch {
    throw new SchoolLogoValidationError();
  }

  return {
    mimeType,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    sizeBytes: bytes.byteLength,
    width,
    height,
  };
}
