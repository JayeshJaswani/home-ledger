import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  Image as ImageIcon,
  Loader2,
  PenLine,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BatchQueueItem,
  EnqueueFilesResult,
  isBatchItemActiveStatus,
  MAX_BATCH_BILLS,
} from '../hooks/useReceiptBatchQueue';
import {
  classifyScanError,
  RECEIPT_FILE_ACCEPT,
  ScanErrorCategory,
} from '../lib/receiptScanner';
import { formatAED } from '../utils/ledgerCalculations';

interface ScanBillTabProps {
  batchItems: BatchQueueItem[];
  onEnqueueFiles: (files: File[]) => EnqueueFilesResult;
  onReviewBatchItem: (itemId: string) => void;
  onStartBatchReview: () => void;
  onRetryBatchItem: (itemId: string, highAccuracy: boolean) => void;
  onRemoveBatchItem: (itemId: string) => void;
  onManualFromBatchItem: (item: BatchQueueItem) => void;
  onClearBatch: () => void;
  onOpenManualEditor: (photoDraft?: {
    file: File;
    localPreviewUrl: string;
  }) => void;
  onGoToLedger: () => void;
  savedNotice: string | null;
  onClearNotice: () => void;
  configDiagnostic?: string | null;
  onReSignIn?: () => void;
}

