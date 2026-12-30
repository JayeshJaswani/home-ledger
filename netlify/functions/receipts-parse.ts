import {
  MAX_UPLOAD_BYTES,
  parseReceiptBufferCore,
  sanitizeServerMessage,
  verifyFirebaseBearerToken,
} from '../../server/receiptParseCore';

const MAX_MULTIPART_REQUEST_BYTES = MAX_UPLOAD_BYTES + 256 * 1024;
const MAX_AUTH_HEADER_LENGTH = 16 * 1024;
const MAX_CONTENT_TYPE_LENGTH = 512;
const AUTH_TIMEOUT_MS = 10_000;
const FORM_READ_TIMEOUT_MS = 15_000;
const PARSE_EXECUTION_TIMEOUT_MS = 25_000;

const RATE_LIMIT_WINDOW_MS = 60_000;
const IP_RATE_LIMIT_MAX = 30;
const USER_RATE_LIMIT_MAX = 25;
const MAX_RATE_LIMIT_KEYS = 2000;

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const ipRateBuckets = new Map<string, RateLimitBucket>();
const userRateBuckets = new Map<string, RateLimitBucket>();

function checkSlidingWindowLimit(
  store: Map<string, RateLimitBucket>,
  key: string,
  limit: number,
  now: number
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  // Evict expired entries and cap map growth to prevent unbounded memory allocation
  if (store.size >= MAX_RATE_LIMIT_KEYS) {
    for (const [entryKey, bucket] of store.entries()) {
      if (bucket.resetAt <= now) {
        store.delete(entryKey);
      }
    }
    while (store.size >= MAX_RATE_LIMIT_KEYS) {
      const oldestKey = store.keys().next().value;
      if (oldestKey === undefined) break;
      store.delete(oldestKey);
    }
  }

  const existing = store.get(key);
  if (!existing || existing.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true };
  }

  if (existing.count >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true };
}

function getClientIp(req: Request): string {
  const nfIp = req.headers.get('x-nf-client-connection-ip')?.trim();
  if (nfIp) return nfIp.slice(0, 64);

  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }

  return 'unknown-ip';
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: extraHeaders ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS,
  });
}

class RequestLimitError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'RequestLimitError';
    this.status = status;
    this.code = code;
  }
}

