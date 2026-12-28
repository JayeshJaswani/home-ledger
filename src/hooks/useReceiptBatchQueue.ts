import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from '../lib/firebase';
import {
  DetectedClientFormat,
  ImageConversionError,
  prepareReceiptImageFile,
  validateReceiptImageFile,
  validateReceiptImageStrict,
} from '../lib/imageConversion';
import { parseReceiptImageFile, ReceiptScanError } from '../lib/receiptScanner';
import {
  isStorageBucketKnownUnavailable,
  StorageUploadError,
  uploadReceiptPhotoStrict,
} from '../lib/receiptStorage';
import { ParsedReceiptResponse } from '../types/ledger';

export const MAX_BATCH_BILLS = 10;
const BATCH_CONCURRENCY = 2;

export type BatchItemStatus =
  | 'queued'
  | 'validating'
  | 'converting'
  | 'uploading'
  | 'parsing'
  | 'ready'
  | 'error'
  | 'saved';

export interface BatchQueueItem {
  id: string;
  draftReceiptId: string;
  originalName: string;
  originalSizeBytes: number;
  rawFile: File;
  preparedFile?: File;
  wasConverted?: boolean;
  wasOptimized?: boolean;
  originalFormat?: DetectedClientFormat;
  localPreviewUrl?: string;
  imageUrl?: string;
  imagePath?: string;
  storageWarning?: string;
  storageErrorCode?: string;
  status: BatchItemStatus;
  stageLabel: string;
  failedStage?: string;
  highAccuracy?: boolean;
  parsed?: ParsedReceiptResponse;
  errorStatus?: number;
  errorCode?: string;
  errorMessage?: string;
}

export interface EnqueueFilesResult {
  addedIds: string[];
  rejectedMessages: string[];
  truncatedCount: number;
}

function getErrorCode(err: unknown): string | undefined {
  if (err instanceof ReceiptScanError) return err.code;
  if (err instanceof StorageUploadError) return err.code;
  if (err instanceof ImageConversionError) return err.code;
  if (
    err &&
    typeof err === 'object' &&
    typeof (err as { code?: unknown }).code === 'string'
  ) {
    return (err as { code: string }).code;
  }
  return undefined;
}

function getErrorStatus(err: unknown): number | undefined {
  if (err instanceof ReceiptScanError) return err.status;
  return undefined;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ReceiptScanError) return err.serverMessage;
  if (err instanceof Error && err.message.trim().length > 0) return err.message.trim();
  return fallback;
}

export function isBatchItemActiveStatus(status: BatchItemStatus): boolean {
  return (
    status === 'queued' ||
    status === 'validating' ||
    status === 'converting' ||
    status === 'uploading' ||
    status === 'parsing'
  );
}

