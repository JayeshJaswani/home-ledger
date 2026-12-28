import UTIF from 'utif';

export const MAX_CONVERTED_RECEIPT_BYTES = 8 * 1024 * 1024;
export const MAX_RAW_CONVERTIBLE_BYTES = 25 * 1024 * 1024;
export const MAX_RECEIPT_LONGEST_EDGE_PX = 1600;
export const TARGET_RECEIPT_JPEG_QUALITY = 0.82;
export const CONVERSION_TIMEOUT_MS = 20_000;

export const RECEIPT_FILE_ACCEPT =
  'image/jpeg,image/jpg,image/png,image/webp,image/heic,image/heif,image/tiff,.jpg,.jpeg,.png,.webp,.heic,.heif,.tif,.tiff';

export type DetectedClientFormat = 'jpeg' | 'png' | 'webp' | 'heic' | 'tiff' | 'unknown';

export const ALLOWED_DIRECT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/x-png',
  'image/webp',
]);

export const CONVERTIBLE_MIME_TYPES = new Set([
  'image/heic',
  'image/heic-sequence',
  'image/heif',
  'image/heif-sequence',
  'image/tiff',
  'image/x-tiff',
]);

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heif']);

export class ImageConversionError extends Error {
  code: string;

  constructor(message: string, code = 'FORMAT_CONVERSION_FAILED') {
    super(message);
    this.name = 'ImageConversionError';
    this.code = code;
  }
}

function createAbortError(message = 'Image preparation canceled.'): Error {
  const err = new ImageConversionError(message, 'CONVERSION_ABORTED');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function runWithTimeoutAndAbort<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', handleAbort);
    };

    const handleAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError());
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new ImageConversionError(timeoutMessage, 'CONVERSION_TIMEOUT'));
    }, timeoutMs);

    signal?.addEventListener('abort', handleAbort, { once: true });

    Promise.resolve()
      .then(operation)
      .then(
        (result) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(result);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        }
      );
  });
}

export function detectFormatFromBytes(bytes: Uint8Array): DetectedClientFormat {
  if (bytes.length < 12) return 'unknown';

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  // TIFF: II*\0 or MM\0* or BigTIFF II+\0 / MM\0+
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && (bytes[2] === 0x2a || bytes[2] === 0x2b) && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && (bytes[3] === 0x2a || bytes[3] === 0x2b))
  ) {
    return 'tiff';
  }
  // HEIC / HEIF ISO BMFF ftyp box
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const decoder = new TextDecoder('ascii');
    const majorBrand = decoder.decode(bytes.subarray(8, 12)).toLowerCase();
    if (HEIC_BRANDS.has(majorBrand)) {
      return 'heic';
    }
    const maxScan = Math.min(bytes.length, 64);
    for (let offset = 16; offset + 4 <= maxScan; offset += 4) {
      const compatBrand = decoder.decode(bytes.subarray(offset, offset + 4)).toLowerCase();
      if (HEIC_BRANDS.has(compatBrand)) {
        return 'heic';
      }
    }
  }

  return 'unknown';
}

export function inferFormatFromFileMetadata(file: File): DetectedClientFormat {
  const mime = (file.type || '').toLowerCase().trim();
  const nameLower = file.name.toLowerCase();

  if (mime === 'image/heic' || mime === 'image/heic-sequence' || mime === 'image/heif' || mime === 'image/heif-sequence') {
    return 'heic';
  }
  if (mime === 'image/tiff' || mime === 'image/x-tiff') {
    return 'tiff';
  }
  if (mime === 'image/jpeg' || mime === 'image/jpg' || mime === 'image/pjpeg') {
    return 'jpeg';
  }
  if (mime === 'image/png' || mime === 'image/x-png') {
    return 'png';
  }
  if (mime === 'image/webp') {
    return 'webp';
  }

  if (nameLower.endsWith('.heic') || nameLower.endsWith('.heif')) return 'heic';
  if (nameLower.endsWith('.tif') || nameLower.endsWith('.tiff')) return 'tiff';
  if (nameLower.endsWith('.jpg') || nameLower.endsWith('.jpeg')) return 'jpeg';
  if (nameLower.endsWith('.png')) return 'png';
  if (nameLower.endsWith('.webp')) return 'webp';

  return 'unknown';
}

export async function detectReceiptImageFormat(file: File): Promise<DetectedClientFormat> {
  try {
    const headerBuf = await file.slice(0, 64).arrayBuffer();
    const byBytes = detectFormatFromBytes(new Uint8Array(headerBuf));
    if (byBytes !== 'unknown') return byBytes;
  } catch (err) {
    console.warn('[image-conversion] Could not read file header bytes, using metadata fallback:', err);
  }
  return inferFormatFromFileMetadata(file);
}

