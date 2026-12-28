import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Table2,
  X,
} from 'lucide-react';
import { BudgetPeriod, LineItem, Receipt } from '../types/ledger';
import { formatAED } from '../utils/ledgerCalculations';
import {
  ExportFormat,
  ExportScope,
  buildExportDataset,
  downloadLedgerCsv,
  downloadLedgerPdf,
  downloadLedgerXlsx,
  getExportScopeOptions,
} from '../utils/reportExports';

interface ExportReportModalProps {
  open: boolean;
  receipts: Receipt[];
  lineItems: LineItem[];
  budgetPeriods: BudgetPeriod[];
  monthKey: string;
  weekKey: string;
  initialScope?: ExportScope;
  onClose: () => void;
}

export const ExportReportModal: React.FC<ExportReportModalProps> = ({
  open,
  receipts,
  lineItems,
  budgetPeriods,
  monthKey,
  weekKey,
  initialScope = 'month',
  onClose,
}) => {
  const [selectedScope, setSelectedScope] = useState<ExportScope>(initialScope);
  const [busyFormat, setBusyFormat] = useState<ExportFormat | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedScope(initialScope);
      setExportStatus(null);
      setExportError(null);
      setBusyFormat(null);
    }
  }, [open, initialScope]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyFormat) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busyFormat, onClose]);

  const scopeOptions = useMemo(
    () =>
      getExportScopeOptions({
        receipts,
        lineItems,
        monthKey,
        weekKey,
      }),
    [receipts, lineItems, monthKey, weekKey]
  );

  const activeScopeInfo =
    scopeOptions.find((opt) => opt.scope === selectedScope) ?? scopeOptions[0];

  const isEmptyPeriod = !activeScopeInfo || activeScopeInfo.receiptCount === 0;

  if (!open) return null;

  const handleDownload = async (format: ExportFormat) => {
    if (isEmptyPeriod || busyFormat) return;
    setBusyFormat(format);
    setExportError(null);
    setExportStatus(null);

    try {
      // Allow React to paint the loading label before heavy PDF/XLSX generation runs
      await new Promise((resolve) => window.setTimeout(resolve, 40));

      const dataset = buildExportDataset({
        receipts,
        lineItems,
        budgetPeriods,
        scope: selectedScope,
        monthKey,
        weekKey,
      });

      if (dataset.receiptCount === 0) {
        setExportError('No bills were found in the selected period.');
        return;
      }

      if (format === 'csv') {
        downloadLedgerCsv(dataset);
      } else if (format === 'xlsx') {
        downloadLedgerXlsx(dataset);
      } else {
        downloadLedgerPdf(dataset);
      }

      setExportStatus(`Downloaded ${dataset.filenameSlug}.${format}`);
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'Could not generate the export file. Please try again.'
      );
    } finally {
      setBusyFormat(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyFormat) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-white border border-[#E5E0D8] rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <header className="px-5 sm:px-6 py-4 border-b border-[#E5E0D8] flex items-start justify-between gap-4 bg-[#FAF8F4]">
          <div>
            <h2
              id="export-modal-title"
              className="font-display text-xl sm:text-2xl font-semibold text-[#1C201E]"
            >
              Export Report
            </h2>
            <p className="text-sm sm:text-base text-[#525853] mt-0.5">
              Choose a period and download a spreadsheet or printable ledger.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busyFormat)}
            onClick={onClose}
            aria-label="Close export modal"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-[#CFC8BC] bg-white text-[#1C201E] hover:bg-[#F3EFE7] transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        <div className="p-5 sm:p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {/* Step 1: Period Selector */}
          <fieldset className="space-y-2.5">
            <legend className="text-sm font-semibold text-[#1C201E]">
              1. Choose Period
            </legend>
            <div className="grid grid-cols-1 gap-2">
              {scopeOptions.map((opt) => {
                const selected = selectedScope === opt.scope;
                return (
                  <button
                    key={opt.scope}
                    type="button"
                    disabled={Boolean(busyFormat)}
                    aria-pressed={selected}
                    onClick={() => {
                      setSelectedScope(opt.scope);
                      setExportStatus(null);
                      setExportError(null);
                    }}
                    className={`w-full min-h-[54px] px-4 py-3 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] ${
                      selected
                        ? 'border-[#1E6B4B] bg-[#ECF5F0]'
                        : 'border-[#E5E0D8] bg-[#FAF8F4] hover:bg-[#F3EFE7]'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block text-base font-semibold text-[#1C201E]">
                        {opt.title}
                      </span>
                      <span className="block text-sm text-[#525853] truncate">
                        {opt.periodLabel}
                      </span>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="tabular-money block text-sm font-semibold text-[#1C201E]">
                        {formatAED(opt.totalSpent)}
                      </span>
                      <span className="block text-xs text-[#525853]">
                        {opt.receiptCount} {opt.receiptCount === 1 ? 'bill' : 'bills'} ·{' '}
                        {opt.itemCount} items
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Empty Period Guard */}
          {isEmptyPeriod && (
            <div
              role="status"
              className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FEF6E7] border border-[#E7C996] text-[#784005]"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-sm font-medium">
                There are no bills recorded in {activeScopeInfo?.periodLabel} yet. Choose another
                period above or add a bill first.
              </p>
            </div>
          )}

          {/* Step 2: Format Buttons */}
          <div className="space-y-2.5">
            <p className="text-sm font-semibold text-[#1C201E]">2. Download Format</p>
            <div className="grid grid-cols-1 gap-2.5">
              <button
                type="button"
                disabled={isEmptyPeriod || Boolean(busyFormat)}
                onClick={() => void handleDownload('csv')}
                className="w-full min-h-[56px] px-4 py-3 rounded-xl border border-[#CFC8BC] bg-white hover:bg-[#FAF8F4] text-left flex items-center justify-between gap-3 transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-[#ECF5F0] text-[#1E6B4B] flex items-center justify-center shrink-0">
                    {busyFormat === 'csv' ? (
                      <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Table2 className="w-5 h-5" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="block text-base font-semibold text-[#1C201E]">
                      {busyFormat === 'csv' ? 'Preparing CSV...' : 'CSV Spreadsheet (.csv)'}
                    </span>
                    <span className="block text-sm text-[#525853]">
                      Flat line-item table with UTF-8 encoding for Excel or Sheets
                    </span>
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={isEmptyPeriod || Boolean(busyFormat)}
                onClick={() => void handleDownload('xlsx')}
                className="w-full min-h-[56px] px-4 py-3 rounded-xl border border-[#CFC8BC] bg-white hover:bg-[#FAF8F4] text-left flex items-center justify-between gap-3 transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-[#ECF5F0] text-[#1E6B4B] flex items-center justify-center shrink-0">
                    {busyFormat === 'xlsx' ? (
                      <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                    ) : (
                      <FileSpreadsheet className="w-5 h-5" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="block text-base font-semibold text-[#1C201E]">
                      {busyFormat === 'xlsx' ? 'Preparing Excel...' : 'Excel Workbook (.xlsx)'}
                    </span>
                    <span className="block text-sm text-[#525853]">
                      3 sheets: Summary, Line Items (numeric AED), and Cost Growth
                    </span>
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={isEmptyPeriod || Boolean(busyFormat)}
                onClick={() => void handleDownload('pdf')}
                className="w-full min-h-[56px] px-4 py-3 rounded-xl border border-[#1E6B4B] bg-[#1E6B4B] hover:bg-[#17543B] text-white text-left flex items-center justify-between gap-3 transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-white/15 text-white flex items-center justify-center shrink-0">
                    {busyFormat === 'pdf' ? (
                      <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                    ) : (
                      <FileText className="w-5 h-5" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="block text-base font-semibold">
                      {busyFormat === 'pdf' ? 'Preparing PDF...' : 'Printable PDF Ledger (.pdf)'}
                    </span>
                    <span className="block text-sm text-white/85">
                      A4 paper report with budget summary &amp; oldest-first bills
                    </span>
                  </div>
                </div>
              </button>
            </div>
          </div>

          {exportStatus && (
            <div
              role="status"
              className="flex items-center gap-2.5 p-3.5 rounded-xl bg-[#ECF5F0] border border-[#B7DBC8] text-[#165339]"
            >
              <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span className="text-sm font-medium">{exportStatus}</span>
            </div>
          )}

          {exportError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FEF3F2] border border-[#FECDCA] text-[#912018]"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="text-sm font-medium">{exportError}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
