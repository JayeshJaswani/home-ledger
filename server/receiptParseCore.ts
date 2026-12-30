import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 8_000;
export const MAX_IMAGE_PIXELS = 25_000_000;
export const MAX_FALLBACK_IMAGE_PIXELS = 16_000_000;
export const MAX_DECOMPRESSED_RGBA_BYTES = MAX_IMAGE_PIXELS * 4;
export const MAX_GEMINI_IMAGE_BYTES = 6 * 1024 * 1024;
export const MAX_BASE64_LENGTH = Math.ceil((MAX_GEMINI_IMAGE_BYTES * 4) / 3) + 16;
const MAX_UTIF_IFD_COUNT = 32;
const MAX_IMAGE_PAGES = 16;
const IMAGE_CONVERT_TIMEOUT_MS = 15_000;
const GEMINI_REQUEST_TIMEOUT_MS = 25_000;
const MAX_GEMINI_OUTPUT_CHARS = 128 * 1024;
const MAX_EXTRACTED_LINE_ITEMS = 250;
const MAX_CONCURRENT_GEMINI_CALLS = 6;
const CORE_RATE_LIMIT_WINDOW_MS = 60_000;
const CORE_RATE_LIMIT_MAX_PER_USER = 30;
const CORE_RATE_LIMIT_MAX_KEYS = 500;

export type GeminiImageMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type SupportedImageMime =
  | GeminiImageMime
  | 'image/heic'
  | 'image/heif'
  | 'image/tiff';

const MIME_ALIASES: Record<string, SupportedImageMime> = {
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/png': 'image/png',
  'image/x-png': 'image/png',
  'image/webp': 'image/webp',
  'image/heic': 'image/heic',
  'image/heic-sequence': 'image/heic',
  'image/heif': 'image/heif',
  'image/heif-sequence': 'image/heif',
  'image/tiff': 'image/tiff',
  'image/x-tiff': 'image/tiff',
};

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heif']);

const ALLOWED_CATEGORIES = ['Groceries', 'Household', 'Utilities', 'Personal'] as const;
const ALLOWED_SUBTYPES = [
  'Dairy',
  'Plant Protein',
  'Produce',
  'Sauces & Condiments',
  'Grains & Bakery',
  'Beverages',
  'Pantry',
  'Cleaning',
  'Paper & Supplies',
  'Kitchen',
  'Electricity & Water',
  'Internet & Phone',
  'Health',
  'Toiletries',
] as const;

type AllowedCategory = (typeof ALLOWED_CATEGORIES)[number];
type AllowedSubType = (typeof ALLOWED_SUBTYPES)[number];

interface FirebaseConfigFile {
  projectId?: string;
  storageBucket?: string;
  firestoreDatabaseId?: string;
}

export interface ResolvedFirebaseServerConfig {
  projectId: string | null;
  storageBucket: string | null;
  firestoreDatabaseId: string | null;
  source: 'env' | 'config-file' | 'mixed' | 'missing';
}

function resolveCurrentDir(): string {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.url) {
      return path.dirname(fileURLToPath(import.meta.url));
    }
  } catch {
    // Ignore when bundled into CJS/Netlify serverless context
  }
  return process.cwd();
}

function findFirebaseConfigFile(): FirebaseConfigFile {
  const currentDir = resolveCurrentDir();
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(currentDir, 'firebase-applet-config.json'),
    path.resolve(currentDir, '..', 'firebase-applet-config.json'),
    path.resolve(currentDir, '..', '..', 'firebase-applet-config.json'),
  ];

  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        return JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseConfigFile;
      }
    } catch (err) {
      console.error('[server] Failed to read firebase-applet-config.json:', err);
    }
  }
  return {};
}

function cleanServerConfigValue(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (/^remixed-/i.test(trimmed) || /^MY_[A-Z0-9_]+$/.test(trimmed)) return null;
  return trimmed;
}

function normalizeServerStorageBucket(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^gs:\/\//i, '')
    .replace(/\/+$/, '');
  return cleaned || null;
}

export function loadFirebaseServerConfig(): ResolvedFirebaseServerConfig {
  const fileCfg = findFirebaseConfigFile();

  const envProjectId =
    cleanServerConfigValue(process.env.FIREBASE_PROJECT_ID) ||
    cleanServerConfigValue(process.env.VITE_FIREBASE_PROJECT_ID) ||
    cleanServerConfigValue(process.env.GOOGLE_CLOUD_PROJECT) ||
    cleanServerConfigValue(process.env.GCLOUD_PROJECT);
  const envBucket = normalizeServerStorageBucket(
    cleanServerConfigValue(process.env.FIREBASE_STORAGE_BUCKET) ||
      cleanServerConfigValue(process.env.VITE_FIREBASE_STORAGE_BUCKET)
  );
  const envDbId =
    cleanServerConfigValue(process.env.FIREBASE_DATABASE_ID) ||
    cleanServerConfigValue(process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID);

  const fileProjectId = cleanServerConfigValue(fileCfg.projectId);
  const fileBucket = normalizeServerStorageBucket(
    cleanServerConfigValue(fileCfg.storageBucket)
  );
  const fileDbId = cleanServerConfigValue(fileCfg.firestoreDatabaseId);

  const projectId = envProjectId || fileProjectId;
  const projectChangedByEnv = Boolean(
    envProjectId && fileProjectId && envProjectId !== fileProjectId
  );

  const storageBucket =
    envBucket ||
    (!projectChangedByEnv ? fileBucket : null) ||
    (projectId ? `${projectId}.firebasestorage.app` : null);
  const firestoreDatabaseId = envDbId || fileDbId || '(default)';

  const source: ResolvedFirebaseServerConfig['source'] = !projectId
    ? 'missing'
    : envProjectId && envBucket
      ? 'env'
      : envProjectId || envBucket || envDbId
        ? 'mixed'
        : 'config-file';

  return {
    projectId,
    storageBucket,
    firestoreDatabaseId,
    source,
  };
}

function sanitizeServerStorageSegment(value: string, fallback: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || fallback;
}

export function buildServerReceiptStoragePath(params: {
  uid: string;
  draftReceiptId: string;
  extension?: string;
  timestamp?: number;
}): string {
  const safeUid = sanitizeServerStorageSegment(params.uid, 'user');
  const safeDraftId = sanitizeServerStorageSegment(params.draftReceiptId, 'draft');
  const safeExt =
    (params.extension || 'jpg').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'jpg';
  const ts = params.timestamp ?? Date.now();
  return `users/${safeUid}/receipts/${safeDraftId}/receipt-${ts}.${safeExt}`;
}

