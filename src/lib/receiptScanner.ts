import { auth, firebaseConfigStatus, firebaseInitError } from './firebase';
import {
  CATEGORY_TAXONOMY,
  CategoryName,
  ItemAlias,
  LineItem,
  ParsedReceiptResponse,
  PaymentMethod,
  Receipt,
  SubTypeName,
} from '../types/ledger';
import {
  findMatchingItemAlias,
  fromFils,
  roundCurrency,
  toFils,
} from '../utils/ledgerCalculations';

export {
  MAX_CONVERTED_RECEIPT_BYTES as MAX_RECEIPT_IMAGE_BYTES,
  RECEIPT_FILE_ACCEPT,
  prepareReceiptImageFile,
  validateReceiptImageFile,
  type PreparedReceiptImage,
} from './imageConversion';

export const PARSE_TIMEOUT_MS = 45_000;

export class ReceiptScanError extends Error {
  status: number;
  code?: string;
  serverMessage: string;

  constructor(params: { status: number; code?: string; serverMessage: string }) {
    const label = params.status > 0 ? `HTTP ${params.status}` : 'Network Error';
    super(`${label}: ${params.serverMessage}`);
    this.name = 'ReceiptScanError';
    this.status = params.status;
    this.code = params.code;
    this.serverMessage = params.serverMessage;
  }
}

export type ScanErrorCategory = 'auth' | 'config' | 'retryable';

export function classifyScanError(
  status?: number,
  code?: string
): ScanErrorCategory {
  const normalizedCode = (code ?? '').toUpperCase();
  if (
    normalizedCode === 'AUTH_NOT_CONFIGURED' ||
    normalizedCode === 'FIREBASE_PROJECT_NOT_FOUND' ||
    normalizedCode === 'MISSING_GEMINI_API_KEY' ||
    normalizedCode === 'CLIENT_FIREBASE_INVALID' ||
    normalizedCode === 'VERIFY_ERROR' ||
    normalizedCode === 'STORAGE/INVALID-CONFIG' ||
    normalizedCode === 'STORAGE/MISSING-BUCKET' ||
    normalizedCode === 'STORAGE/BUCKET-NOT-FOUND' ||
    normalizedCode === 'STORAGE/PROJECT-NOT-FOUND' ||
    normalizedCode === 'STORAGE/UNAUTHORIZED'
  ) {
    return 'config';
  }
  if (
    status === 401 ||
    status === 403 ||
    normalizedCode === 'CLIENT_NOT_SIGNED_IN' ||
    normalizedCode === 'MISSING_BEARER_TOKEN' ||
    normalizedCode === 'EMPTY_BEARER_TOKEN' ||
    normalizedCode === 'EMAIL_NOT_VERIFIED' ||
    normalizedCode === 'FIREBASE_PROJECT_MISMATCH' ||
    normalizedCode === 'TOKEN_FETCH_FAILED' ||
    normalizedCode === 'STORAGE/UNAUTHENTICATED' ||
    normalizedCode.startsWith('AUTH/')
  ) {
    return 'auth';
  }
  return 'retryable';
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

async function sendParseRequest(params: {
  file: File;
  currency: string;
  highAccuracy: boolean;
  token: string;
  signal: AbortSignal;
}): Promise<Response> {
  const formData = new FormData();
  formData.append('image', params.file);
  formData.append('currency', params.currency);
  formData.append('highAccuracy', String(params.highAccuracy));

  return fetch('/api/receipts/parse', {
    method: 'POST',
    credentials: isPreviewRunAppHost() ? 'include' : 'same-origin',
    headers: {
      Authorization: `Bearer ${params.token}`,
      Accept: 'application/json',
    },
    body: formData,
    signal: params.signal,
  });
}

function isPreviewRunAppHost(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.toLowerCase().endsWith('.run.app');
}

function extractPlainTextFromHtmlDocument(body: string): {
  title: string;
  bodyText: string;
} {
  const bounded = body.slice(0, 32_768);
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(bounded, 'text/html');
    const title = (doc.title || '').replace(/\s+/g, ' ').trim();
    const inertNodes = doc.querySelectorAll('script, style, noscript, template');
    for (let i = 0; i < inertNodes.length; i += 1) {
      inertNodes[i].remove();
    }
    const bodyText = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
    return { title, bodyText };
  }

  // Non-DOM fallback: extract <title> using index lookups without HTML-filtering regexes
  const lower = bounded.toLowerCase();
  const titleStart = lower.indexOf('<title>');
  const titleEnd = titleStart !== -1 ? lower.indexOf('</title>', titleStart + 7) : -1;
  const title =
    titleStart !== -1 && titleEnd !== -1
      ? bounded.slice(titleStart + 7, titleEnd).replace(/\s+/g, ' ').trim()
      : '';
  return { title, bodyText: '' };
}

