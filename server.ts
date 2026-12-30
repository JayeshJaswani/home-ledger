import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import http from 'http';
import { isIP } from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import {
  buildServerReceiptStoragePath,
  firebaseProjectId,
  firebaseServerConfig,
  firebaseStorageBucket,
  getErrorInfo,
  isValidServerReceiptStoragePath,
  MAX_UPLOAD_BYTES,
  parseReceiptBufferCore,
  sanitizeServerMessage,
  verifyFirebaseBearerToken,
} from './server/receiptParseCore';

export { buildServerReceiptStoragePath, isValidServerReceiptStoragePath };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: 10,
    fieldSize: 64 * 1024,
  },
});

async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authResult = await verifyFirebaseBearerToken(req.headers.authorization);
  if (authResult.ok === false) {
    res.status(authResult.status).json({
      error: authResult.error,
      code: authResult.code,
    });
    return;
  }

  res.locals.firebaseUid = authResult.uid;
  res.locals.firebaseProjectId = authResult.projectId;
  next();
}

function getValidatedClientIpKey(req: Request): string {
  const candidates = [req.ip, req.socket.remoteAddress];
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const normalized = candidate.trim().replace(/^::ffff:/i, '');
      if (isIP(normalized) !== 0) {
        return normalized;
      }
    }
  }
  return 'unknown-client';
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  httpServer.headersTimeout = 20_000;
  httpServer.requestTimeout = 60_000;
  // Trust only local/private reverse-proxy hops (never arbitrary external X-Forwarded-For headers)
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');

  const apiRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: getValidatedClientIpKey,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
        code: 'RATE_LIMITED',
      });
    },
  });

  const receiptParseRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: getValidatedClientIpKey,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        error: 'Too many receipt scan requests. Please wait a minute and try again.',
        code: 'RATE_LIMITED',
      });
    },
  });

  const receiptParseUserRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 25,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req: Request, res: Response) =>
      typeof res.locals.firebaseUid === 'string' && res.locals.firebaseUid.length > 0
        ? `uid:${res.locals.firebaseUid}`
        : getValidatedClientIpKey(req),
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        error: 'Too many receipt scan requests for this account. Please wait a minute and try again.',
        code: 'RATE_LIMITED',
      });
    },
  });

  const spaFallbackRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 240,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: getValidatedClientIpKey,
  });

  app.use('/api', apiRateLimiter, (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  let cachedStorageCheck: {
    bucket: string;
    available: boolean | null;
    checkedAt: number;
  } | null = null;

  async function checkStorageBucketReachable(
    bucketName: string | null
  ): Promise<boolean | null> {
    if (!bucketName) return false;
    const now = Date.now();
    if (
      cachedStorageCheck &&
      cachedStorageCheck.bucket === bucketName &&
      now - cachedStorageCheck.checkedAt < 60_000
    ) {
      return cachedStorageCheck.available;
    }

    let available: boolean | null = null;
    try {
      const resp = await fetch(
        `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucketName)}/o?maxResults=1`,
        {
          method: 'GET',
          signal: AbortSignal.timeout(2500),
        }
      );
      if (resp.status === 404) {
        available = false;
      } else if (resp.ok || resp.status === 401 || resp.status === 403) {
        available = true;
      }
    } catch {
      available = null;
    }

    cachedStorageCheck = { bucket: bucketName, available, checkedAt: now };
    return available;
  }

  app.get('/api/health', async (_req: Request, res: Response) => {
    const storageBucketAvailable = await checkStorageBucketReachable(firebaseStorageBucket);
    res.json({
      ok: true,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
      hasFirebaseProject: Boolean(firebaseProjectId),
      firebaseProjectId,
      hasStorageBucket: Boolean(firebaseStorageBucket),
      storageBucket: firebaseStorageBucket,
      storageBucketAvailable,
      firebaseConfigSource: firebaseServerConfig.source,
    });
  });

  app.post(
    '/api/receipts/parse',
    receiptParseRateLimiter,
    requireFirebaseAuth,
    receiptParseUserRateLimiter,
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('image')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          console.error('[upload] MulterError:', {
            code: err.code,
            field: err.field,
            message: err.message,
          });
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              error:
                'That photo is larger than 8 MB. Please choose a smaller JPEG, PNG, WEBP, HEIC, or TIFF image.',
              code: err.code,
            });
            return;
          }
          res.status(400).json({
            error: `Upload failed (${err.code}): ${sanitizeServerMessage(err.message)}`,
            code: err.code,
          });
          return;
        }
        if (err) {
          console.error('[upload] Unexpected multipart error:', err);
          res.status(400).json({
            error: `Could not read uploaded form data: ${sanitizeServerMessage(
              err instanceof Error ? err.message : String(err)
            )}`,
            code: 'MULTIPART_PARSE_ERROR',
          });
          return;
        }
        next();
      });
    },
    async (req: Request, res: Response) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({
          error:
            'No image file was received by the server. Please select a JPEG, PNG, WEBP, HEIC/HEIF, or TIFF photo.',
          code: 'NO_FILE',
        });
        return;
      }

      const highAccuracy =
        req.body?.highAccuracy === true ||
        req.body?.highAccuracy === 'true' ||
        req.body?.highAccuracy === '1';
      const currency =
        typeof req.body?.currency === 'string' ? req.body.currency : 'AED';

      try {
        const callerUid =
          typeof res.locals.firebaseUid === 'string' ? res.locals.firebaseUid : '';
        const result = await parseReceiptBufferCore({
          callerUid,
          buffer: file.buffer,
          mimetype: file.mimetype,
          originalname: file.originalname,
          currency,
          highAccuracy,
        });
        if (!res.headersSent) {
          res.status(result.status).json(result.body);
        }
      } catch (err) {
        if (res.headersSent) {
          console.error('[gemini] Error occurred after headers sent:', err);
          return;
        }
        const info = getErrorInfo(err);
        res.status(500).json({
          error: sanitizeServerMessage(
            info.message || 'Unexpected receipt parser error.'
          ),
          code: info.code || 'PARSER_UNEXPECTED_ERROR',
        });
      }
    }
  );

  // Guarantee unknown /api/* routes and /api errors always return structured JSON (never Vite/SPA HTML or empty 200)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      error: 'API route not found.',
      code: 'API_NOT_FOUND',
    });
  });

  app.use(
    '/api',
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (res.headersSent) return;
      const info = getErrorInfo(err);
      const status =
        typeof info.status === 'number' && info.status >= 400 && info.status < 600
          ? info.status
          : 500;
      console.error('[api] Unhandled Express middleware error:', {
        status,
        code: info.code,
        message: info.message,
      });
      res.status(status).json({
        error: sanitizeServerMessage(info.message || 'Internal server error.'),
        code: info.code || 'API_INTERNAL_ERROR',
      });
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
      },
      ...(disableHmr
        ? {
            plugins: [
              {
                name: 'noop-hmr-client-connect',
                transform(code, id) {
                  if (id.includes('/vite/dist/client/client.mjs')) {
                    return code.replace(
                      'transport.connect(createHMRHandler(handleMessage));',
                      '// HMR disabled: WebSocket connection skipped'
                    );
                  }
                },
              },
            ],
          }
        : {}),
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, spaFallbackRateLimiter, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Home Ledger server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Home Ledger server:', err);
  process.exit(1);
});