export function isValidServerReceiptStoragePath(
  objectPath: string,
  expectedUid?: string
): boolean {
  if (!objectPath || objectPath.includes('..') || objectPath.startsWith('/')) {
    return false;
  }
  const match = objectPath.match(
    /^users\/([a-zA-Z0-9_-]{1,64})\/receipts\/([a-zA-Z0-9_-]{1,64})\/receipt-[0-9]+\.[a-z0-9]+$/
  );
  if (!match) return false;
  if (expectedUid && match[1] !== sanitizeServerStorageSegment(expectedUid, '')) {
    return false;
  }
  return true;
}

export const firebaseServerConfig = loadFirebaseServerConfig();
export const firebaseProjectId = firebaseServerConfig.projectId;
export const firebaseStorageBucket = firebaseServerConfig.storageBucket;

function initServerAdminApp() {
  if (!firebaseProjectId) return null;
  const appOptions = {
    projectId: firebaseProjectId,
    ...(firebaseStorageBucket ? { storageBucket: firebaseStorageBucket } : {}),
  };
  const existingApps = getApps();
  if (existingApps.length > 0) {
    const matching = existingApps.find(
      (existing) => existing.options?.projectId === firebaseProjectId
    );
    if (matching) return matching;
    return initializeApp(appOptions, `homeledger-${firebaseProjectId}`);
  }
  return initializeApp(appOptions);
}

const adminApp = initServerAdminApp();

export function sanitizeServerMessage(rawMessage: string): string {
  return rawMessage
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\/app\/[^\s)]+/g, '')
    .replace(/\/var\/task\/[^\s)]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
}

export function getErrorInfo(err: unknown): {
  status?: number;
  code?: string;
  message: string;
  body?: unknown;
} {
  if (!err || typeof err !== 'object') {
    return { message: String(err) };
  }
  const e = err as Record<string, unknown>;
  const status =
    typeof e.status === 'number'
      ? e.status
      : typeof e.statusCode === 'number'
        ? e.statusCode
        : undefined;
  const code = typeof e.code === 'string' ? e.code : undefined;
  const message = typeof e.message === 'string' ? e.message : String(err);
  return { status, code, message, body: e.body ?? e.error };
}

export type VerifyTokenResult =
  | { ok: true; uid: string; projectId: string }
  | { ok: false; status: number; error: string; code: string };

export async function verifyFirebaseBearerToken(
  authorizationHeader: string | null | undefined
): Promise<VerifyTokenResult> {
  if (!adminApp || !firebaseProjectId) {
    console.error('[auth] Firebase Admin app not initialized; missing firebaseProjectId');
    return {
      ok: false,
      status: 503,
      error:
        'Server Firebase authentication is not configured (missing projectId in environment or firebase-applet-config.json).',
      code: 'AUTH_NOT_CONFIGURED',
    };
  }

  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Please sign in with Google before scanning a receipt.',
      code: 'MISSING_BEARER_TOKEN',
    };
  }

  const token = authorizationHeader.slice('Bearer '.length).trim();
  if (!token || token.length > 16_384) {
    return {
      ok: false,
      status: 401,
      error: 'Please sign in with Google before scanning a receipt.',
      code: 'EMPTY_BEARER_TOKEN',
    };
  }

  try {
    const decoded = await getAdminAuth(adminApp).verifyIdToken(token);
    const expectedIssuer = `https://securetoken.google.com/${firebaseProjectId}`;
    if (decoded.aud !== firebaseProjectId || decoded.iss !== expectedIssuer) {
      return {
        ok: false,
        status: 401,
        error: `Firebase project mismatch: signed-in token belongs to "${String(
          decoded.aud ?? 'unknown'
        )}", but the server expects "${firebaseProjectId}". Refresh and sign in again.`,
        code: 'FIREBASE_PROJECT_MISMATCH',
      };
    }
    if (decoded.email_verified !== true) {
      return {
        ok: false,
        status: 403,
        error: 'Please verify your Google email address before scanning receipts.',
        code: 'EMAIL_NOT_VERIFIED',
      };
    }
    if (typeof decoded.uid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(decoded.uid)) {
      return {
        ok: false,
        status: 401,
        error: 'Invalid user identity in sign-in token. Please sign in again.',
        code: 'INVALID_TOKEN_UID',
      };
    }
    return {
      ok: true,
      uid: decoded.uid,
      projectId: firebaseProjectId,
    };
  } catch (err) {
    const e = err as { code?: string; message?: string };
    const rawMsg = typeof e?.message === 'string' ? e.message : '';
    const errCode = typeof e?.code === 'string' ? e.code : '';
    console.error('[auth] verifyIdToken failed:', {
      projectId: firebaseProjectId,
      storageBucket: firebaseStorageBucket,
      code: errCode,
      message: rawMsg,
    });

    const isProjectMismatch =
      /incorrect "aud"|incorrect "iss"|audience.*claim|issuer.*claim/i.test(rawMsg);
    if (isProjectMismatch) {
      return {
        ok: false,
        status: 401,
        error: `Firebase project mismatch: your Google sign-in session does not match the server's active project ("${firebaseProjectId}"). Refresh the page or sync your Firebase configuration and sign in again.`,
        code: 'FIREBASE_PROJECT_MISMATCH',
      };
    }

    if (errCode === 'auth/id-token-expired') {
      return {
        ok: false,
        status: 401,
        error:
          'Your Google sign-in session expired. Please sign out and sign in again, then retry.',
        code: errCode,
      };
    }

    if (errCode === 'auth/project-not-found' || /no firebase project/i.test(rawMsg)) {
      return {
        ok: false,
        status: 503,
        error: `Firebase project "${firebaseProjectId}" could not be found on the server. Check FIREBASE_PROJECT_ID or firebase-applet-config.json.`,
        code: errCode || 'FIREBASE_PROJECT_NOT_FOUND',
      };
    }

    const isTokenIssue =
      errCode.startsWith('auth/id-token') ||
      errCode === 'auth/argument-error' ||
      errCode === 'auth/invalid-id-token' ||
      errCode === 'auth/user-disabled' ||
      errCode === 'auth/user-not-found';

    if (isTokenIssue) {
      return {
        ok: false,
        status: 401,
        error: `Your sign-in session could not be verified for project "${firebaseProjectId}" (${errCode}). Please sign out and sign in again.`,
        code: errCode,
      };
    }

    return {
      ok: false,
      status: 503,
      error: `Auth verification failed (${errCode || 'VERIFY_ERROR'}): ${sanitizeServerMessage(
        rawMsg || 'Unable to verify Firebase token.'
      )}`,
      code: errCode || 'VERIFY_ERROR',
    };
  }
}