function isCookieCheckHtml(body: string): boolean {
  if (!isPreviewRunAppHost()) return false;
  const { title } = extractPlainTextFromHtmlDocument(body);
  return title.toLowerCase() === 'cookie check';
}

function extractHtmlErrorSummary(body: string): string {
  const { title, bodyText } = extractPlainTextFromHtmlDocument(body);
  if (title && bodyText && !bodyText.toLowerCase().startsWith(title.toLowerCase())) {
    return `${title} — ${bodyText}`.slice(0, 200);
  }
  return (bodyText || title || '').slice(0, 200);
}

function looksLikeHtmlResponse(contentType: string | null, body: string): boolean {
  if (contentType && contentType.toLowerCase().includes('text/html')) {
    return true;
  }
  const trimmed = body.trimStart().toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html');
}

async function tryRefreshPreviewCookie(signal: AbortSignal): Promise<boolean> {
  if (!isPreviewRunAppHost()) return false;
  try {
    const res = await fetch(`/api/health?cookieRefresh=${Date.now()}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    });
    const ct = res.headers.get('content-type');
    if (res.ok && (!ct || ct.toLowerCase().includes('application/json'))) {
      await res.json();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function parseReceiptImageFile(params: {
  file: File;
  currency?: string;
  highAccuracy?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<ParsedReceiptResponse> {
  if (!firebaseConfigStatus.isValid || firebaseInitError || !auth) {
    const err = new ReceiptScanError({
      status: 503,
      code: 'CLIENT_FIREBASE_INVALID',
      serverMessage:
        firebaseInitError ||
        firebaseConfigStatus.errorMessage ||
        'Firebase client configuration is missing or invalid.',
    });
    console.error('[scanner] Client Firebase invalid:', err);
    throw err;
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    const err = new ReceiptScanError({
      status: 401,
      code: 'CLIENT_NOT_SIGNED_IN',
      serverMessage: 'Please sign in with Google before scanning a receipt.',
    });
    console.error('[scanner] User not signed in:', err);
    throw err;
  }

  if (params.signal?.aborted) {
    throw new ReceiptScanError({
      status: 0,
      code: 'REQUEST_ABORTED',
      serverMessage: 'Receipt parsing was canceled.',
    });
  }

  const currency = params.currency ?? 'AED';
  const highAccuracy = Boolean(params.highAccuracy);
  const timeoutMs = params.timeoutMs ?? PARSE_TIMEOUT_MS;

  const controller = new AbortController();
  let timedOut = false;
  let externallyAborted = false;

  const onExternalAbort = () => {
    if (controller.signal.aborted) return;
    externallyAborted = true;
    controller.abort();
  };
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timeoutId = setTimeout(() => {
    if (controller.signal.aborted) return;
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    let token: string;
    try {
      token = await raceWithAbort(currentUser.getIdToken(), controller.signal);
    } catch (tokenErr) {
      if (timedOut) {
        const timeoutErr = new ReceiptScanError({
          status: 408,
          code: 'REQUEST_TIMEOUT',
          serverMessage: `Receipt parsing timed out after ${Math.round(timeoutMs / 1000)} seconds while verifying your sign-in session.`,
        });
        console.error('[scanner] Token fetch timed out:', { tokenErr, timeoutErr });
        throw timeoutErr;
      }
      if (externallyAborted || params.signal?.aborted) {
        throw new ReceiptScanError({
          status: 0,
          code: 'REQUEST_ABORTED',
          serverMessage: 'Receipt parsing was canceled.',
        });
      }

      const code =
        tokenErr &&
        typeof tokenErr === 'object' &&
        typeof (tokenErr as { code?: unknown }).code === 'string'
          ? (tokenErr as { code: string }).code
          : 'TOKEN_FETCH_FAILED';
      const scanErr = new ReceiptScanError({
        status: 401,
        code,
        serverMessage:
          tokenErr instanceof Error
            ? `Could not get your Google sign-in token (${code}): ${tokenErr.message}. Try signing in again.`
            : 'Could not refresh your Google sign-in session. Please sign in again.',
      });
      console.error('[scanner] Token fetch failed:', { code, tokenErr, scanErr });
      throw scanErr;
    }

    const executeRequestAndRead = async (authToken: string) => {
      let resp = await sendParseRequest({
        file: params.file,
        currency,
        highAccuracy,
        token: authToken,
        signal: controller.signal,
      });

      if (resp.status === 401 && !controller.signal.aborted) {
        try {
          const refreshedToken = await raceWithAbort(
            currentUser.getIdToken(true),
            controller.signal
          );
          token = refreshedToken;
          resp = await sendParseRequest({
            file: params.file,
            currency,
            highAccuracy,
            token: refreshedToken,
            signal: controller.signal,
          });
        } catch (refreshErr) {
          console.warn('[scanner] Force token refresh retry skipped/failed:', refreshErr);
        }
      }

      const bodyText = await raceWithAbort(resp.text(), controller.signal);
      return { resp, bodyText };
    };

    const parseJsonSafely = (text: string): unknown => {
      if (!text) return null;
      const trimmed = text.trim();
      if (!trimmed) return null;
      try {
        return JSON.parse(trimmed);
      } catch {
        const fenceStripped = trimmed
          .replace(/```(?:json|JSON)?\s*/g, '')
          .replace(/```/g, '')
          .trim();
        try {
          return JSON.parse(fenceStripped);
        } catch {
          return null;
        }
      }
    };

    let response: Response;
    let rawBody: string;
    try {
      const firstAttempt = await executeRequestAndRead(token);
      response = firstAttempt.resp;
      rawBody = firstAttempt.bodyText;

      // If the preview host returned a Cookie check HTML interstitial, try a lightweight health ping + 1 retry
      if (
        looksLikeHtmlResponse(response.headers.get('content-type'), rawBody) &&
        isCookieCheckHtml(rawBody) &&
        !controller.signal.aborted
      ) {
        console.warn('[scanner] Preview Cookie check page received; attempting session refresh retry');
        const recovered = await tryRefreshPreviewCookie(controller.signal);
        if (recovered && !controller.signal.aborted) {
          const retryAttempt = await executeRequestAndRead(token);
          response = retryAttempt.resp;
          rawBody = retryAttempt.bodyText;
        }
      }
    } catch (networkErr) {
      if (timedOut) {
        const timeoutErr = new ReceiptScanError({
          status: 408,
          code: 'REQUEST_TIMEOUT',
          serverMessage: `Receipt parsing timed out after ${Math.round(timeoutMs / 1000)} seconds. Tap Retry to try again.`,
        });
        console.error('[scanner] /api/receipts/parse timed out:', { networkErr, timeoutErr });
        throw timeoutErr;
      }
      if (externallyAborted || params.signal?.aborted) {
        throw new ReceiptScanError({
          status: 0,
          code: 'REQUEST_ABORTED',
          serverMessage: 'Receipt parsing was canceled.',
        });
      }

      const scanErr = new ReceiptScanError({
        status: 0,
        code: 'NETWORK_ERROR',
        serverMessage:
          networkErr instanceof Error
            ? networkErr.message
            : 'Could not reach the receipt scanner server.',
      });
      console.error('[scanner] Network error calling /api/receipts/parse:', { networkErr, scanErr });
      throw scanErr;
    }

    const payload = parseJsonSafely(rawBody);

    if (looksLikeHtmlResponse(response.headers.get('content-type'), rawBody)) {
      if (isCookieCheckHtml(rawBody)) {
        const cookieErr = new ReceiptScanError({
          status: 401,
          code: 'PREVIEW_COOKIE_CHECK',
          serverMessage:
            'The preview host intercepted the request with a browser "Cookie check" page (third-party cookies may be blocked in this embedded frame). Open the app in a new tab or allow cookies for *.run.app, then tap Retry.',
        });
        console.error('[scanner] Blocked by preview Cookie check interstitial:', {
          status: response.status,
          code: cookieErr.code,
        });
        throw cookieErr;
      }

      const htmlSummary = extractHtmlErrorSummary(rawBody);
      const statusLabel = response.statusText
        ? `${response.status} ${response.statusText}`
        : String(response.status || 502);
      const htmlErr = new ReceiptScanError({
        status: response.status || 502,
        code: 'HTML_ERROR_RESPONSE',
        serverMessage: htmlSummary
          ? `Server returned HTML (${statusLabel}) from /api/receipts/parse: ${htmlSummary}`
          : `Server returned HTML (${statusLabel}) instead of JSON from /api/receipts/parse.`,
      });
      console.error('[scanner] Unexpected HTML response from /api/receipts/parse:', {
        status: response.status,
        statusText: response.statusText,
        preview: rawBody.slice(0, 240),
      });
      throw htmlErr;
    }

    if (!response.ok) {
      const obj =
        payload && typeof payload === 'object' && !Array.isArray(payload)
          ? (payload as Record<string, unknown>)
          : null;
      const serverMessage =
        obj && typeof obj.error === 'string' && obj.error.trim().length > 0
          ? obj.error.trim()
          : rawBody.trim().slice(0, 220) ||
            response.statusText ||
            'Receipt parsing failed on the server.';
      const code = obj && typeof obj.code === 'string' ? obj.code : undefined;

      const scanErr = new ReceiptScanError({
        status: response.status,
        code,
        serverMessage,
      });
      console.error('[scanner] /api/receipts/parse error response:', {
        status: response.status,
        code,
        payload,
        scanErr,
      });
      throw scanErr;
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      const isEmpty = rawBody.trim().length === 0;
      const incompleteErr = new ReceiptScanError({
        status: 502,
        code: isEmpty ? 'SCANNER_EMPTY_RESPONSE' : 'GEMINI_INCOMPLETE_OUTPUT',
        serverMessage: isEmpty
          ? 'The receipt scanner returned an empty response before completing. Your uploaded photo is still attached — tap Retry or use Enter Manually.'
          : 'The receipt scanner returned incomplete data instead of a structured receipt. Your uploaded photo is still attached — tap Retry or use Enter Manually.',
      });
      console.error('[scanner] Unexpected non-JSON 200 payload from /api/receipts/parse:', {
        httpStatus: response.status,
        contentType: response.headers.get('content-type'),
        rawBodyPreview: rawBody.slice(0, 300),
        incompleteErr,
      });
      throw incompleteErr;
    }

    return payload as ParsedReceiptResponse;
  } finally {
    clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}

const VALID_CATEGORIES = Object.keys(CATEGORY_TAXONOMY) as CategoryName[];

function resolveCategoryAndSubType(
  cleanName: string,
  rawName: string,
  suggestedCategory: CategoryName | null,
  suggestedSubType: SubTypeName | null,
  aliases: ItemAlias[]
): {
  category: CategoryName;
  subType: SubTypeName;
  learnedFromAlias?: string;
} {
  const matchedAlias =
    findMatchingItemAlias(cleanName, aliases) ??
    findMatchingItemAlias(rawName, aliases);
  if (matchedAlias) {
    return {
      category: matchedAlias.category,
      subType: matchedAlias.subType,
      learnedFromAlias: matchedAlias.displayName,
    };
  }

  if (suggestedCategory && VALID_CATEGORIES.includes(suggestedCategory)) {
    const validSubs = CATEGORY_TAXONOMY[suggestedCategory];
    if (suggestedSubType && validSubs.includes(suggestedSubType)) {
      return { category: suggestedCategory, subType: suggestedSubType };
    }
    return { category: suggestedCategory, subType: validSubs[0] };
  }

  if (suggestedSubType) {
    for (const cat of VALID_CATEGORIES) {
      if (CATEGORY_TAXONOMY[cat].includes(suggestedSubType)) {
        return { category: cat, subType: suggestedSubType };
      }
    }
  }

  return { category: 'Groceries', subType: 'Pantry' };
}

export interface ScanDraftMissingFlags {
  merchant: boolean;
  purchaseDate: boolean;
  paymentMethod: boolean;
  total: boolean;
  missingPriceItemIds: string[];
}

export interface BuiltScanDraft {
  receipt: Receipt;
  items: LineItem[];
  learnedAliasByItemId: Record<string, string>;
  missingFields: string[];
  missingFlags: ScanDraftMissingFlags;
  modelUsed: string;
}

export function buildDraftFromParsedReceipt(params: {
  draftReceiptId: string;
  parsed: ParsedReceiptResponse;
  aliases: ItemAlias[];
  imageUrl?: string;
  imagePath?: string;
}): BuiltScanDraft {
  const { draftReceiptId, parsed, aliases, imageUrl, imagePath } = params;
  const missingFields: string[] = [];
  const missingPriceItemIds: string[] = [];

  if (!parsed.merchant) missingFields.push('Shop or Utility Name');
  if (!parsed.purchaseDate) missingFields.push('Purchase Date');
  if (parsed.paymentMethod === 'unknown') missingFields.push('Payment Method');
  if (parsed.total === null) missingFields.push('Receipt Total');

  const learnedAliasByItemId: Record<string, string> = {};

  const items: LineItem[] = parsed.lineItems.map((rawItem, idx) => {
    const cleanName = rawItem.cleanName.trim() || rawItem.rawName.trim() || `Item ${idx + 1}`;
    const rawName = rawItem.rawName.trim() || cleanName.toUpperCase();

    const qty =
      rawItem.quantity !== null && rawItem.quantity > 0 ? rawItem.quantity : 1;

    let lineFils = 0;
    let unitFils = 0;
    let priceUnreadable = false;

    if (rawItem.lineTotal !== null && rawItem.unitPrice !== null) {
      lineFils = toFils(rawItem.lineTotal);
      unitFils = toFils(rawItem.unitPrice);
    } else if (rawItem.lineTotal !== null) {
      lineFils = toFils(rawItem.lineTotal);
      unitFils = qty > 0 ? Math.round(lineFils / qty) : lineFils;
    } else if (rawItem.unitPrice !== null) {
      unitFils = toFils(rawItem.unitPrice);
      lineFils = Math.round(qty * unitFils);
    } else {
      priceUnreadable = true;
      missingFields.push(`Price for "${cleanName}"`);
    }

    if (lineFils <= 0) {
      priceUnreadable = true;
    }

    const resolved = resolveCategoryAndSubType(
      cleanName,
      rawName,
      rawItem.suggestedCategory,
      rawItem.suggestedSubType,
      aliases
    );

    const id = `li-scan-${Date.now().toString(36)}-${idx}`;
    if (resolved.learnedFromAlias) {
      learnedAliasByItemId[id] = resolved.learnedFromAlias;
    }
    if (priceUnreadable) {
      missingPriceItemIds.push(id);
    }

    return {
      id,
      receiptId: draftReceiptId,
      rawName,
      cleanName,
      quantity: qty,
      unitPrice: fromFils(unitFils),
      lineTotal: fromFils(lineFils),
      category: resolved.category,
      subType: resolved.subType,
    };
  });

  if (items.length === 0) {
    missingFields.push('Line Items');
  }

  const lineItemsSumFils = items.reduce((sum, it) => sum + toFils(it.lineTotal), 0);
  const taxFils = parsed.tax !== null ? toFils(parsed.tax) : 0;
  const parsedCurrency = (parsed.currency || 'AED').toUpperCase();
  const taxInclusive =
    typeof parsed.taxInclusive === 'boolean'
      ? parsed.taxInclusive
      : parsedCurrency === 'AED';
  const subtotalFils =
    parsed.subtotal !== null ? toFils(parsed.subtotal) : lineItemsSumFils;
  const totalFils =
    parsed.total !== null
      ? toFils(parsed.total)
      : taxInclusive
        ? lineItemsSumFils
        : subtotalFils + taxFils;

  const paymentMethod: PaymentMethod = parsed.paymentMethod ?? 'unknown';
  let cashAmount = 0;
  let cardAmount = 0;

  if (paymentMethod === 'cash') {
    cashAmount =
      parsed.paymentBreakdown.cashAmount !== null
        ? roundCurrency(parsed.paymentBreakdown.cashAmount)
        : fromFils(totalFils);
  } else if (paymentMethod === 'card') {
    cardAmount =
      parsed.paymentBreakdown.cardAmount !== null
        ? roundCurrency(parsed.paymentBreakdown.cardAmount)
        : fromFils(totalFils);
  } else if (paymentMethod === 'split') {
    cashAmount =
      parsed.paymentBreakdown.cashAmount !== null
        ? roundCurrency(parsed.paymentBreakdown.cashAmount)
        : 0;
    cardAmount =
      parsed.paymentBreakdown.cardAmount !== null
        ? roundCurrency(parsed.paymentBreakdown.cardAmount)
        : 0;
  } else {
    cardAmount = fromFils(totalFils);
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  const receipt: Receipt = {
    id: draftReceiptId,
    merchant: parsed.merchant ?? '',
    purchaseDate: `${parsed.purchaseDate ?? todayIso}T12:00:00`,
    currency: 'AED',
    paymentMethod,
    paymentBreakdown: {
      cashAmount,
      cardAmount,
    },
    subtotal: fromFils(subtotalFils),
    tax: fromFils(taxFils),
    taxInclusive,
    total: fromFils(totalFils),
    notes: '',
    ...(imageUrl ? { imageUrl } : {}),
    ...(imagePath ? { imagePath } : {}),
  };

  return {
    receipt,
    items,
    learnedAliasByItemId,
    missingFields,
    missingFlags: {
      merchant: !parsed.merchant || parsed.merchant.trim().length < 2,
      purchaseDate: !parsed.purchaseDate,
      paymentMethod: paymentMethod === 'unknown',
      total: parsed.total === null || totalFils <= 0,
      missingPriceItemIds,
    },
    modelUsed: parsed.modelUsed ?? 'gemini-3.5-flash-lite',
  };
}
