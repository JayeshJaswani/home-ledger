import {
  MAX_UPLOAD_BYTES,
  parseReceiptBufferCore,
  sanitizeServerMessage,
  verifyFirebaseBearerToken,
} from '../../server/receiptParseCore';

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: JSON_HEADERS,
  });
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
    const authResult = await verifyFirebaseBearerToken(req.headers.get('authorization'));
    if (authResult.ok === false) {
      return jsonResponse(authResult.status, {
        error: authResult.error,
        code: authResult.code,
      });
    }

    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      // Allow modest multipart boundary overhead above MAX_UPLOAD_BYTES
      if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES + 256 * 1024) {
        return jsonResponse(413, {
          error:
            'That photo is larger than 8 MB. Please choose a smaller JPEG, PNG, WEBP, HEIC, or TIFF image.',
          code: 'LIMIT_FILE_SIZE',
        });
      }
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch (formErr) {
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
    const highAccuracy =
      highAccuracyEntry === 'true' || highAccuracyEntry === '1';

    const result = await parseReceiptBufferCore({
      buffer: rawBuffer,
      mimetype: imageEntry.type,
      originalname: 'name' in imageEntry && typeof imageEntry.name === 'string' ? imageEntry.name : 'receipt.jpg',
      currency: typeof currencyEntry === 'string' ? currencyEntry : 'AED',
      highAccuracy,
    });

    return jsonResponse(result.status, result.body);
  } catch (err) {
    console.error('[netlify/receipts-parse] Unhandled error:', err);
    return jsonResponse(500, {
      error: sanitizeServerMessage(
        err instanceof Error ? err.message : 'Unexpected server error reading receipt.'
      ),
      code: 'NETLIFY_PARSER_ERROR',
    });
  }
}