export function useReceiptBatchQueue() {
  const [items, setItems] = useState<BatchQueueItem[]>([]);
  const itemsRef = useRef<BatchQueueItem[]>([]);
  const activeItemIdsRef = useRef<Set<string>>(new Set());
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const isRunningRef = useRef(false);
  const generationRef = useRef(0);

  // Update itemsRef SYNCHRONOUSLY before scheduling React render so pumpQueue never reads stale state
  const commitItems = useCallback((updater: (prev: BatchQueueItem[]) => BatchQueueItem[]) => {
    const next = updater(itemsRef.current);
    itemsRef.current = next;
    setItems(next);
  }, []);

  const updateItemFields = useCallback(
    (itemId: string, patch: Partial<BatchQueueItem>) => {
      commitItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it))
      );
    },
    [commitItems]
  );

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      for (const controller of abortControllersRef.current.values()) {
        controller.abort();
      }
      abortControllersRef.current.clear();
      activeItemIdsRef.current.clear();
      isRunningRef.current = false;
      for (const item of itemsRef.current) {
        if (item.localPreviewUrl) {
          URL.revokeObjectURL(item.localPreviewUrl);
        }
      }
    };
  }, []);

  const pumpQueueRef = useRef<() => void>(() => {});

  const processQueueItem = useCallback(
    async (itemId: string, gen: number, controller: AbortController) => {
      const isCancelled = () =>
        gen !== generationRef.current ||
        controller.signal.aborted ||
        !itemsRef.current.some((it) => it.id === itemId);

      const getCurrentItem = () => itemsRef.current.find((it) => it.id === itemId);

      try {
        const startItem = getCurrentItem();
        if (!startItem || isCancelled()) return;

        // ─────────────────────────────────────────────
        // STAGE 1: Validating
        // ─────────────────────────────────────────────
        let needsConversion = false;
        let detectedFormat: DetectedClientFormat = 'unknown';

        updateItemFields(itemId, {
          status: 'validating',
          stageLabel: 'Validating',
          failedStage: undefined,
          errorStatus: undefined,
          errorCode: undefined,
          errorMessage: undefined,
        });
        console.info('[batch-queue] Validating', {
          itemId,
          fileName: startItem.originalName,
          sizeBytes: startItem.originalSizeBytes,
          type: startItem.rawFile.type,
        });

        try {
          const validationResult = await validateReceiptImageStrict(startItem.rawFile);
          needsConversion = validationResult.needsConversion;
          detectedFormat = validationResult.format;

          if (!auth?.currentUser) {
            throw new ReceiptScanError({
              status: 401,
              code: 'CLIENT_NOT_SIGNED_IN',
              serverMessage: 'Please sign in with Google before uploading or scanning bills.',
            });
          }
        } catch (err) {
          if (isCancelled()) return;
          const code = getErrorCode(err) ?? 'VALIDATION_FAILED';
          const status = getErrorStatus(err);
          const msg = getErrorMessage(err, 'Receipt photo validation failed.');
          console.error('[batch-queue] Validating failed:', {
            itemId,
            fileName: startItem.originalName,
            code,
            status,
            error: err,
          });
          updateItemFields(itemId, {
            status: 'error',
            stageLabel: `Failed: ${msg}`,
            failedStage: 'Validating',
            errorStatus: status,
            errorCode: code,
            errorMessage: msg,
          });
          return;
        } finally {
          console.info('[batch-queue] Finished stage: Validating', {
            itemId,
            detectedFormat,
            needsConversion,
          });
        }

        if (isCancelled()) return;

        // ─────────────────────────────────────────────
        // STAGE 2: Converting to JPEG (only HEIC/TIFF; JPEG/PNG/WEBP bypass converter)
        // ─────────────────────────────────────────────
        const itemBeforeConvert = getCurrentItem();
        if (!itemBeforeConvert) return;

        let preparedFile = itemBeforeConvert.preparedFile;
        let wasConverted = Boolean(itemBeforeConvert.wasConverted);
        let wasOptimized = Boolean(itemBeforeConvert.wasOptimized);
        let originalFormat = itemBeforeConvert.originalFormat ?? detectedFormat;
        let previewUrl = itemBeforeConvert.localPreviewUrl;

        if (!preparedFile) {
          if (needsConversion) {
            updateItemFields(itemId, {
              status: 'converting',
              stageLabel: 'Converting to JPEG',
            });
            console.info('[batch-queue] Converting to JPEG', {
              itemId,
              fileName: itemBeforeConvert.originalName,
              detectedFormat,
            });
          } else {
            console.info('[batch-queue] Optimizing standard image size/dimensions (skipping HEIC/TIFF converter)', {
              itemId,
              fileName: itemBeforeConvert.originalName,
              detectedFormat,
            });
          }

          try {
            const prepared = await prepareReceiptImageFile(itemBeforeConvert.rawFile, {
              signal: controller.signal,
            });
            if (isCancelled()) return;

            preparedFile = prepared.file;
            wasConverted = prepared.wasConverted;
            wasOptimized = Boolean(prepared.wasOptimized);
            originalFormat = prepared.originalFormat;

            if (!previewUrl || wasConverted || wasOptimized) {
              const nextPreview = URL.createObjectURL(prepared.file);
              if (previewUrl && previewUrl !== nextPreview) {
                URL.revokeObjectURL(previewUrl);
              }
              previewUrl = nextPreview;
            }

            updateItemFields(itemId, {
              preparedFile,
              wasConverted,
              wasOptimized,
              originalFormat,
              localPreviewUrl: previewUrl,
            });
          } catch (err) {
            if (isCancelled()) return;
            const code = getErrorCode(err) ?? 'FORMAT_CONVERSION_FAILED';
            const msg = getErrorMessage(
              err,
              'Could not convert this photo to JPEG within 20 seconds.'
            );
            console.error('[batch-queue] Converting to JPEG failed:', {
              itemId,
              fileName: itemBeforeConvert.originalName,
              code,
              error: err,
            });
            updateItemFields(itemId, {
              status: 'error',
              stageLabel: `Failed: ${msg}`,
              failedStage: 'Converting to JPEG',
              errorCode: code,
              errorMessage: msg,
            });
            return;
          } finally {
            console.info('[batch-queue] Finished stage: Converting to JPEG', {
              itemId,
              wasConverted,
              outputSize: preparedFile?.size,
            });
          }
        }

        if (isCancelled() || !preparedFile) return;

        // ─────────────────────────────────────────────
        // STAGE 3: Uploading to Storage (45s AbortController timeout)
        // ─────────────────────────────────────────────
        const itemBeforeUpload = getCurrentItem();
        if (!itemBeforeUpload) return;

        let imageUrl = itemBeforeUpload.imageUrl;
        let imagePath = itemBeforeUpload.imagePath;

        if (!imageUrl) {
          if (isStorageBucketKnownUnavailable()) {
            console.info(
              '[batch-queue] Uploading to Storage skipped (Firebase Storage bucket is not enabled on this project yet; keeping photo locally)',
              { itemId, fileName: itemBeforeUpload.originalName }
            );
            updateItemFields(itemId, {
              storageErrorCode: 'storage/bucket-not-found',
              storageWarning:
                'Cloud photo backup skipped: Firebase Storage is not enabled on this project yet. Photo is kept locally so your bill still scans and saves.',
            });
          } else {
            const uid = auth?.currentUser?.uid;
            if (!uid) {
              const authErr = new StorageUploadError(
                'storage/unauthenticated',
                'Please sign in with Google before uploading to Firebase Storage.'
              );
              console.error('[batch-queue] Uploading to Storage aborted (no user):', authErr);
              updateItemFields(itemId, {
                status: 'error',
                stageLabel: `Failed: ${authErr.message}`,
                failedStage: 'Uploading to Storage',
                errorStatus: 401,
                errorCode: authErr.code,
                errorMessage: authErr.message,
              });
              return;
            }

            updateItemFields(itemId, {
              status: 'uploading',
              stageLabel: 'Uploading to Storage',
              storageWarning: undefined,
              storageErrorCode: undefined,
            });
            console.info('[batch-queue] Uploading to Storage', {
              itemId,
              fileName: itemBeforeUpload.originalName,
              draftReceiptId: itemBeforeUpload.draftReceiptId,
              sizeBytes: preparedFile.size,
            });

            try {
              const uploaded = await uploadReceiptPhotoStrict({
                uid,
                draftReceiptId: itemBeforeUpload.draftReceiptId,
                file: preparedFile,
                signal: controller.signal,
              });
              if (isCancelled()) return;

              imageUrl = uploaded.imageUrl;
              imagePath = uploaded.imagePath;
              updateItemFields(itemId, {
                imageUrl,
                imagePath,
                storageWarning: undefined,
                storageErrorCode: undefined,
              });
            } catch (err) {
              if (isCancelled()) return;
              const code = getErrorCode(err) ?? 'storage/upload-failed';
              const msg = getErrorMessage(err, 'Firebase Storage upload failed.');
              console.warn('[batch-queue] Uploading to Storage failed (keeping local preview and continuing to scan):', {
                itemId,
                fileName: itemBeforeUpload.originalName,
                code,
                error: err,
              });
              updateItemFields(itemId, {
                storageErrorCode: code,
                storageWarning: `Cloud photo sync skipped (${code}): ${msg} Photo is kept locally so your bill still scans and saves.`,
              });
            } finally {
              console.info('[batch-queue] Finished stage: Uploading to Storage', {
                itemId,
                hasImageUrl: Boolean(imageUrl),
                imagePath,
              });
            }
          }
        } else {
          console.info('[batch-queue] Uploading to Storage skipped (already uploaded)', {
            itemId,
            imagePath,
          });
        }

        if (isCancelled()) return;

        // ─────────────────────────────────────────────
        // STAGE 4: Parsing Receipt (45s AbortController timeout)
        // ─────────────────────────────────────────────
        const itemBeforeParse = getCurrentItem();
        if (!itemBeforeParse) return;

        updateItemFields(itemId, {
          status: 'parsing',
          stageLabel: 'Parsing Receipt',
        });
        console.info('[batch-queue] Parsing Receipt', {
          itemId,
          fileName: itemBeforeParse.originalName,
          highAccuracy: Boolean(itemBeforeParse.highAccuracy),
        });

        let parsed: ParsedReceiptResponse | undefined;
        try {
          parsed = await parseReceiptImageFile({
            file: preparedFile,
            currency: 'AED',
            highAccuracy: Boolean(itemBeforeParse.highAccuracy),
            signal: controller.signal,
          });
          if (isCancelled()) return;
        } catch (err) {
          if (isCancelled()) return;
          const code = getErrorCode(err) ?? 'PARSE_FAILED';
          const status = getErrorStatus(err);
          const msg = getErrorMessage(err, 'Could not parse this receipt photo.');
          console.error('[batch-queue] Parsing Receipt failed:', {
            itemId,
            fileName: itemBeforeParse.originalName,
            status,
            code,
            error: err,
          });
          updateItemFields(itemId, {
            status: 'error',
            stageLabel: `Failed: ${msg}`,
            failedStage: 'Parsing Receipt',
            errorStatus: status,
            errorCode: code,
            errorMessage: msg,
          });
          return;
        } finally {
          console.info('[batch-queue] Finished stage: Parsing Receipt', {
            itemId,
            success: Boolean(parsed),
          });
        }

        if (isCancelled() || !parsed) return;

        // ─────────────────────────────────────────────
        // STAGE 5: Ready
        // ─────────────────────────────────────────────
        console.info('[batch-queue] Ready', {
          itemId,
          fileName: itemBeforeParse.originalName,
          merchant: parsed.merchant,
          total: parsed.total,
        });
        updateItemFields(itemId, {
          status: 'ready',
          stageLabel: 'Ready',
          failedStage: undefined,
          parsed,
          errorStatus: undefined,
          errorCode: undefined,
          errorMessage: undefined,
        });
      } catch (unexpectedErr) {
        if (!isCancelled()) {
          const code = getErrorCode(unexpectedErr) ?? 'UNEXPECTED_QUEUE_ERROR';
          const msg = getErrorMessage(unexpectedErr, 'Unexpected receipt processing failure.');
          console.error('[batch-queue] Unexpected pipeline error:', {
            itemId,
            code,
            error: unexpectedErr,
          });
          updateItemFields(itemId, {
            status: 'error',
            stageLabel: `Failed: ${msg}`,
            errorCode: code,
            errorMessage: msg,
          });
        }
      } finally {
        if (abortControllersRef.current.get(itemId) === controller) {
          abortControllersRef.current.delete(itemId);
        }
        if (gen === generationRef.current) {
          activeItemIdsRef.current.delete(itemId);
          isRunningRef.current = activeItemIdsRef.current.size > 0;
          queueMicrotask(() => {
            if (gen === generationRef.current) {
              pumpQueueRef.current();
            }
          });
        } else if (activeItemIdsRef.current.size === 0) {
          isRunningRef.current = false;
        }
      }
    },
    [updateItemFields]
  );

  const pumpQueue = useCallback(() => {
    const gen = generationRef.current;

    while (activeItemIdsRef.current.size < BATCH_CONCURRENCY) {
      const nextItem = itemsRef.current.find(
        (it) => it.status === 'queued' && !activeItemIdsRef.current.has(it.id)
      );
      if (!nextItem) break;

      const controller = new AbortController();
      activeItemIdsRef.current.add(nextItem.id);
      abortControllersRef.current.set(nextItem.id, controller);
      isRunningRef.current = true;

      void processQueueItem(nextItem.id, gen, controller);
    }

    isRunningRef.current = activeItemIdsRef.current.size > 0;
  }, [processQueueItem]);

  useEffect(() => {
    pumpQueueRef.current = pumpQueue;
  }, [pumpQueue]);

  const enqueueFiles = useCallback(
    (selectedFiles: File[]): EnqueueFilesResult => {
      // If all previous items were already saved, start a clean batch automatically
      const hasActiveItems = itemsRef.current.some((it) => it.status !== 'saved');
      const baseList = hasActiveItems ? itemsRef.current : [];
      if (!hasActiveItems && itemsRef.current.length > 0) {
        for (const old of itemsRef.current) {
          if (old.localPreviewUrl) URL.revokeObjectURL(old.localPreviewUrl);
        }
      }

      const rejectedMessages: string[] = [];
      const validFiles: File[] = [];
      for (const file of selectedFiles) {
        const err = validateReceiptImageFile(file);
        if (err) {
          console.error('[batch-queue] File rejected on selection:', {
            fileName: file.name,
            sizeBytes: file.size,
            type: file.type,
            reason: err,
          });
          rejectedMessages.push(`${file.name}: ${err}`);
        } else {
          validFiles.push(file);
        }
      }

      const availableSlots = Math.max(0, MAX_BATCH_BILLS - baseList.length);
      const filesToAdd = validFiles.slice(0, availableSlots);
      const truncatedCount = Math.max(0, validFiles.length - filesToAdd.length);

      const timestampBase = Date.now().toString(36);
      const newItems: BatchQueueItem[] = filesToAdd.map((file, idx) => {
        const uniqueSuffix = `${timestampBase}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
        // Give instant thumbnail preview for standard image formats right away
        const lowerName = file.name.toLowerCase();
        const isConvertibleExt =
          lowerName.endsWith('.heic') ||
          lowerName.endsWith('.heif') ||
          lowerName.endsWith('.tif') ||
          lowerName.endsWith('.tiff') ||
          file.type.includes('heic') ||
          file.type.includes('heif') ||
          file.type.includes('tiff');
        const initialPreviewUrl = isConvertibleExt ? undefined : URL.createObjectURL(file);

        return {
          id: `batch-${uniqueSuffix}`,
          draftReceiptId: `rec-scan-${uniqueSuffix}`,
          originalName: file.name,
          originalSizeBytes: file.size,
          rawFile: file,
          localPreviewUrl: initialPreviewUrl,
          status: 'queued',
          stageLabel: 'Queued',
        };
      });

      if (newItems.length > 0 || !hasActiveItems) {
        commitItems(() => [...baseList, ...newItems]);
      }

      console.info('[batch-queue] Enqueued files:', {
        added: newItems.map((it) => ({ id: it.id, name: it.originalName })),
        rejectedCount: rejectedMessages.length,
        truncatedCount,
      });

      pumpQueue();

      return {
        addedIds: newItems.map((it) => it.id),
        rejectedMessages,
        truncatedCount,
      };
    },
    [commitItems, pumpQueue]
  );

  const retryItem = useCallback(
    (itemId: string, highAccuracy = false) => {
      const target = itemsRef.current.find((it) => it.id === itemId);
      if (!target) return;

      // Guardrail: disable repeated retries once a bill is marked Ready or Saved
      if (target.status === 'ready' || target.status === 'saved') {
        console.info('[batch-queue] Retry blocked because bill is already Ready or Saved', {
          itemId,
          status: target.status,
        });
        return;
      }

      console.info('[batch-queue] Manual Retry triggered', {
        itemId,
        fileName: target.originalName,
        previousStatus: target.status,
        highAccuracy,
      });

      const existingController = abortControllersRef.current.get(itemId);
      if (existingController) {
        existingController.abort();
        abortControllersRef.current.delete(itemId);
      }
      activeItemIdsRef.current.delete(itemId);
      isRunningRef.current = activeItemIdsRef.current.size > 0;

      commitItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? {
                ...it,
                status: 'queued',
                stageLabel: 'Queued',
                failedStage: undefined,
                parsed: undefined,
                storageWarning: undefined,
                storageErrorCode: undefined,
                highAccuracy,
                errorStatus: undefined,
                errorCode: undefined,
                errorMessage: undefined,
              }
            : it
        )
      );

      pumpQueue();
    },
    [commitItems, pumpQueue]
  );

  const markItemReadyParsed = useCallback(
    (itemId: string, parsed: ParsedReceiptResponse) => {
      commitItems((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? {
                ...it,
                status: 'ready',
                stageLabel: 'Ready',
                failedStage: undefined,
                parsed,
                errorStatus: undefined,
                errorCode: undefined,
                errorMessage: undefined,
              }
            : it
        )
      );
    },
    [commitItems]
  );

  const markItemSaved = useCallback(
    (itemId: string) => {
      commitItems((prev) =>
        prev.map((it) =>
          it.id === itemId ? { ...it, status: 'saved', stageLabel: 'Saved' } : it
        )
      );
    },
    [commitItems]
  );

  const removeItem = useCallback(
    (itemId: string) => {
      const target = itemsRef.current.find((it) => it.id === itemId);
      console.info('[batch-queue] Remove item triggered', {
        itemId,
        fileName: target?.originalName,
        status: target?.status,
      });

      const existingController = abortControllersRef.current.get(itemId);
      if (existingController) {
        existingController.abort();
        abortControllersRef.current.delete(itemId);
      }
      activeItemIdsRef.current.delete(itemId);
      isRunningRef.current = activeItemIdsRef.current.size > 0;

      commitItems((prev) => {
        const match = prev.find((it) => it.id === itemId);
        if (match?.localPreviewUrl) {
          URL.revokeObjectURL(match.localPreviewUrl);
        }
        return prev.filter((it) => it.id !== itemId);
      });

      pumpQueue();
    },
    [commitItems, pumpQueue]
  );

  const clearBatch = useCallback(() => {
    console.info('[batch-queue] Clearing entire batch');
    generationRef.current += 1;
    for (const controller of abortControllersRef.current.values()) {
      controller.abort();
    }
    abortControllersRef.current.clear();
    activeItemIdsRef.current.clear();
    isRunningRef.current = false;

    for (const item of itemsRef.current) {
      if (item.localPreviewUrl) {
        URL.revokeObjectURL(item.localPreviewUrl);
      }
    }
    itemsRef.current = [];
    setItems([]);
  }, []);

  return {
    items,
    enqueueFiles,
    retryItem,
    markItemReadyParsed,
    markItemSaved,
    removeItem,
    clearBatch,
  };
}
