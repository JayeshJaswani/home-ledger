import {
  getDownloadURL,
  getStorage,
  ref,
  uploadBytesResumable,
  type UploadTask,
} from 'firebase/storage';
import { app, auth } from './firebase';
import {
  firebaseConfigStatus,
  normalizeStorageBucketName,
  resolvedFirebaseConfig,
} from './firebaseConfig';

export const STORAGE_UPLOAD_TIMEOUT_MS = 45_000;

export interface ReceiptPhotoAttachment {
  imageUrl?: string;
  imagePath?: string;
  localPreviewUrl: string;
  storedInCloud: boolean;
  fallbackReason?: string;
  errorCode?: string;
}

export class StorageUploadError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'StorageUploadError';
    this.code = code;
  }
}

export function getActiveStorageBucket(): string {
  return normalizeStorageBucketName(resolvedFirebaseConfig.storageBucket || '');
}

export function getActiveStorageBucketUrl(): string {
  const bucket = getActiveStorageBucket();
  return bucket ? `gs://${bucket}` : '';
}

export function sanitizeStorageSegment(value: string, fallback: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || fallback;
}

export function buildReceiptStoragePath(params: {
  uid: string;
  draftReceiptId: string;
  extension: string;
  timestamp?: number;
}): string {
  const safeUid = sanitizeStorageSegment(params.uid, 'user');
  const safeDraftId = sanitizeStorageSegment(params.draftReceiptId, 'draft');
  const safeExt = params.extension.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'jpg';
  const ts = params.timestamp ?? Date.now();
  return `users/${safeUid}/receipts/${safeDraftId}/receipt-${ts}.${safeExt}`;
}