export function validateReceiptImageFile(file: File): string | null {
  if (file.size <= 0) {
    return 'That image file looks empty. Please choose another receipt photo.';
  }

  const fmt = inferFormatFromFileMetadata(file);
  const mime = (file.type || '').toLowerCase().trim();

  if (fmt === 'unknown' && mime && mime !== 'application/octet-stream') {
    return 'Please choose a JPEG, PNG, WEBP, HEIC/HEIF, or TIFF photo of your receipt.';
  }

  if (fmt === 'heic' || fmt === 'tiff') {
    if (file.size > MAX_RAW_CONVERTIBLE_BYTES) {
      return 'That HEIC or TIFF photo is over 25 MB. Please choose a smaller photo.';
    }
    return null;
  }

  if (fmt === 'unknown') {
    if (file.size > MAX_RAW_CONVERTIBLE_BYTES) {
      return 'That image file is too large. Please choose a JPEG, PNG, WEBP, HEIC, or TIFF photo.';
    }
    return 'Please choose a JPEG, PNG, WEBP, HEIC/HEIF, or TIFF photo of your receipt.';
  }

  if (file.size > MAX_CONVERTED_RECEIPT_BYTES) {
    return 'That receipt photo is over 8 MB. Please pick a smaller image or retake at standard quality.';
  }

  return null;
}

export async function validateReceiptImageStrict(file: File): Promise<{
  format: DetectedClientFormat;
  needsConversion: boolean;
}> {
  if (!file || file.size <= 0) {
    throw new ImageConversionError(
      'That image file is empty (0 bytes). Please select another photo.',
      'EMPTY_FILE'
    );
  }

  const preCheckErr = validateReceiptImageFile(file);
  const detected = await detectReceiptImageFormat(file);

  if (detected === 'heic' || detected === 'tiff') {
    if (file.size > MAX_RAW_CONVERTIBLE_BYTES) {
      throw new ImageConversionError(
        `That ${detected.toUpperCase()} photo is over 25 MB. Please choose a smaller photo.`,
        'FILE_TOO_LARGE'
      );
    }
    return { format: detected, needsConversion: true };
  }

  if (preCheckErr) {
    throw new ImageConversionError(preCheckErr, 'INVALID_FILE');
  }

  if (detected === 'unknown') {
    throw new ImageConversionError(
      'Unrecognized image format. Please choose a JPEG, PNG, WEBP, HEIC/HEIF, or TIFF receipt photo.',
      'UNSUPPORTED_FORMAT'
    );
  }

  if (file.size > MAX_CONVERTED_RECEIPT_BYTES) {
    throw new ImageConversionError(
      'That receipt photo is over 8 MB. Please choose a smaller photo.',
      'FILE_TOO_LARGE'
    );
  }

  return { format: detected, needsConversion: false };
}