function detectImageMimeType(buffer: Buffer): SupportedImageMime | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (
    (buffer[0] === 0x49 &&
      buffer[1] === 0x49 &&
      (buffer[2] === 0x2a || buffer[2] === 0x2b) &&
      buffer[3] === 0x00) ||
    (buffer[0] === 0x4d &&
      buffer[1] === 0x4d &&
      buffer[2] === 0x00 &&
      (buffer[3] === 0x2a || buffer[3] === 0x2b))
  ) {
    return 'image/tiff';
  }
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const majorBrand = buffer.subarray(8, 12).toString('ascii').toLowerCase();
    if (HEIC_BRANDS.has(majorBrand)) {
      return majorBrand.startsWith('heif') || majorBrand === 'mif1' || majorBrand === 'msf1'
        ? 'image/heif'
        : 'image/heic';
    }
    const maxScan = Math.min(buffer.length, 64);
    for (let offset = 16; offset + 4 <= maxScan; offset += 4) {
      const compatBrand = buffer.subarray(offset, offset + 4).toString('ascii').toLowerCase();
      if (HEIC_BRANDS.has(compatBrand)) {
        return compatBrand.startsWith('heif') || compatBrand === 'mif1' || compatBrand === 'msf1'
          ? 'image/heif'
          : 'image/heic';
      }
    }
  }
  return null;
}

class ResourceLimitError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ResourceLimitError';
    this.status = status;
    this.code = code;
  }
}

async function runWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  code: string,
  message: string,
  status = 504
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new ResourceLimitError(status, code, message));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function assertValidImageDimensions(
  width: unknown,
  height: unknown,
  formatLabel: string,
  maxPixels = MAX_IMAGE_PIXELS
): void {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new ResourceLimitError(
      415,
      'INVALID_IMAGE_DIMENSIONS',
      `Could not determine valid dimensions for ${formatLabel} image.`
    );
  }
  if (
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    width * height > maxPixels
  ) {
    throw new ResourceLimitError(
      413,
      'IMAGE_DIMENSIONS_TOO_LARGE',
      `Image dimensions (${width}x${height}) exceed safe processing limits (max ${MAX_IMAGE_DIMENSION}px edge or ${Math.round(
        maxPixels / 1_000_000
      )}MP).`
    );
  }
}

const ALLOWED_TIFF_COMPRESSIONS = new Set([1, 5, 6, 7, 8, 32773, 32946]);

function validateTiffIfdBeforeDecode(ifd: Record<string, unknown>): {
  width: number;
  height: number;
} {
  const rawW = Array.isArray(ifd.t256) ? Number(ifd.t256[0]) : 0;
  const rawH = Array.isArray(ifd.t257) ? Number(ifd.t257[0]) : 0;
  assertValidImageDimensions(rawW, rawH, 'TIFF', MAX_FALLBACK_IMAGE_PIXELS);

  if (Array.isArray(ifd.t259) && typeof ifd.t259[0] === 'number') {
    if (!ALLOWED_TIFF_COMPRESSIONS.has(ifd.t259[0])) {
      throw new ResourceLimitError(
        415,
        'UNSUPPORTED_TIFF_COMPRESSION',
        'Unsupported TIFF compression format.'
      );
    }
  }

  const samplesPerPixel = Array.isArray(ifd.t277) ? Number(ifd.t277[0]) : 4;
  if (!Number.isFinite(samplesPerPixel) || samplesPerPixel <= 0 || samplesPerPixel > 4) {
    throw new ResourceLimitError(
      413,
      'IMAGE_DIMENSIONS_TOO_LARGE',
      'TIFF channel count exceeds safe decoding limits.'
    );
  }

  let maxBps = 8;
  if (Array.isArray(ifd.t258)) {
    for (const bps of ifd.t258) {
      if (typeof bps !== 'number' || bps <= 0 || bps > 16) {
        throw new ResourceLimitError(
          413,
          'IMAGE_DIMENSIONS_TOO_LARGE',
          'TIFF bit depth exceeds safe decoding limits.'
        );
      }
      if (bps > maxBps) maxBps = bps;
    }
  }

  const expectedRawBytes = rawW * rawH * samplesPerPixel * Math.ceil(maxBps / 8);
  if (expectedRawBytes > MAX_FALLBACK_IMAGE_PIXELS * 4) {
    throw new ResourceLimitError(
      413,
      'IMAGE_DIMENSIONS_TOO_LARGE',
      'TIFF uncompressed raster exceeds safe memory limits.'
    );
  }

  const checkByteCountTag = (tag: unknown) => {
    if (!Array.isArray(tag)) return;
    if (tag.length > 4096) {
      throw new ResourceLimitError(
        413,
        'IMAGE_DIMENSIONS_TOO_LARGE',
        'TIFF strip/tile table exceeds safe entry limits.'
      );
    }
    let total = 0;
    for (const count of tag) {
      if (typeof count !== 'number' || count < 0 || !Number.isFinite(count)) {
        throw new ResourceLimitError(
          415,
          'INVALID_IMAGE_DIMENSIONS',
          'Invalid TIFF strip/tile byte counts.'
        );
      }
      total += count;
      if (total > MAX_FALLBACK_IMAGE_PIXELS * 4) {
        throw new ResourceLimitError(
          413,
          'IMAGE_DIMENSIONS_TOO_LARGE',
          'TIFF uncompressed payload exceeds safe memory limits.'
        );
      }
    }
  };

  checkByteCountTag(ifd.t279);
  checkByteCountTag(ifd.t325);

  return { width: rawW, height: rawH };
}

function validateHeicDimensionsBeforeDecode(buffer: Buffer): void {
  let visitedBoxes = 0;
  const maxBoxes = 512;

  const scanContainer = (start: number, end: number, depth: number) => {
    if (depth > 10) return;
    let offset = start;
    while (offset + 8 <= end && visitedBoxes < maxBoxes) {
      visitedBoxes += 1;
      const rawSize = buffer.readUInt32BE(offset);
      const boxType = buffer.subarray(offset + 4, offset + 8).toString('latin1');

      let headerSize = 8;
      let boxSize = rawSize;
      if (rawSize === 1) {
        if (offset + 16 > end) break;
        const high = buffer.readUInt32BE(offset + 8);
        const low = buffer.readUInt32BE(offset + 12);
        boxSize = high * 0x100000000 + low;
        headerSize = 16;
      } else if (rawSize === 0) {
        boxSize = end - offset;
      }

      if (!Number.isFinite(boxSize) || boxSize < headerSize) break;
      const boxEnd = Math.min(end, offset + boxSize);

      if (boxType === 'ispe' && boxEnd - offset >= headerSize + 12) {
        const width = buffer.readUInt32BE(offset + headerSize + 4);
        const height = buffer.readUInt32BE(offset + headerSize + 8);
        assertValidImageDimensions(width, height, 'HEIC/HEIF', MAX_FALLBACK_IMAGE_PIXELS);
      } else if (boxType === 'meta' && boxEnd - offset > headerSize + 4) {
        scanContainer(offset + headerSize + 4, boxEnd, depth + 1);
      } else if (boxType === 'iprp' || boxType === 'ipco') {
        scanContainer(offset + headerSize, boxEnd, depth + 1);
      }

      if (boxEnd <= offset) break;
      offset = boxEnd;
    }
  };

  scanContainer(0, buffer.length, 0);
}