function formatBytesAsMB(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 0.1 ? `${mb.toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function getStatusBadge(
  item: BatchQueueItem,
  errorCategory?: ScanErrorCategory
) {
  switch (item.status) {
    case 'queued':
      return {
        label: 'Queued',
        classes: 'bg-[#F3EFE7] border-[#DDD5C7] text-[#525853]',
        icon: Clock,
        spin: false,
      };
    case 'validating':
      return {
        label: 'Validating',
        classes: 'bg-[#EEF4FA] border-[#C6DCF0] text-[#17466E]',
        icon: Loader2,
        spin: true,
      };
    case 'converting':
      return {
        label: 'Converting to JPEG',
        classes: 'bg-[#EEF4FA] border-[#C6DCF0] text-[#17466E]',
        icon: Loader2,
        spin: true,
      };
    case 'uploading':
      return {
        label: 'Uploading to Storage',
        classes: 'bg-[#EEF4FA] border-[#C6DCF0] text-[#17466E]',
        icon: Loader2,
        spin: true,
      };
    case 'parsing':
      return {
        label: 'Parsing Receipt',
        classes: 'bg-[#ECF5F0] border-[#B7DBC8] text-[#165339]',
        icon: Loader2,
        spin: true,
      };
    case 'ready':
      return {
        label: 'Ready',
        classes: 'bg-[#E6F4EC] border-[#9FD3B8] text-[#124B32]',
        icon: CheckCircle2,
        spin: false,
      };
    case 'error':
      if (errorCategory === 'auth' || errorCategory === 'config') {
        return {
          label: item.errorMessage ? `Failed: ${item.errorMessage}` : 'Failed',
          classes: 'bg-[#FEF3F2] border-[#FECDCA] text-[#912018]',
          icon: AlertTriangle,
          spin: false,
        };
      }
      return {
        label: item.errorMessage ? `Failed: ${item.errorMessage}` : 'Failed',
        classes: 'bg-[#FEF6E7] border-[#E7C996] text-[#784005]',
        icon: AlertTriangle,
        spin: false,
      };
    case 'saved':
      return {
        label: 'Saved',
        classes: 'bg-[#F1F5F2] border-[#C9DEC9] text-[#2F5943]',
        icon: CheckCircle2,
        spin: false,
      };
  }
}

export const ScanBillTab: React.FC<ScanBillTabProps> = ({
  batchItems,
  onEnqueueFiles,
  onReviewBatchItem,
  onStartBatchReview,
  onRetryBatchItem,
  onRemoveBatchItem,
  onManualFromBatchItem,
  onClearBatch,
  onOpenManualEditor,
  onGoToLedger,
  savedNotice,
  onClearNotice,
  configDiagnostic,
  onReSignIn,
}) => {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const handleFilesSelected = (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    onClearNotice();
    setValidationError(null);

    const files = Array.isArray(fileList) ? fileList : Array.from(fileList);
    const result = onEnqueueFiles(files);

    const notices: string[] = [];
    if (result.rejectedMessages.length > 0) {
      notices.push(result.rejectedMessages.slice(0, 3).join(' '));
      if (result.rejectedMessages.length > 3) {
        notices.push(`And ${result.rejectedMessages.length - 3} more unsupported file(s).`);
      }
    }
    if (result.truncatedCount > 0) {
      notices.push(
        `Added the first bills up to ${MAX_BATCH_BILLS} per batch (${result.truncatedCount} extra skipped).`
      );
    }

    if (notices.length > 0) {
      setValidationError(notices.join(' '));
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    handleFilesSelected(files);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const files = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    handleFilesSelected(files);
  };

  const readyCount = batchItems.filter((it) => it.status === 'ready').length;
  const activeCount = batchItems.filter((it) => isBatchItemActiveStatus(it.status)).length;
  const errorCount = batchItems.filter((it) => it.status === 'error').length;
  const savedCount = batchItems.filter((it) => it.status === 'saved').length;
  const hasUnsavedItems = batchItems.some((it) => it.status !== 'saved');
  const atBatchLimit = hasUnsavedItems && batchItems.length >= MAX_BATCH_BILLS;

  return (
    <section aria-labelledby="scan-bill-heading" className="max-w-3xl mx-auto space-y-6">
      <input
        ref={cameraInputRef}
        type="file"
        accept={RECEIPT_FILE_ACCEPT}
        capture="environment"
        onChange={handleFileInputChange}
        className="sr-only"
        aria-label="Take a photo of your bill with the camera"
      />

      <input
        ref={uploadInputRef}
        type="file"
        multiple
        accept={RECEIPT_FILE_ACCEPT}
        onChange={handleFileInputChange}
        className="sr-only"
        aria-label="Upload up to 10 bill photo files"
      />

      {savedNotice && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#ECF5F0] border border-[#B7DBC8] text-[#165339]"
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
            <p className="text-base font-medium">{savedNotice}</p>
          </div>
          <button
            type="button"
            onClick={onGoToLedger}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-white border border-[#B7DBC8] text-base font-semibold text-[#165339] hover:bg-[#F7FBF9] transition-colors whitespace-nowrap shrink-0"
          >
            View in Ledger
          </button>
        </div>
      )}

      {configDiagnostic && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#FEF3F2] border border-[#FECDCA] text-[#912018]"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-base font-semibold">Firebase or Scanner Setup Needs Attention</p>
              <p className="text-sm sm:text-base">{configDiagnostic}</p>
            </div>
          </div>
          {onReSignIn && (
            <button
              type="button"
              onClick={onReSignIn}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-white border border-[#FECDCA] text-sm sm:text-base font-semibold text-[#912018] hover:bg-[#FFFDFD] transition-colors whitespace-nowrap shrink-0"
            >
              Sign Out & Re-Sign In
            </button>
          )}
        </div>
      )}

      {validationError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#FEF3F2] border border-[#FECDCA] text-[#912018]"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-base font-medium">{validationError}</p>
          </div>
          <button
            type="button"
            onClick={() => setValidationError(null)}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-white border border-[#FECDCA] text-base font-semibold text-[#912018] hover:bg-[#FFFDFD] transition-colors whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {batchItems.length === 0 ? (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`bg-white border-2 rounded-xl p-6 sm:p-10 space-y-8 transition-colors ${
            dragActive
              ? 'border-[#1E6B4B] bg-[#F4FAF6]'
              : 'border-[#E5E0D8]'
          }`}
        >
          <div className="max-w-xl">
            <h1
              id="scan-bill-heading"
              className="font-display text-2xl sm:text-3xl font-semibold text-[#1C201E] text-balance"
            >
              Add Household Bills
            </h1>
            <p className="text-base text-[#525853] mt-2 leading-relaxed">
              Take a photo or select up to {MAX_BATCH_BILLS} bills at once. Accepts JPEG, PNG,
              WEBP, HEIC/HEIF (iPhone photos), and TIFF—iPhone and TIFF photos are converted
              automatically before scanning.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="min-h-[68px] flex items-center justify-center gap-3 px-6 py-4 rounded-xl bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] active:scale-[0.99] transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <Camera className="w-6 h-6 shrink-0" aria-hidden="true" />
              <span>Take Photo of Bill</span>
            </button>

            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              className="min-h-[68px] flex items-center justify-center gap-3 px-6 py-4 rounded-xl border border-[#CFC8BC] bg-[#FAF8F4] text-[#1C201E] text-base font-semibold hover:bg-[#EFEBE2] active:scale-[0.99] transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <Upload className="w-6 h-6 shrink-0" aria-hidden="true" />
              <span>Upload Bill Photos (Up to {MAX_BATCH_BILLS})</span>
            </button>
          </div>

          <div className="pt-6 border-t border-[#ECE7DF] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3 text-[#525853]">
              <FileText className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-base">
                Prefer to type a bill yourself with saved item categories?
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                onClearNotice();
                setValidationError(null);
                onOpenManualEditor();
              }}
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-2.5 rounded-lg border border-[#CFC8BC] bg-white text-base font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <PenLine className="w-4 h-4" aria-hidden="true" />
              <span>+ Enter Bill Manually</span>
            </button>
          </div>
        </div>
      ) : (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`bg-white border-2 rounded-xl p-5 sm:p-8 space-y-6 transition-colors ${
            dragActive ? 'border-[#1E6B4B] bg-[#F4FAF6]' : 'border-[#E5E0D8]'
          }`}
        >
          {/* Batch Header & Primary Review CTA */}
          <div className="flex flex-col gap-4 pb-5 border-b border-[#ECE7DF]">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <h1
                  id="scan-bill-heading"
                  className="font-display text-2xl font-semibold text-[#1C201E]"
                >
                  Bill Scan Queue ({batchItems.length})
                </h1>
                <p
                  role="status"
                  aria-live="polite"
                  className="text-base text-[#525853] mt-1"
                >
                  {readyCount} Ready · {activeCount} In Progress ·{' '}
                  {errorCount} Failed
                  {savedCount > 0 ? ` · ${savedCount} Saved` : ''}
                </p>
              </div>

              <button
                type="button"
                disabled={readyCount === 0}
                onClick={onStartBatchReview}
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-2.5 rounded-xl bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
              >
                <span>
                  {readyCount > 0
                    ? `Review Ready Bills (${readyCount})`
                    : 'Waiting for Scans...'}
                </span>
                {readyCount > 0 && <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={atBatchLimit}
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border border-[#1E6B4B] bg-[#ECF5F0] text-sm font-semibold text-[#165339] hover:bg-[#DDF0E6] transition-colors disabled:opacity-50"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>
                  {atBatchLimit
                    ? `Max ${MAX_BATCH_BILLS} Reached`
                    : 'Add More Photos'}
                </span>
              </button>

              <button
                type="button"
                disabled={atBatchLimit}
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-white text-sm font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors disabled:opacity-50"
              >
                <Camera className="w-4 h-4" aria-hidden="true" />
                <span>Take Another Photo</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClearNotice();
                  setValidationError(null);
                  onOpenManualEditor();
                }}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-white text-sm font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors"
              >
                <PenLine className="w-4 h-4" aria-hidden="true" />
                <span>Enter Bill Manually</span>
              </button>

              <button
                type="button"
                onClick={onClearBatch}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-semibold text-[#525853] hover:text-[#912018] hover:bg-[#FEF3F2] transition-colors sm:ml-auto"
              >
                <X className="w-4 h-4" aria-hidden="true" />
                <span>Clear Batch</span>
              </button>
            </div>
          </div>

          {/* Batch Queue Items */}
          <ul className="space-y-3" aria-label="Uploaded receipt queue">
            {batchItems.map((item, idx) => {
              const errorCategory =
                item.status === 'error'
                  ? classifyScanError(item.errorStatus, item.errorCode)
                  : undefined;
              const badge = getStatusBadge(item, errorCategory);
              const BadgeIcon = badge.icon;
              const preparedFile = item.preparedFile ?? item.rawFile;
              const parsedTotal =
                item.parsed?.total !== null && item.parsed?.total !== undefined
                  ? formatAED(item.parsed.total)
                  : null;
              const itemLineCount = item.parsed?.lineItems?.length ?? 0;

              return (
                <li
                  key={item.id}
                  className="p-4 rounded-xl border border-[#E5E0D8] bg-[#FAF8F4] space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="w-16 h-16 rounded-lg border border-[#DCD6CC] bg-white flex items-center justify-center overflow-hidden shrink-0">
                        {item.localPreviewUrl ? (
                          <img
                            src={item.localPreviewUrl}
                            alt={`Preview of ${item.originalName}`}
                            className="w-full h-full object-cover"
                          />
                        ) : item.status === 'converting' || item.status === 'validating' ? (
                          <Loader2
                            className="w-5 h-5 text-[#1E6B4B] animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <ImageIcon
                            className="w-5 h-5 text-[#6B716B]"
                            aria-hidden="true"
                          />
                        )}
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-[#6B716B]">
                            #{idx + 1}
                          </span>
                          <p className="text-base font-semibold text-[#1C201E] truncate max-w-[210px] sm:max-w-[300px]">
                            {item.originalName}
                          </p>
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-xs font-semibold max-w-full ${badge.classes}`}
                          >
                            <BadgeIcon
                              className={`w-3.5 h-3.5 shrink-0 ${badge.spin ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            <span className="truncate max-w-[260px] sm:max-w-[340px]">
                              {badge.label}
                            </span>
                          </span>
                        </div>

                        <p className="text-sm text-[#525853]">
                          {item.wasConverted && item.originalFormat
                            ? `Converted ${item.originalFormat.toUpperCase()} to JPEG · ${formatBytesAsMB(preparedFile.size)}`
                            : item.wasOptimized
                              ? `Compressed JPEG · ${formatBytesAsMB(preparedFile.size)}`
                              : formatBytesAsMB(preparedFile.size)}
                          {item.imageUrl
                            ? ' · Uploaded to Storage'
                            : item.storageWarning
                              ? ' · Kept locally'
                              : ''}
                          {item.highAccuracy ? ' · Stronger model' : ''}
                        </p>

                        {item.storageWarning && !item.imageUrl && item.status !== 'error' && (
                          <p className="text-xs font-medium text-[#784005] bg-[#FEF6E7] border border-[#E7C996] rounded-md px-2.5 py-1">
                            {item.storageWarning}
                          </p>
                        )}

                        {(item.status === 'ready' || item.status === 'saved') &&
                          item.parsed && (
                            <p className="text-sm font-medium text-[#165339]">
                              {item.parsed.merchant || 'Shop name needs check'}
                              {parsedTotal ? ` · ${parsedTotal}` : ' · Check total'}
                              {` · ${itemLineCount} ${itemLineCount === 1 ? 'item' : 'items'}`}
                            </p>
                          )}
                      </div>
                    </div>

                    {/* Row Actions: Retry disabled once Ready or Saved */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {item.status === 'ready' && (
                        <button
                          type="button"
                          onClick={() => onReviewBatchItem(item.id)}
                          className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#1E6B4B] text-white text-sm font-semibold hover:bg-[#17543B] transition-colors"
                        >
                          <span>Review Bill</span>
                          <ArrowRight className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={item.status === 'ready' || item.status === 'saved'}
                        onClick={() => onRetryBatchItem(item.id, false)}
                        aria-label={
                          item.status === 'ready' || item.status === 'saved'
                            ? `Retries disabled because ${item.originalName} is already ${item.status}`
                            : `Retry ${item.originalName}`
                        }
                        title={
                          item.status === 'ready' || item.status === 'saved'
                            ? 'Retries are disabled once a bill is Ready or Saved.'
                            : 'Retry reading this receipt'
                        }
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-[#DCD6CC] bg-white text-sm font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white"
                      >
                        <RefreshCw className="w-4 h-4" aria-hidden="true" />
                        <span>Retry</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onRemoveBatchItem(item.id)}
                        aria-label={`Remove ${item.originalName} from batch`}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg border border-[#DCD6CC] bg-white text-sm font-medium text-[#525853] hover:text-[#912018] hover:bg-[#FEF3F2] hover:border-[#FECDCA] transition-colors"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>

                  {item.status === 'error' && (
                    <div
                      role="alert"
                      className={`p-3.5 rounded-lg border space-y-3 ${
                        errorCategory === 'auth' || errorCategory === 'config'
                          ? 'bg-[#FEF3F2] border-[#FECDCA] text-[#912018]'
                          : 'bg-[#FEF6E7] border-[#E7C996] text-[#784005]'
                      }`}
                    >
                      <div className="space-y-1">
                        <p className="text-xs font-bold uppercase tracking-wide">
                          {item.failedStage ? `${item.failedStage} · ` : ''}
                          {errorCategory === 'auth'
                            ? 'Authentication / Session Verification Issue'
                            : errorCategory === 'config'
                              ? 'Server / Firebase Configuration Issue'
                              : 'Receipt Processing Issue'}
                        </p>
                        <p className="text-sm font-medium break-words">
                          Failed:{' '}
                          {item.errorStatus !== undefined && item.errorStatus > 0
                            ? `HTTP ${item.errorStatus}${item.errorCode ? ` · ${item.errorCode}` : ''} — `
                            : item.errorCode
                              ? `${item.errorCode} — `
                              : ''}
                          {item.errorMessage || 'Could not process this bill photo.'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {item.errorCode === 'PREVIEW_COOKIE_CHECK' &&
                          typeof window !== 'undefined' && (
                            <a
                              href={window.location.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg bg-[#912018] text-white text-sm font-semibold hover:bg-[#7A1B14] transition-colors"
                            >
                              <span>Open App in New Tab</span>
                            </a>
                          )}

                        {errorCategory === 'auth' && onReSignIn && (
                          <button
                            type="button"
                            onClick={onReSignIn}
                            className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg bg-[#912018] text-white text-sm font-semibold hover:bg-[#7A1B14] transition-colors"
                          >
                            <span>Sign Out & Re-Sign In</span>
                          </button>
                        )}

                        {errorCategory === 'retryable' &&
                          item.errorCode !== 'PREVIEW_COOKIE_CHECK' && (
                          <button
                            type="button"
                            onClick={() => onRetryBatchItem(item.id, true)}
                            className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg bg-[#1E6B4B] text-white text-sm font-semibold hover:bg-[#17543B] transition-colors"
                          >
                            <Sparkles className="w-4 h-4" aria-hidden="true" />
                            <span>Retry with stronger model</span>
                          </button>
                        )}

                        {(item.imageUrl ||
                          item.localPreviewUrl ||
                          item.preparedFile ||
                          item.rawFile) && (
                          <button
                            type="button"
                            onClick={() => onManualFromBatchItem(item)}
                            className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg border border-[#CFC8BC] bg-white text-sm font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors"
                          >
                            <PenLine className="w-4 h-4" aria-hidden="true" />
                            <span>Enter Manually</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <p className="text-sm text-[#6B716B]">
            Each bill moves cleanly through Validating, Converting, Uploading, and Parsing (2 at
            a time, with automatic timeouts). Nothing saves to your ledger until you review and
            confirm.
          </p>
        </div>
      )}
    </section>
  );
};