function getFileExtension(file: File): string {
  const mime = file.type.toLowerCase();
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function extractFirebaseErrorCode(err: unknown): string {
  if (
    err &&
    typeof err === 'object' &&
    typeof (err as { code?: unknown }).code === 'string'
  ) {
    return (err as { code: string }).code;
  }
  return '';
}

function extractFirebaseServerResponse(err: unknown): string {
  if (err && typeof err === 'object') {
    const customData = (err as { customData?: unknown }).customData;
    if (
      customData &&
      typeof customData === 'object' &&
      typeof (customData as { serverResponse?: unknown }).serverResponse === 'string'
    ) {
      return (customData as { serverResponse: string }).serverResponse;
    }
  }
  return '';
}

function extractFirebaseErrorStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object') {
    const statusUnderscore = (err as { status_?: unknown }).status_;
    if (typeof statusUnderscore === 'number') return statusUnderscore;
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

let unavailableStorageBucket: string | null = null;

export function markStorageBucketUnavailable(bucket: string): void {
  if (bucket) unavailableStorageBucket = bucket;
}

export function clearStorageBucketUnavailable(): void {
  unavailableStorageBucket = null;
}

export function isStorageBucketKnownUnavailable(): boolean {
  const active = getActiveStorageBucket();
  return Boolean(active && unavailableStorageBucket === active);
}

function formatStorageFailureMessage(
  err: unknown,
  bucket: string,
  uid: string
): { code: string; message: string } {
  const rawCode = extractFirebaseErrorCode(err);
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const serverResponse = extractFirebaseServerResponse(err);
  const httpStatus = extractFirebaseErrorStatus(err);
  const combinedDetail = `${rawMessage} ${serverResponse}`;
  const projectLabel = resolvedFirebaseConfig.projectId || 'your Firebase project';

  if (
    rawCode === 'storage/bucket-not-found' ||
    rawCode === 'storage/project-not-found' ||
    httpStatus === 404 ||
    /\b404\b|not found/i.test(combinedDetail)
  ) {
    markStorageBucketUnavailable(bucket);
    return {
      code: rawCode && rawCode !== 'storage/unknown' ? rawCode : 'storage/bucket-not-found',
      message: `Storage bucket "${bucket}" returned HTTP 404 (Not Found). Firebase Storage is not enabled yet for project "${projectLabel}" (enable it in Firebase Console → Build → Storage → Get started).`,
    };
  }

  switch (rawCode) {
    case 'storage/unauthenticated':
      return {
        code: rawCode,
        message:
          'Your Google sign-in session is missing or expired for cloud storage. Sign out and sign in again.',
      };
    case 'storage/unauthorized':
      return {
        code: rawCode,
        message: `Cloud storage permission denied for bucket "${bucket}" (users/${uid}/receipts). Check Firebase Storage rules and project "${projectLabel}".`,
      };
    case 'storage/quota-exceeded':
      return {
        code: rawCode,
        message: 'Firebase Storage quota for this project was exceeded.',
      };
    case 'storage/canceled':
      return {
        code: rawCode,
        message: 'Photo upload was canceled before completing.',
      };
    case 'storage/retry-limit-exceeded':
    case 'storage/timeout':
      return {
        code: rawCode,
        message: `Firebase Storage upload timed out after ${Math.round(STORAGE_UPLOAD_TIMEOUT_MS / 1000)} seconds for bucket "${bucket}".`,
      };
    case 'storage/unknown':
      return {
        code: rawCode,
        message: `Cloud storage returned storage/unknown for bucket "${bucket}". Enable Firebase Storage in Firebase Console (Build → Storage) and check Storage rules for project "${projectLabel}".`,
      };
    default:
      return {
        code: rawCode || 'storage/upload-failed',
        message: `Storage upload failed for "${bucket}"${
          rawCode ? ` (${rawCode})` : ''
        }${
          rawMessage && !rawMessage.includes(rawCode) ? `: ${rawMessage}` : ''
        }`,
      };
  }
}

export async function uploadReceiptPhotoStrict(params: {
  uid: string;
  draftReceiptId: string;
  file: File;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<{ imageUrl: string; imagePath: string }> {
  const { uid, draftReceiptId, file, signal, timeoutMs = STORAGE_UPLOAD_TIMEOUT_MS } = params;
  const bucket = getActiveStorageBucket();
  const bucketUrl = getActiveStorageBucketUrl();

  if (signal?.aborted) {
    throw new StorageUploadError('storage/canceled', 'Photo upload was canceled.');
  }

  if (!firebaseConfigStatus.isValid || !app) {
    const err = new StorageUploadError(
      'storage/invalid-config',
      firebaseConfigStatus.errorMessage || 'Firebase configuration is incomplete.'
    );
    console.error('[storage] Invalid Firebase config before upload:', err);
    throw err;
  }

  if (!bucket || !bucketUrl) {
    const err = new StorageUploadError(
      'storage/missing-bucket',
      'Cloud storageBucket is not configured in Firebase config.'
    );
    console.error('[storage] Missing Firebase Storage bucket:', err);
    throw err;
  }

  if (!auth?.currentUser) {
    const err = new StorageUploadError(
      'storage/unauthenticated',
      'Please sign in with Google before uploading to cloud storage.'
    );
    console.error('[storage] Unauthenticated upload attempt:', err);
    throw err;
  }

  const storage = getStorage(app, bucketUrl);
  storage.maxUploadRetryTime = Math.min(timeoutMs, 10_000);
  storage.maxOperationRetryTime = 10_000;

  const ext = getFileExtension(file);
  const objectPath = buildReceiptStoragePath({
    uid,
    draftReceiptId,
    extension: ext,
  });
  const storageRef = ref(storage, objectPath);

  const controller = new AbortController();
  let timedOut = false;
  let externallyAborted = false;
  let uploadTask: UploadTask | null = null;

  const abortWithReason = (isTimeout: boolean) => {
    if (controller.signal.aborted) return;
    if (isTimeout) timedOut = true;
    else externallyAborted = true;
    controller.abort();
    if (uploadTask) {
      try {
        uploadTask.cancel();
      } catch (cancelErr) {
        console.warn('[storage] Error canceling uploadTask:', cancelErr);
      }
    }
  };

  const onExternalAbort = () => abortWithReason(false);
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = setTimeout(() => {
    abortWithReason(true);
  }, timeoutMs);

  try {
    console.info('[storage] Uploading receipt image', {
      bucket,
      objectPath,
      fileName: file.name,
      fileSize: file.size,
      contentType: file.type || 'image/jpeg',
    });

    uploadTask = uploadBytesResumable(storageRef, file, {
      contentType: file.type || 'image/jpeg',
    });

    await new Promise<void>((resolve, reject) => {
      const onControllerAbort = () => {
        if (timedOut) {
          reject(
            new StorageUploadError(
              'storage/timeout',
              `Firebase Storage upload timed out after ${Math.round(timeoutMs / 1000)} seconds.`
            )
          );
        } else {
          reject(new StorageUploadError('storage/canceled', 'Photo upload was canceled.'));
        }
      };

      if (controller.signal.aborted) {
        onControllerAbort();
        return;
      }

      controller.signal.addEventListener('abort', onControllerAbort, { once: true });

      uploadTask!.on(
        'state_changed',
        undefined,
        (err) => {
          controller.signal.removeEventListener('abort', onControllerAbort);
          reject(err);
        },
        () => {
          controller.signal.removeEventListener('abort', onControllerAbort);
          resolve();
        }
      );
    });

    const downloadUrl = await new Promise<string>((resolve, reject) => {
      const onControllerAbort = () => {
        if (timedOut) {
          reject(
            new StorageUploadError(
              'storage/timeout',
              `Timed out fetching download URL after ${Math.round(timeoutMs / 1000)} seconds.`
            )
          );
        } else {
          reject(new StorageUploadError('storage/canceled', 'Photo upload was canceled.'));
        }
      };

      if (controller.signal.aborted) {
        onControllerAbort();
        return;
      }

      controller.signal.addEventListener('abort', onControllerAbort, { once: true });
      getDownloadURL(storageRef).then(
        (url) => {
          controller.signal.removeEventListener('abort', onControllerAbort);
          resolve(url);
        },
        (err) => {
          controller.signal.removeEventListener('abort', onControllerAbort);
          reject(err);
        }
      );
    });

    if (!downloadUrl.startsWith('https://')) {
      throw new StorageUploadError(
        'storage/invalid-download-url',
        'Cloud storage returned an unexpected photo URL.'
      );
    }

    console.info('[storage] Upload complete', { bucket, objectPath });

    return {
      imageUrl: downloadUrl.slice(0, 2048),
      imagePath: objectPath.slice(0, 300),
    };
  } catch (err) {
    const rawCode = extractFirebaseErrorCode(err);
    const httpStatus = extractFirebaseErrorStatus(err);
    console.error('[storage] Receipt photo upload failed:', {
      bucket,
      objectPath,
      code: rawCode || undefined,
      httpStatus,
      timedOut,
      externallyAborted,
      error: err,
    });

    if (timedOut) {
      throw new StorageUploadError(
        'storage/timeout',
        `Firebase Storage upload timed out after ${Math.round(timeoutMs / 1000)} seconds for bucket "${bucket}".`
      );
    }
    if (externallyAborted || signal?.aborted) {
      throw new StorageUploadError('storage/canceled', 'Photo upload was canceled.');
    }

    const formatted = formatStorageFailureMessage(err, bucket, uid);
    throw new StorageUploadError(formatted.code, formatted.message);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function attachReceiptPhotoWithFallback(params: {
  uid: string;
  draftReceiptId: string;
  file: File;
  existingLocalPreviewUrl?: string;
  signal?: AbortSignal;
}): Promise<ReceiptPhotoAttachment> {
  const { uid, draftReceiptId, file, existingLocalPreviewUrl, signal } = params;
  const localPreviewUrl = existingLocalPreviewUrl ?? URL.createObjectURL(file);

  try {
    const uploaded = await uploadReceiptPhotoStrict({
      uid,
      draftReceiptId,
      file,
      signal,
    });
    return {
      imageUrl: uploaded.imageUrl,
      imagePath: uploaded.imagePath,
      localPreviewUrl,
      storedInCloud: true,
    };
  } catch (err) {
    const rawCode = extractFirebaseErrorCode(err);
    const message =
      err instanceof Error
        ? err.message
        : 'Could not upload receipt photo to cloud storage.';
    return {
      localPreviewUrl,
      storedInCloud: false,
      errorCode: rawCode || 'storage/upload-failed',
      fallbackReason: `${message} Photo is kept locally for now — tap Retry Upload or Save Changes.`,
    };
  }
}