async function normalizeBufferForGemini(
  buffer: Buffer,
  detectedMime: SupportedImageMime
): Promise<{ mimeType: GeminiImageMime; buffer: Buffer }> {
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new ResourceLimitError(
      413,
      'LIMIT_FILE_SIZE',
      'That photo is larger than 8 MB. Please choose a smaller JPEG, PNG, WEBP, HEIC, or TIFF image.'
    );
  }

  const sharpMod = await import('sharp');
  const sharpFn = sharpMod.default;
  const sharpOptions = { limitInputPixels: MAX_IMAGE_PIXELS, sequentialRead: true };

  const downscaleToSafeJpeg = async (input: Buffer): Promise<Buffer> => {
    const out = await runWithTimeout(
      sharpFn(input, sharpOptions)
        .rotate()
        .resize({
          width: 2400,
          height: 2400,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality: 82 })
        .toBuffer(),
      IMAGE_CONVERT_TIMEOUT_MS,
      'IMAGE_CONVERSION_TIMEOUT',
      'Timed out resizing receipt photo.'
    );
    if (out.length > MAX_GEMINI_IMAGE_BYTES) {
      throw new ResourceLimitError(
        413,
        'LIMIT_FILE_SIZE',
        'Processed receipt photo still exceeds safe upload size limits.'
      );
    }
    return out;
  };

  if (
    detectedMime === 'image/jpeg' ||
    detectedMime === 'image/png' ||
    detectedMime === 'image/webp'
  ) {
    const meta = await runWithTimeout(
      sharpFn(buffer, sharpOptions).metadata(),
      IMAGE_CONVERT_TIMEOUT_MS,
      'IMAGE_CONVERSION_TIMEOUT',
      'Timed out inspecting receipt photo headers.'
    );
    if (typeof meta.pages === 'number' && meta.pages > MAX_IMAGE_PAGES) {
      throw new ResourceLimitError(
        413,
        'IMAGE_DIMENSIONS_TOO_LARGE',
        'Image contains too many animated frames or pages.'
      );
    }
    assertValidImageDimensions(meta.width, meta.height, detectedMime);

    if (buffer.length <= MAX_GEMINI_IMAGE_BYTES) {
      return { mimeType: detectedMime, buffer };
    }
    const jpegBuf = await downscaleToSafeJpeg(buffer);
    return { mimeType: 'image/jpeg', buffer: jpegBuf };
  }

  if (detectedMime === 'image/tiff') {
    try {
      const meta = await runWithTimeout(
        sharpFn(buffer, sharpOptions).metadata(),
        IMAGE_CONVERT_TIMEOUT_MS,
        'IMAGE_CONVERSION_TIMEOUT',
        'Timed out inspecting TIFF photo headers.'
      );
      if (typeof meta.pages === 'number' && meta.pages > MAX_UTIF_IFD_COUNT) {
        throw new ResourceLimitError(
          413,
          'IMAGE_DIMENSIONS_TOO_LARGE',
          'TIFF image contains too many pages.'
        );
      }
      assertValidImageDimensions(meta.width, meta.height, 'TIFF');
      const jpegBuf = await downscaleToSafeJpeg(buffer);
      return { mimeType: 'image/jpeg', buffer: jpegBuf };
    } catch (sharpErr) {
      if (sharpErr instanceof ResourceLimitError) {
        throw sharpErr;
      }

      const utifMod = await import('utif');
      const UTIF = utifMod.default ?? utifMod;
      const tiffBytes = Uint8Array.from(buffer);
      const ifds = UTIF.decode(tiffBytes);
      if (!ifds || ifds.length === 0) {
        throw new Error('Could not decode TIFF image.');
      }
      if (ifds.length > MAX_UTIF_IFD_COUNT) {
        throw new ResourceLimitError(
          413,
          'IMAGE_DIMENSIONS_TOO_LARGE',
          'TIFF image contains too many pages/IFD directories.'
        );
      }

      const primaryIfd = ifds[0];
      const declared = validateTiffIfdBeforeDecode(
        primaryIfd as unknown as Record<string, unknown>
      );
      UTIF.decodeImage(tiffBytes, primaryIfd);
      assertValidImageDimensions(
        primaryIfd.width ?? declared.width,
        primaryIfd.height ?? declared.height,
        'TIFF',
        MAX_FALLBACK_IMAGE_PIXELS
      );

      const rgba = UTIF.toRGBA8(primaryIfd);
      if (
        !rgba ||
        rgba.byteLength === 0 ||
        rgba.byteLength > MAX_FALLBACK_IMAGE_PIXELS * 4
      ) {
        throw new ResourceLimitError(
          413,
          'IMAGE_DIMENSIONS_TOO_LARGE',
          'Decoded TIFF raster exceeds safe memory limits.'
        );
      }

      const jpegBuf = await runWithTimeout(
        sharpFn(Buffer.from(rgba), {
          limitInputPixels: MAX_FALLBACK_IMAGE_PIXELS,
          raw: {
            width: primaryIfd.width,
            height: primaryIfd.height,
            channels: 4,
          },
        })
          .resize({
            width: 2400,
            height: 2400,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .jpeg({ quality: 82 })
          .toBuffer(),
        IMAGE_CONVERT_TIMEOUT_MS,
        'IMAGE_CONVERSION_TIMEOUT',
        'Timed out converting TIFF receipt photo.'
      );
      if (jpegBuf.length > MAX_GEMINI_IMAGE_BYTES) {
        throw new ResourceLimitError(
          413,
          'LIMIT_FILE_SIZE',
          'Converted TIFF receipt photo exceeds safe size limits.'
        );
      }
      return { mimeType: 'image/jpeg', buffer: jpegBuf };
    }
  }

  // HEIC / HEIF: inspect ISOBMFF spatial extents before invoking decoder
  validateHeicDimensionsBeforeDecode(buffer);

  try {
    const heicMod = await import('heic-convert');
    const heicConvertFn = heicMod.default;
    const out = await runWithTimeout(
      heicConvertFn({
        buffer,
        format: 'JPEG',
        quality: 0.84,
      }),
      IMAGE_CONVERT_TIMEOUT_MS,
      'IMAGE_CONVERSION_TIMEOUT',
      'Timed out converting HEIC/HEIF receipt photo.'
    );
    const outBuf = Buffer.from(out);
    if (outBuf.length > MAX_DECOMPRESSED_RGBA_BYTES) {
      throw new ResourceLimitError(
        413,
        'IMAGE_DIMENSIONS_TOO_LARGE',
        'Converted HEIC photo exceeds safe memory limits.'
      );
    }
    const meta = await runWithTimeout(
      sharpFn(outBuf, sharpOptions).metadata(),
      IMAGE_CONVERT_TIMEOUT_MS,
      'IMAGE_CONVERSION_TIMEOUT',
      'Timed out verifying converted HEIC photo dimensions.'
    );
    assertValidImageDimensions(meta.width, meta.height, 'HEIC/HEIF', MAX_FALLBACK_IMAGE_PIXELS);

    if (outBuf.length <= MAX_GEMINI_IMAGE_BYTES) {
      return { mimeType: 'image/jpeg', buffer: outBuf };
    }
    const resizedBuf = await downscaleToSafeJpeg(outBuf);
    return { mimeType: 'image/jpeg', buffer: resizedBuf };
  } catch (heicErr) {
    if (heicErr instanceof ResourceLimitError) {
      throw heicErr;
    }
    const meta = await runWithTimeout(
      sharpFn(buffer, sharpOptions).metadata(),
      IMAGE_CONVERT_TIMEOUT_MS,
      'IMAGE_CONVERSION_TIMEOUT',
      'Timed out inspecting HEIC photo headers.'
    );
    assertValidImageDimensions(meta.width, meta.height, 'HEIC/HEIF', MAX_FALLBACK_IMAGE_PIXELS);
    const jpegBuf = await downscaleToSafeJpeg(buffer);
    return { mimeType: 'image/jpeg', buffer: jpegBuf };
  }
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function toNullableString(val: unknown, maxLen = 120): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  return trimmed.slice(0, maxLen);
}

function sanitizePurchaseDate(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const match = val.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function sanitizePaymentMethod(val: unknown): 'cash' | 'card' | 'split' | 'unknown' {
  if (val === 'cash' || val === 'card' || val === 'split' || val === 'unknown') {
    return val;
  }
  return 'unknown';
}

function sanitizeCategory(val: unknown): AllowedCategory | null {
  if (typeof val !== 'string') return null;
  return (ALLOWED_CATEGORIES as readonly string[]).includes(val)
    ? (val as AllowedCategory)
    : null;
}

function sanitizeSubType(val: unknown): AllowedSubType | null {
  if (typeof val !== 'string') return null;
  return (ALLOWED_SUBTYPES as readonly string[]).includes(val)
    ? (val as AllowedSubType)
    : null;
}

function stripMarkdownCodeFences(rawText: string): string {
  return rawText
    .replace(/```(?:json|JSON)?\s*/g, '')
    .replace(/```/g, '')
    .trim();
}

function extractJsonObjectText(rawText: string): string {
  const cleaned = stripMarkdownCodeFences(rawText);
  const start = cleaned.indexOf('{');
  if (start === -1) return cleaned;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return cleaned.slice(start, i + 1);
      }
    }
  }

  const lastBrace = cleaned.lastIndexOf('}');
  if (lastBrace > start) {
    return cleaned.slice(start, lastBrace + 1);
  }
  return cleaned.slice(start);
}