async function runWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  code: string,
  message: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new RequestLimitError(504, code, message));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function readBoundedRequestBytes(
  req: Request,
  maxBytes: number,
  timeoutMs: number
): Promise<Uint8Array<ArrayBuffer>> {
  if (!req.body) {
    throw new RequestLimitError(
      400,
      'NO_FILE',
      'No request body was received by the server.'
    );
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel('Request body read timeout').catch(() => {});
  }, timeoutMs);

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (timedOut) {
        throw new RequestLimitError(
          408,
          'REQUEST_TIMEOUT',
          'Timed out reading the uploaded receipt photo.'
        );
      }
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel('Request body exceeded size limit').catch(() => {});
        throw new RequestLimitError(
          413,
          'LIMIT_FILE_SIZE',
          'That photo is larger than 8 MB. Please choose a smaller JPEG, PNG, WEBP, HEIC, or TIFF image.'
        );
      }
      chunks.push(value);
    }

    const mergedBuffer = new ArrayBuffer(totalBytes);
    const merged = new Uint8Array(mergedBuffer);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  } finally {
    clearTimeout(timer);
    chunks.length = 0;
    try {
      reader.releaseLock();
    } catch {
      // Ignore if stream already closed/canceled
    }
  }
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }

  if (req.method !== 'POST') {
    return jsonResponse(405, {
      error: `Method ${req.method} is not allowed on /api/receipts/parse. Use POST.`,
      code: 'METHOD_NOT_ALLOWED',
    });
  }

  try {
    const now = Date.now();
    const clientIp = getClientIp(req);
    const ipLimit = checkSlidingWindowLimit(ipRateBuckets, clientIp, IP_RATE_LIMIT_MAX, now);
    if (ipLimit.allowed === false) {
      return jsonResponse(
        429,
        {
          error: 'Too many receipt scan requests. Please wait a minute and try again.',
          code: 'RATE_LIMITED',
        },
        { 'Retry-After': String(ipLimit.retryAfterSec) }
      );
    }

    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.length > MAX_AUTH_HEADER_LENGTH) {
      return jsonResponse(401, {
        error: 'Invalid authorization header.',
        code: 'INVALID_AUTH_HEADER',
      });
    }

    const contentType = req.headers.get('content-type') || '';
    if (
      contentType.length > MAX_CONTENT_TYPE_LENGTH ||
      !contentType.toLowerCase().includes('multipart/form-data')
    ) {
      return jsonResponse(400, {
        error: 'Expected a multipart/form-data upload containing a receipt image.',
        code: 'MULTIPART_PARSE_ERROR',
      });
    }

    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_REQUEST_BYTES) {
        return jsonResponse(413, {
          error:
            'That photo is larger than 8 MB. Please choose a smaller JPEG, PNG, WEBP, HEIC, or TIFF image.',
          code: 'LIMIT_FILE_SIZE',
        });
      }
    }

    const authResult = await runWithTimeout(
      verifyFirebaseBearerToken(authHeader),
      AUTH_TIMEOUT_MS,
      'AUTH_TIMEOUT',
      'Timed out verifying your Google sign-in session. Please retry.'
    );
    if (authResult.ok === false) {
      return jsonResponse(authResult.status, {
        error: authResult.error,
        code: authResult.code,
      });
    }

    const userLimit = checkSlidingWindowLimit(
      userRateBuckets,
      authResult.uid,
      USER_RATE_LIMIT_MAX,
      Date.now()
    );
    if (userLimit.allowed === false) {
      return jsonResponse(
        429,
        {
          error: 'Too many receipt scan requests for this account. Please wait a minute and try again.',
          code: 'RATE_LIMITED',
        },
        { 'Retry-After': String(userLimit.retryAfterSec) }
      );
    }

    const boundedBody = await readBoundedRequestBytes(
      req,
      MAX_MULTIPART_REQUEST_BYTES,
      FORM_READ_TIMEOUT_MS
    );

    let formData: FormData;
    try {
      formData = await runWithTimeout(
        new Response(boundedBody, {
          headers: { 'Content-Type': contentType },
        }).formData(),
        FORM_READ_TIMEOUT_MS,
        'FORM_PARSE_TIMEOUT',
        'Timed out parsing the uploaded receipt form data.'
      );
    } catch (formErr) {
      if (formErr instanceof RequestLimitError) {
        return jsonResponse(formErr.status, {
          error: formErr.message,
          code: formErr.code,
        });
      }
      console.error('[netlify/receipts-parse] Failed to parse multipart form data:', formErr);
      return jsonResponse(400, {
        error: `Could not read uploaded form data: ${sanitizeServerMessage(
          formErr instanceof Error ? formErr.message : String(formErr)
        )}`,
        code: 'MULTIPART_PARSE_ERROR',
      });
    }

    const imageEntry = formData.get('image');
    if (!imageEntry || typeof imageEntry === 'string') {
      return jsonResponse(400, {
        error:
          'No image file was received by the server. Please select a JPEG, PNG, WEBP, HEIC/HEIF, or TIFF photo.',
        code: 'NO_FILE',
      });
    }

    if (imageEntry.size > MAX_UPLOAD_BYTES) {
      return jsonResponse(413, {
        error:
          'That photo is larger than 8 MB. Please choose a smaller JPEG, PNG, WEBP, HEIC, or TIFF image.',
        code: 'LIMIT_FILE_SIZE',
      });
    }

    const rawBuffer = Buffer.from(await imageEntry.arrayBuffer());
    const currencyEntry = formData.get('currency');
    const highAccuracyEntry = formData.get('highAccuracy');
    const highAccuracy = highAccuracyEntry === 'true' || highAccuracyEntry === '1';

    const result = await runWithTimeout(
      parseReceiptBufferCore({
        buffer: rawBuffer,
        mimetype: imageEntry.type,
        originalname:
          'name' in imageEntry && typeof imageEntry.name === 'string'
            ? imageEntry.name
            : 'receipt.jpg',
        currency: typeof currencyEntry === 'string' ? currencyEntry : 'AED',
        highAccuracy,
      }),
      PARSE_EXECUTION_TIMEOUT_MS,
      'SCANNER_TIMEOUT',
      'Receipt parsing timed out on the server. Tap Retry or use Enter Manually.'
    );

    return jsonResponse(result.status, result.body);
  } catch (err) {
    if (err instanceof RequestLimitError) {
      return jsonResponse(err.status, {
        error: err.message,
        code: err.code,
      });
    }
    console.error('[netlify/receipts-parse] Unhandled error:', err);
    return jsonResponse(500, {
      error: sanitizeServerMessage(
        err instanceof Error ? err.message : 'Unexpected server error reading receipt.'
      ),
      code: 'NETLIFY_PARSER_ERROR',
    });
  }
}