function toJpegFileName(originalName: string): string {
  const cleaned = originalName.trim() || `receipt-${Date.now()}`;
  const withoutExt = cleaned.replace(/\.(heic|heif|tiff|tif|jpeg|jpg|png|webp)$/i, '');
  return `${withoutExt || 'receipt'}.jpg`;
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new ImageConversionError('Could not encode receipt image as JPEG.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

const SKIP_RECOMPRESS_JPEG_BYTES = 750 * 1024;

interface CompressedJpegResult {
  blob: Blob;
  wasResizedOrRecompressed: boolean;
  width: number;
  height: number;
}

async function compressBitmapOrBlobToJpegUnderLimit(
  sourceBlob: Blob,
  maxBytes = MAX_CONVERTED_RECEIPT_BYTES,
  signal?: AbortSignal,
  options?: { forceReencode?: boolean }
): Promise<CompressedJpegResult> {
  throwIfAborted(signal);

  const bitmap = await createImageBitmap(sourceBlob);
  try {
    const longestEdge = Math.max(bitmap.width, bitmap.height);
    const alreadyCompactJpeg =
      !options?.forceReencode &&
      sourceBlob.type === 'image/jpeg' &&
      longestEdge <= MAX_RECEIPT_LONGEST_EDGE_PX &&
      sourceBlob.size <= SKIP_RECOMPRESS_JPEG_BYTES &&
      sourceBlob.size <= maxBytes;

    if (alreadyCompactJpeg) {
      return {
        blob: sourceBlob,
        wasResizedOrRecompressed: false,
        width: bitmap.width,
        height: bitmap.height,
      };
    }

    const maxDims = [MAX_RECEIPT_LONGEST_EDGE_PX, 1280, 1024];
    const qualities = [TARGET_RECEIPT_JPEG_QUALITY, 0.72, 0.62, 0.5];

    for (const maxDim of maxDims) {
      throwIfAborted(signal);
      const scale = Math.min(1, maxDim / Math.max(1, longestEdge));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new ImageConversionError('Canvas 2D context is not available in this browser.');
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);

      for (const quality of qualities) {
        throwIfAborted(signal);
        const jpegBlob = await canvasToJpegBlob(canvas, quality);
        if (jpegBlob.size <= maxBytes) {
          return {
            blob: jpegBlob,
            wasResizedOrRecompressed: true,
            width,
            height,
          };
        }
      }
    }

    throw new ImageConversionError(
      'Converted JPEG is still larger than 8 MB. Please try a lower-resolution photo.',
      'FILE_TOO_LARGE'
    );
  } finally {
    bitmap.close();
  }
}

async function convertTiffBlobToJpeg(file: File, signal?: AbortSignal): Promise<Blob> {
  throwIfAborted(signal);
  const buffer = await file.arrayBuffer();
  throwIfAborted(signal);

  const ifds = UTIF.decode(buffer);
  if (!ifds || ifds.length === 0) {
    throw new ImageConversionError('Could not find an image page inside that TIFF file.');
  }

  // Pick largest image frame if multi-IFD
  let bestIfd = ifds[0];
  let bestPixels = (bestIfd.width || 0) * (bestIfd.height || 0);
  for (const candidate of ifds) {
    const px = (candidate.width || 0) * (candidate.height || 0);
    if (px > bestPixels) {
      bestIfd = candidate;
      bestPixels = px;
    }
  }

  UTIF.decodeImage(buffer, bestIfd);
  throwIfAborted(signal);
  const rgba = UTIF.toRGBA8(bestIfd);
  const width = bestIfd.width;
  const height = bestIfd.height;
  if (!width || !height || rgba.length === 0) {
    throw new ImageConversionError('That TIFF image could not be decoded.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ImageConversionError('Canvas 2D context is not available.');

  const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imageData, 0, 0);

  const initialBlob = await canvasToJpegBlob(canvas, TARGET_RECEIPT_JPEG_QUALITY);
  const compressed = await compressBitmapOrBlobToJpegUnderLimit(
    initialBlob,
    MAX_CONVERTED_RECEIPT_BYTES,
    signal,
    { forceReencode: true }
  );
  return compressed.blob;
}

async function convertHeicBlobToJpeg(file: File, signal?: AbortSignal): Promise<Blob> {
  throwIfAborted(signal);
  try {
    const { default: heic2any } = await import('heic2any');
    throwIfAborted(signal);
    const converted = await heic2any({
      blob: file,
      toType: 'image/jpeg',
      quality: TARGET_RECEIPT_JPEG_QUALITY,
    });
    throwIfAborted(signal);
    const firstBlob = Array.isArray(converted) ? converted[0] : converted;
    if (!firstBlob) {
      throw new ImageConversionError('HEIC conversion produced an empty image.');
    }
    const compressed = await compressBitmapOrBlobToJpegUnderLimit(
      firstBlob,
      MAX_CONVERTED_RECEIPT_BYTES,
      signal,
      { forceReencode: true }
    );
    return compressed.blob;
  } catch (heicErr) {
    if (heicErr instanceof ImageConversionError && heicErr.code === 'CONVERSION_ABORTED') {
      throw heicErr;
    }
    throwIfAborted(signal);
    // Fallback for browsers with native HEIC decoding (e.g. Safari)
    try {
      const compressed = await compressBitmapOrBlobToJpegUnderLimit(
        file,
        MAX_CONVERTED_RECEIPT_BYTES,
        signal,
        { forceReencode: true }
      );
      return compressed.blob;
    } catch {
      throw new ImageConversionError(
        heicErr instanceof Error
          ? `Could not convert HEIC/HEIF photo to JPEG: ${heicErr.message}`
          : 'Could not convert that HEIC/HEIF photo to JPEG.',
        'FORMAT_CONVERSION_FAILED'
      );
    }
  }
}

export interface PreparedReceiptImage {
  file: File;
  originalFormat: DetectedClientFormat;
  wasConverted: boolean;
  wasOptimized?: boolean;
}

export async function prepareReceiptImageFile(
  file: File,
  options?: { signal?: AbortSignal }
): Promise<PreparedReceiptImage> {
  const signal = options?.signal;
  throwIfAborted(signal);

  const { format: detected, needsConversion } = await validateReceiptImageStrict(file);

  // Bypass HEIC/TIFF converters completely for standard JPEG/PNG/WEBP files,
  // while still downscaling/compressing oversized images to <=1600px JPEG @ 0.82
  if (!needsConversion) {
    const cleanMime =
      detected === 'jpeg'
        ? 'image/jpeg'
        : detected === 'png'
          ? 'image/png'
          : 'image/webp';
    const typedFile =
      file.type && file.type !== 'application/octet-stream'
        ? file
        : new File([file], file.name, {
            type: cleanMime,
            lastModified: file.lastModified || Date.now(),
          });

    try {
      const compressed = await compressBitmapOrBlobToJpegUnderLimit(
        typedFile,
        MAX_CONVERTED_RECEIPT_BYTES,
        signal
      );
      if (compressed.wasResizedOrRecompressed && compressed.blob.size <= typedFile.size) {
        const optimizedFile = new File([compressed.blob], toJpegFileName(file.name), {
          type: 'image/jpeg',
          lastModified: file.lastModified || Date.now(),
        });
        console.info('[image-conversion] Downscaled/compressed receipt JPEG', {
          name: optimizedFile.name,
          beforeBytes: typedFile.size,
          afterBytes: optimizedFile.size,
          width: compressed.width,
          height: compressed.height,
        });
        return {
          file: optimizedFile,
          originalFormat: detected,
          wasConverted: false,
          wasOptimized: true,
        };
      }
      if (
        compressed.wasResizedOrRecompressed &&
        Math.max(compressed.width, compressed.height) <= MAX_RECEIPT_LONGEST_EDGE_PX &&
        compressed.blob.size < MAX_CONVERTED_RECEIPT_BYTES
      ) {
        // Only swap if dimensions actually shrunk (large dimensions compressed)
        const optimizedFile = new File([compressed.blob], toJpegFileName(file.name), {
          type: 'image/jpeg',
          lastModified: file.lastModified || Date.now(),
        });
        return {
          file: optimizedFile,
          originalFormat: detected,
          wasConverted: false,
          wasOptimized: true,
        };
      }
    } catch (optimizeErr) {
      if (
        optimizeErr instanceof ImageConversionError &&
        optimizeErr.code === 'CONVERSION_ABORTED'
      ) {
        throw optimizeErr;
      }
      console.warn('[image-conversion] Client downscale skipped, keeping original image:', optimizeErr);
    }

    return {
      file: typedFile,
      originalFormat: detected,
      wasConverted: false,
      wasOptimized: false,
    };
  }

  if (detected === 'heic') {
    console.info('[image-conversion] Starting HEIC/HEIF -> JPEG conversion', {
      name: file.name,
      size: file.size,
      timeoutMs: CONVERSION_TIMEOUT_MS,
    });
    try {
      const jpegBlob = await runWithTimeoutAndAbort(
        () => convertHeicBlobToJpeg(file, signal),
        CONVERSION_TIMEOUT_MS,
        `HEIC/HEIF conversion timed out after ${Math.round(CONVERSION_TIMEOUT_MS / 1000)} seconds for "${file.name}".`,
        signal
      );
      const convertedFile = new File([jpegBlob], toJpegFileName(file.name), {
        type: 'image/jpeg',
        lastModified: file.lastModified || Date.now(),
      });
      console.info('[image-conversion] HEIC/HEIF -> JPEG conversion complete', {
        name: convertedFile.name,
        size: convertedFile.size,
      });
      return {
        file: convertedFile,
        originalFormat: 'heic',
        wasConverted: true,
      };
    } catch (err) {
      console.error('[image-conversion] HEIC conversion failed:', err);
      throw err;
    }
  }

  if (detected === 'tiff') {
    console.info('[image-conversion] Starting TIFF -> JPEG conversion', {
      name: file.name,
      size: file.size,
      timeoutMs: CONVERSION_TIMEOUT_MS,
    });
    try {
      const jpegBlob = await runWithTimeoutAndAbort(
        () => convertTiffBlobToJpeg(file, signal),
        CONVERSION_TIMEOUT_MS,
        `TIFF conversion timed out after ${Math.round(CONVERSION_TIMEOUT_MS / 1000)} seconds for "${file.name}".`,
        signal
      );
      const convertedFile = new File([jpegBlob], toJpegFileName(file.name), {
        type: 'image/jpeg',
        lastModified: file.lastModified || Date.now(),
      });
      console.info('[image-conversion] TIFF -> JPEG conversion complete', {
        name: convertedFile.name,
        size: convertedFile.size,
      });
      return {
        file: convertedFile,
        originalFormat: 'tiff',
        wasConverted: true,
      };
    } catch (err) {
      console.error('[image-conversion] TIFF conversion failed:', err);
      throw err;
    }
  }

  throw new ImageConversionError(
    'Unrecognized image format. Please choose a JPEG, PNG, WEBP, HEIC/HEIF, or TIFF receipt photo.',
    'UNSUPPORTED_FORMAT'
  );
}