function parseAndValidateReceiptJson(
  rawText: string
): { ok: true; data: Record<string, unknown> } | { ok: false; reason: string } {
  if (rawText.length > MAX_GEMINI_OUTPUT_CHARS) {
    return { ok: false, reason: 'Model output exceeded safe size limit.' };
  }
  const candidate = extractJsonObjectText(rawText);
  if (!candidate) {
    return { ok: false, reason: 'Model output was empty.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Invalid JSON syntax.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'Model output JSON was not a receipt object.' };
  }

  const obj = parsed as Record<string, unknown>;
  const hasCoreReceiptField =
    'merchant' in obj ||
    'total' in obj ||
    'lineItems' in obj ||
    'purchaseDate' in obj ||
    'currency' in obj;

  if (!hasCoreReceiptField) {
    return { ok: false, reason: 'Model JSON object is missing expected receipt fields.' };
  }
  if ('lineItems' in obj && obj.lineItems !== null && !Array.isArray(obj.lineItems)) {
    return { ok: false, reason: 'Model JSON lineItems field was not an array.' };
  }

  return { ok: true, data: obj };
}

const RECEIPT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    merchant: {
      type: ['string', 'null'],
      description: 'Store, supermarket, pharmacy, or utility provider name, or null if unreadable.',
    },
    purchaseDate: {
      type: ['string', 'null'],
      description: 'Purchase date formatted strictly as YYYY-MM-DD, or null if unreadable.',
    },
    currency: {
      type: 'string',
      description: 'Three-letter currency code such as AED.',
    },
    paymentMethod: {
      type: 'string',
      enum: ['cash', 'card', 'split', 'unknown'],
      description: 'Payment tender method inferred from tender, card last-4, or change lines.',
    },
    paymentBreakdown: {
      type: 'object',
      properties: {
        cashAmount: {
          type: ['number', 'null'],
          description: 'Net cash paid (excluding change returned), or null if unknown/not cash.',
        },
        cardAmount: {
          type: ['number', 'null'],
          description: 'Amount paid by card/Apple Pay/wallet, or null if unknown/not card.',
        },
      },
      required: ['cashAmount', 'cardAmount'],
    },
    subtotal: {
      type: ['number', 'null'],
      description: 'Subtotal before VAT/tax if shown, or null if unreadable.',
    },
    tax: {
      type: ['number', 'null'],
      description: 'VAT or tax amount printed on the receipt for reference, or null if unreadable.',
    },
    taxInclusive: {
      type: 'boolean',
      description: 'True when printed item prices already include VAT/tax (standard for UAE / AED receipts); false only if VAT is added on top of line item prices.',
    },
    total: {
      type: ['number', 'null'],
      description: 'Final printed payable receipt total, or null if unreadable.',
    },
    lineItems: {
      type: 'array',
      description: 'Every purchased line item extracted from the receipt.',
      items: {
        type: 'object',
        properties: {
          rawName: {
            type: 'string',
            description: 'Exact item description printed on the receipt.',
          },
          cleanName: {
            type: 'string',
            description: 'Readable, parent-friendly item name without receipt codes.',
          },
          quantity: {
            type: ['number', 'null'],
            description: 'Item quantity or weight count, or null if unreadable.',
          },
          unitPrice: {
            type: ['number', 'null'],
            description: 'Price per single unit, or null if unreadable.',
          },
          lineTotal: {
            type: ['number', 'null'],
            description: 'Total price for this line item, or null if unreadable.',
          },
          suggestedCategory: {
            type: 'string',
            enum: ['Groceries', 'Household', 'Utilities', 'Personal'],
          },
          suggestedSubType: {
            type: 'string',
            enum: [
              'Dairy',
              'Plant Protein',
              'Produce',
              'Sauces & Condiments',
              'Grains & Bakery',
              'Beverages',
              'Pantry',
              'Cleaning',
              'Paper & Supplies',
              'Kitchen',
              'Electricity & Water',
              'Internet & Phone',
              'Health',
              'Toiletries',
            ],
          },
        },
        required: [
          'rawName',
          'cleanName',
          'quantity',
          'unitPrice',
          'lineTotal',
          'suggestedCategory',
          'suggestedSubType',
        ],
      },
    },
  },
  required: [
    'merchant',
    'purchaseDate',
    'currency',
    'paymentMethod',
    'paymentBreakdown',
    'subtotal',
    'tax',
    'taxInclusive',
    'total',
    'lineItems',
  ],
};

const RECEIPT_SYSTEM_INSTRUCTION = `You are a careful household receipt reader. Extract structured billing data accurately from receipt photos.

Rules you MUST follow:
1. Inspect tender, payment, card-last-4 (e.g. VISA ****1234, MASTERCARD, DEBIT, APPLE PAY, TAP), CASH, PAID, and CHANGE lines carefully to determine paymentMethod ("cash", "card", "split", or "unknown").
2. If the customer paid partly in cash and partly by card, set paymentMethod to "split" and return both cashAmount and cardAmount. If cash tender includes change returned (e.g. Tender 100.00, Change 12.50, Total 87.50), cashAmount must be the net paid amount (87.50), not 100.00.
3. Never invent, guess, or fabricate prices, quantities, merchant names, or dates. Return null whenever a price, subtotal, tax, total, merchant, or purchaseDate is cropped, faded, or unreadable.
4. Format purchaseDate strictly as YYYY-MM-DD (or null if unreadable).
5. Extract every visible purchased line item with rawName (printed receipt text) and cleanName (plain readable English item name). Skip tender, balance, VAT summary, and discount summary lines from lineItems (or represent item discounts accurately on the line if combined).
6. For UAE / AED receipts, prices and line items are usually VAT-inclusive. Extract the final printed payable total as \`total\`. Extract any printed VAT/5% tax amount into \`tax\` for reference only—NEVER add \`tax\` on top of \`subtotal\` or \`total\`. Set \`taxInclusive\` to \`true\` whenever printed item prices already include VAT (default \`true\` for AED), and \`false\` only if VAT is added on top of the sum of line items.
7. Map each line item to one of these exact Category -> SubType pairs:
   - Groceries: Dairy, Plant Protein, Produce, Sauces & Condiments, Grains & Bakery, Beverages, Pantry
   - Household: Cleaning, Paper & Supplies, Kitchen
   - Utilities: Electricity & Water, Internet & Phone
   - Personal: Health, Toiletries`;

type InteractionLike = {
  status?: unknown;
  output_text?: string;
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
      json?: unknown;
      data?: unknown;
    }>;
  }>;
};

function extractTextFromInteraction(interaction: InteractionLike): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim().slice(0, MAX_GEMINI_OUTPUT_CHARS);
  }
  if (Array.isArray(interaction.steps)) {
    const preferredParts: string[] = [];
    const fallbackParts: string[] = [];
    let accumulatedLen = 0;

    for (const step of interaction.steps.slice(0, 64)) {
      if (!Array.isArray(step?.content)) continue;
      const target = step.type === 'model_output' ? preferredParts : fallbackParts;
      for (const block of step.content.slice(0, 128)) {
        if (!block || accumulatedLen >= MAX_GEMINI_OUTPUT_CHARS) break;
        let part = '';
        if (typeof block.text === 'string' && block.text.trim()) {
          part = block.text.trim();
        } else if (block.json && typeof block.json === 'object') {
          part = JSON.stringify(block.json);
        } else if (block.data && typeof block.data === 'object') {
          part = JSON.stringify(block.data);
        }
        if (part) {
          const remaining = MAX_GEMINI_OUTPUT_CHARS - accumulatedLen;
          const sliced = part.slice(0, remaining);
          target.push(sliced);
          accumulatedLen += sliced.length;
        }
      }
    }

    if (preferredParts.length > 0) {
      return preferredParts.join('\n').trim().slice(0, MAX_GEMINI_OUTPUT_CHARS);
    }
    if (fallbackParts.length > 0) {
      return fallbackParts.join('\n').trim().slice(0, MAX_GEMINI_OUTPUT_CHARS);
    }
  }
  return '';
}

async function callGeminiWithRetry(params: {
  ai: GoogleGenAI;
  model: string;
  mimeType: GeminiImageMime;
  base64Data: string;
  currencyHint: string;
  highAccuracy: boolean;
  strictSchemaRetry?: boolean;
  retryBudget: { used: number; max: number };
}) {
  const {
    ai,
    model,
    mimeType,
    base64Data,
    currencyHint,
    highAccuracy,
    strictSchemaRetry = false,
    retryBudget,
  } = params;
  if (base64Data.length > MAX_BASE64_LENGTH) {
    throw new ResourceLimitError(
      413,
      'LIMIT_FILE_SIZE',
      'Encoded receipt photo exceeds safe Gemini request payload limits.'
    );
  }

  const promptText = strictSchemaRetry
    ? `Re-read this receipt photo and return ONE complete, valid JSON object matching the exact response schema. Default currency hint if not printed: ${currencyHint}. Output raw JSON only with no markdown fences, comments, or truncation.`
    : `Read this receipt image carefully. Default currency hint if not printed on the slip: ${currencyHint}. Return only the structured JSON object.`;

  const maxAttempts = 1 + Math.min(1, Math.max(0, retryBudget.max));
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await runWithTimeout(
        ai.interactions.create({
          model,
          system_instruction: RECEIPT_SYSTEM_INSTRUCTION,
          generation_config: {
            thinking_level: highAccuracy || strictSchemaRetry ? 'low' : 'minimal',
            max_output_tokens: 4096,
          },
          store: false,
          input: [
            {
              type: 'image',
              mime_type: mimeType,
              data: base64Data,
            },
            {
              type: 'text',
              text: promptText,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: RECEIPT_RESPONSE_SCHEMA,
          },
        }),
        GEMINI_REQUEST_TIMEOUT_MS,
        'SCANNER_TIMEOUT',
        `Receipt parser timed out on ${model} after ${Math.round(
          GEMINI_REQUEST_TIMEOUT_MS / 1000
        )} seconds. Tap Retry or use Enter Manually.`
      );
    } catch (err) {
      lastError = err;
      const info = getErrorInfo(err);
      const retryable = info.status === 429 || info.status === 503 || info.status === 500;
      const canConsumeRetry = retryable && retryBudget.used < retryBudget.max;
      console.error('[gemini] request failed:', {
        model,
        mimeType,
        strictSchemaRetry,
        retriesUsed: retryBudget.used,
        maxRetries: retryBudget.max,
        status: info.status,
        code: info.code,
        message: info.message,
        body: info.body,
      });
      if (!canConsumeRetry) {
        throw err;
      }
      retryBudget.used += 1;
      await new Promise((resolve) => setTimeout(resolve, 650 * retryBudget.used));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Receipt parser failed after maximum allowed attempts.');
}

const coreUserRateBuckets = new Map<string, { count: number; resetAt: number }>();
let activeGeminiScanCount = 0;

function checkCoreCallerRateLimit(callerUid: string): boolean {
  const now = Date.now();
  for (const [uidKey, bucket] of coreUserRateBuckets.entries()) {
    if (bucket.resetAt <= now) {
      coreUserRateBuckets.delete(uidKey);
    }
  }
  while (coreUserRateBuckets.size >= CORE_RATE_LIMIT_MAX_KEYS) {
    const oldest = coreUserRateBuckets.keys().next().value;
    if (oldest === undefined) break;
    coreUserRateBuckets.delete(oldest);
  }
  const existing = coreUserRateBuckets.get(callerUid);
  if (!existing || existing.resetAt <= now) {
    coreUserRateBuckets.set(callerUid, { count: 1, resetAt: now + CORE_RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (existing.count >= CORE_RATE_LIMIT_MAX_PER_USER) {
    return false;
  }
  existing.count += 1;
  return true;
}

export interface ReceiptParseResponse {
  status: number;
  body: Record<string, unknown>;
}

export async function parseReceiptBufferCore(params: {
  callerUid: string;
  buffer: Buffer;
  mimetype?: string;
  originalname?: string;
  currency?: string;
  highAccuracy?: boolean;
}): Promise<ReceiptParseResponse> {
  const { callerUid, buffer, mimetype, originalname } = params;

  if (typeof callerUid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(callerUid)) {
    return {
      status: 401,
      body: {
        error: 'Please sign in with a verified Google account before scanning a receipt.',
        code: 'CLIENT_NOT_SIGNED_IN',
      },
    };
  }

  if (!checkCoreCallerRateLimit(callerUid)) {
    return {
      status: 429,
      body: {
        error: 'Too many receipt scan requests for this account. Please wait a minute and try again.',
        code: 'RATE_LIMITED',
      },
    };
  }

  if (!buffer || buffer.length === 0) {
    return {
      status: 400,
      body: {
        error:
          'No image file was received by the server. Please select a JPEG, PNG, WEBP, HEIC/HEIF, or TIFF photo.',
        code: 'NO_FILE',
      },
    };
  }

  if (buffer.length > MAX_UPLOAD_BYTES) {
    return {
      status: 413,
      body: {
        error:
          'That photo is larger than 8 MB. Please choose a smaller JPEG, PNG, WEBP, HEIC, or TIFF image.',
        code: 'LIMIT_FILE_SIZE',
      },
    };
  }

  const rawMime = (mimetype || '').toLowerCase().trim();
  const normalizedMime = MIME_ALIASES[rawMime];
  const detectedMime = detectImageMimeType(buffer);

  if (!detectedMime) {
    console.error('[upload] Magic-byte validation failed:', {
      originalname,
      rawMime,
      size: buffer.length,
      magicHex: buffer.subarray(0, 16).toString('hex'),
    });
    return {
      status: 415,
      body: {
        error: `Unsupported or unrecognized image format (browser reported "${rawMime || 'unknown'}"). Please upload a valid JPEG, PNG, WEBP, HEIC/HEIF, or TIFF photo.`,
        code: 'INVALID_IMAGE_MAGIC_BYTES',
      },
    };
  }

  if (rawMime && rawMime !== 'application/octet-stream' && !normalizedMime) {
    console.error('[upload] Unsupported declared MIME type:', {
      originalname,
      rawMime,
      detectedMime,
    });
    return {
      status: 415,
      body: {
        error: `Unsupported image type "${rawMime}". Please upload a JPEG, PNG, WEBP, HEIC/HEIF, or TIFF receipt photo.`,
        code: 'UNSUPPORTED_MIME_TYPE',
      },
    };
  }

  let effectiveMime: GeminiImageMime;
  let effectiveBuffer: Buffer;
  try {
    const normalized = await normalizeBufferForGemini(buffer, detectedMime);
    effectiveMime = normalized.mimeType;
    effectiveBuffer = normalized.buffer;
  } catch (convErr) {
    if (convErr instanceof ResourceLimitError) {
      return {
        status: convErr.status,
        body: {
          error: convErr.message,
          code: convErr.code,
        },
      };
    }
    console.error('[upload] Failed to convert HEIC/TIFF image on server:', {
      originalname,
      detectedMime,
      err: convErr instanceof Error ? convErr.message : String(convErr),
    });
    return {
      status: 415,
      body: {
        error: `Could not decode ${detectedMime} receipt photo on the server. Please try saving it as JPEG or PNG.`,
        code: 'IMAGE_CONVERSION_FAILED',
      },
    };
  }

  if (effectiveBuffer.length > MAX_GEMINI_IMAGE_BYTES) {
    return {
      status: 413,
      body: {
        error: 'Processed receipt photo exceeds safe upload size limits (6 MB max).',
        code: 'LIMIT_FILE_SIZE',
      },
    };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('[gemini] GEMINI_API_KEY is missing from environment');
    return {
      status: 503,
      body: {
        error: 'GEMINI_API_KEY is not configured on the server. Check environment secrets.',
        code: 'MISSING_GEMINI_API_KEY',
      },
    };
  }

  const rawCurrency =
    typeof params.currency === 'string' ? params.currency.trim().toUpperCase() : 'AED';
  const currencyHint = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : 'AED';
  const highAccuracy = Boolean(params.highAccuracy);

  const initialModel = highAccuracy ? 'gemini-helium' : 'gemini-3.5-flash-lite';
  // Cap automatic retries per bill at 1 retry on the default Flash-Lite model; never auto-escalate
  const retryBudget = { used: 0, max: highAccuracy ? 0 : 1 };

  if (activeGeminiScanCount >= MAX_CONCURRENT_GEMINI_CALLS) {
    return {
      status: 429,
      body: {
        error: 'Receipt scanner is currently handling multiple bills. Please retry in a few seconds.',
        code: 'RATE_LIMITED',
      },
    };
  }

  activeGeminiScanCount += 1;
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: GEMINI_REQUEST_TIMEOUT_MS,
      },
    });
    const base64Data = effectiveBuffer.toString('base64');
    if (base64Data.length > MAX_BASE64_LENGTH) {
      return {
        status: 413,
        body: {
          error: 'Encoded receipt photo exceeds safe payload limits.',
          code: 'LIMIT_FILE_SIZE',
        },
      };
    }

    const firstInteraction = await callGeminiWithRetry({
      ai,
      model: initialModel,
      mimeType: effectiveMime,
      base64Data,
      currencyHint,
      highAccuracy,
      retryBudget,
    });

    let outputText = extractTextFromInteraction(
      firstInteraction as unknown as InteractionLike
    );
    let validated = parseAndValidateReceiptJson(outputText);

    if (!validated.ok && retryBudget.used < retryBudget.max) {
      retryBudget.used += 1;
      console.warn(
        '[gemini] Initial Flash-Lite output failed validation, consuming 1/1 automatic retry on same model:',
        {
          model: initialModel,
          reason: validated.reason,
          interactionStatus: (firstInteraction as { status?: unknown }).status,
          outputPreview: outputText.slice(0, 300),
        }
      );

      const strictInteraction = await callGeminiWithRetry({
        ai,
        model: initialModel,
        mimeType: effectiveMime,
        base64Data,
        currencyHint,
        highAccuracy,
        strictSchemaRetry: true,
        retryBudget,
      });

      outputText = extractTextFromInteraction(
        strictInteraction as unknown as InteractionLike
      );
      validated = parseAndValidateReceiptJson(outputText);
    }

    if (!validated.ok) {
      console.error('[gemini] Receipt output empty or incomplete after allowed attempts:', {
        model: initialModel,
        retriesUsed: retryBudget.used,
        reason: validated.reason,
        outputPreview: outputText.slice(0, 400),
      });
      return {
        status: 422,
        body: {
          error: highAccuracy
            ? `Stronger model (${initialModel}) returned incomplete receipt data (${validated.reason}). Use Enter Manually — your uploaded photo stays attached.`
            : `Flash-Lite (${initialModel}) could not read a complete receipt (${validated.reason}). Click "Retry with stronger model" or use Enter Manually — your uploaded photo stays attached.`,
          code: outputText ? 'GEMINI_INCOMPLETE_OUTPUT' : 'EMPTY_MODEL_OUTPUT',
          model: initialModel,
        },
      };
    }

    const parsedRaw = validated.data;
    const rawBreakdown =
      parsedRaw.paymentBreakdown && typeof parsedRaw.paymentBreakdown === 'object'
        ? (parsedRaw.paymentBreakdown as Record<string, unknown>)
        : {};

    const rawItems = Array.isArray(parsedRaw.lineItems)
      ? parsedRaw.lineItems.slice(0, MAX_EXTRACTED_LINE_ITEMS)
      : [];
    const lineItems = rawItems
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const cleanName =
          toNullableString(item.cleanName, 120) ||
          toNullableString(item.rawName, 120) ||
          'Receipt Item';
        const rawName = toNullableString(item.rawName, 120) || cleanName.toUpperCase();

        return {
          rawName,
          cleanName,
          quantity: toNullableNumber(item.quantity),
          unitPrice: toNullableNumber(item.unitPrice),
          lineTotal: toNullableNumber(item.lineTotal),
          suggestedCategory: sanitizeCategory(item.suggestedCategory),
          suggestedSubType: sanitizeSubType(item.suggestedSubType),
        };
      });

    const resolvedCurrency =
      toNullableString(parsedRaw.currency, 8)?.toUpperCase() || currencyHint;
    const taxInclusive =
      typeof parsedRaw.taxInclusive === 'boolean'
        ? parsedRaw.taxInclusive
        : resolvedCurrency === 'AED';

    return {
      status: 200,
      body: {
        merchant: toNullableString(parsedRaw.merchant, 120),
        purchaseDate: sanitizePurchaseDate(parsedRaw.purchaseDate),
        currency: resolvedCurrency,
        paymentMethod: sanitizePaymentMethod(parsedRaw.paymentMethod),
        paymentBreakdown: {
          cashAmount: toNullableNumber(rawBreakdown.cashAmount),
          cardAmount: toNullableNumber(rawBreakdown.cardAmount),
        },
        subtotal: toNullableNumber(parsedRaw.subtotal),
        tax: toNullableNumber(parsedRaw.tax),
        taxInclusive,
        total: toNullableNumber(parsedRaw.total),
        lineItems,
        modelUsed: initialModel,
      },
    };
  } catch (err) {
    const info = getErrorInfo(err);
    console.error('[gemini] /api/receipts/parse unhandled error:', {
      model: initialModel,
      effectiveMime,
      fileSize: buffer.length,
      status: info.status,
      code: info.code,
      message: info.message,
      body: info.body,
      stack: err instanceof Error ? err.stack : undefined,
    });

    if (err instanceof ResourceLimitError) {
      return {
        status: err.status,
        body: {
          error: sanitizeServerMessage(err.message),
          code: err.code,
          model: initialModel,
        },
      };
    }

    const safeMsg = sanitizeServerMessage(info.message);
    const upstreamStatus = info.status;

    if (upstreamStatus === 429) {
      return {
        status: 429,
        body: {
          error: `Gemini rate limit reached on ${initialModel}: ${safeMsg}`,
          code: info.code || 'RESOURCE_EXHAUSTED',
          model: initialModel,
        },
      };
    }
    if (upstreamStatus === 400 || upstreamStatus === 403 || upstreamStatus === 404) {
      return {
        status: upstreamStatus,
        body: {
          error: `Gemini (${initialModel}) returned ${upstreamStatus}: ${safeMsg}`,
          code: info.code || `UPSTREAM_${upstreamStatus}`,
          model: initialModel,
        },
      };
    }

    return {
      status: 502,
      body: {
        error: `Receipt parser failed on ${initialModel}${upstreamStatus ? ` (upstream ${upstreamStatus})` : ''}: ${safeMsg}`,
        code: info.code || 'GEMINI_PARSE_FAILED',
        model: initialModel,
      },
    };
  } finally {
    activeGeminiScanCount = Math.max(0, activeGeminiScanCount - 1);
  }
}
