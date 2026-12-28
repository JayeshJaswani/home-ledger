import React, { useMemo, useState } from 'react';
import {
  Banknote,
  CalendarPlus,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Download,
  Image as ImageIcon,
  PenLine,
  Plus,
  Search,
  Split,
  X,
} from 'lucide-react';
import {
  BudgetPeriod,
  CATEGORY_TAXONOMY,
  CategoryName,
  LedgerFilterState,
  LineItem,
  PaymentMethod,
  Receipt,
} from '../types/ledger';
import {
  filterReceipts,
  formatAED,
  formatReadableDate,
  getAvailableMonthlyKeys,
  getAvailableWeeklyKeys,
  getReceiptPeriodSummary,
  getShortMonthLabel,
  isReceiptTaxInclusive,
} from '../utils/ledgerCalculations';
import { ExportReportModal } from './ExportReportModal';

interface LedgerTabProps {
  receipts: Receipt[];
  lineItems: LineItem[];
  budgetPeriods: BudgetPeriod[];
  selectedMonthKey: string;
  onSelectMonthKey: (key: string) => void;
  onEditReceipt: (receipt: Receipt, items: LineItem[]) => void;
  onGoToScan: () => void;
  onAddManualBill: (monthKey?: string) => void;
  onOpenCreateMonth: () => void;
  statusBanner: string | null;
  onDismissBanner: () => void;
}

const CATEGORIES = Object.keys(CATEGORY_TAXONOMY) as CategoryName[];

function renderPaymentStamp(method: PaymentMethod) {
  if (method === 'card') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[#D7DFE6] bg-[#F4F7FA] text-sm font-medium text-[#274059]">
        <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Card</span>
      </span>
    );
  }
  if (method === 'cash') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[#C6DFD1] bg-[#ECF5F0] text-sm font-medium text-[#165339]">
        <Banknote className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Cash</span>
      </span>
    );
  }
  if (method === 'split') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[#E7C996] bg-[#FEF6E7] text-sm font-medium text-[#8A4B04]">
        <Split className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Split</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[#DCD6CC] bg-[#F3EFE7] text-sm font-medium text-[#525853]">
      <span>Other</span>
    </span>
  );
}

export const LedgerTab: React.FC<LedgerTabProps> = ({
  receipts,
  lineItems,
  budgetPeriods,
  selectedMonthKey,
  onSelectMonthKey,
  onEditReceipt,
  onGoToScan,
  onAddManualBill,
  onOpenCreateMonth,
  statusBanner,
  onDismissBanner,
}) => {
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMethod>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | CategoryName>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedReceiptIds, setExpandedReceiptIds] = useState<Set<string>>(() => new Set());
  const [expandedPhotoIds, setExpandedPhotoIds] = useState<Set<string>>(() => new Set());
  const [exportOpen, setExportOpen] = useState(false);

  const monthKeys = useMemo(
    () => getAvailableMonthlyKeys(receipts, budgetPeriods),
    [receipts, budgetPeriods]
  );

  const defaultWeekKey = useMemo(() => {
    const weeks = getAvailableWeeklyKeys(receipts, budgetPeriods);
    return weeks[weeks.length - 1] ?? '';
  }, [receipts, budgetPeriods]);

  const effectiveMonthKey =
    selectedMonthKey && monthKeys.includes(selectedMonthKey)
      ? selectedMonthKey
      : monthKeys[monthKeys.length - 1] ?? '';

  const activeBudgetPeriod = useMemo(
    () =>
      effectiveMonthKey
        ? budgetPeriods.find(
            (bp) => bp.periodType === 'monthly' && bp.periodKey === effectiveMonthKey
          )
        : undefined,
    [budgetPeriods, effectiveMonthKey]
  );

  const periodSummary = useMemo(
    () =>
      getReceiptPeriodSummary(
        receipts,
        lineItems,
        effectiveMonthKey,
        activeBudgetPeriod,
        'monthly'
      ),
    [receipts, lineItems, effectiveMonthKey, activeBudgetPeriod]
  );

  const filters: LedgerFilterState = useMemo(
    () => ({
      periodKey: effectiveMonthKey,
      paymentMethod: paymentFilter,
      category: categoryFilter,
      searchQuery,
    }),
    [effectiveMonthKey, paymentFilter, categoryFilter, searchQuery]
  );

  const filteredReceipts = useMemo(
    () => filterReceipts(receipts, lineItems, filters),
    [receipts, lineItems, filters]
  );

  const itemsByReceipt = useMemo(() => {
    const map = new Map<string, LineItem[]>();
    for (const item of lineItems) {
      const list = map.get(item.receiptId) ?? [];
      list.push(item);
      map.set(item.receiptId, list);
    }
    return map;
  }, [lineItems]);

  const toggleReceipt = (id: string) => {
    setExpandedReceiptIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleReceiptPhoto = (id: string) => {
    setExpandedPhotoIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const resetFilters = () => {
    setPaymentFilter('all');
    setCategoryFilter('all');
    setSearchQuery('');
  };

  const hasActiveFilters =
    paymentFilter !== 'all' || categoryFilter !== 'all' || searchQuery.trim().length > 0;

  const rolloverBadgeText = activeBudgetPeriod
    ? activeBudgetPeriod.rolloverEnabled && activeBudgetPeriod.rolloverMode !== 'none'
      ? 'Rollover ON · Carries to next month'
      : 'Rollover OFF · Resets next month'
    : 'No budget target set for this month';

  const isFreshEmptyLedger = monthKeys.length === 0 && receipts.length === 0;

  return (
    <section aria-labelledby="ledger-heading" className="space-y-6">
      {statusBanner && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 p-4 rounded-xl bg-[#ECF5F0] border border-[#B7DBC8] text-[#165339]"
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
            <p className="text-base font-medium">{statusBanner}</p>
          </div>
          <button
            type="button"
            onClick={onDismissBanner}
            aria-label="Dismiss notification"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-[#DDF0E6] transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1
            id="ledger-heading"
            className="font-display text-2xl sm:text-3xl font-semibold text-[#1C201E]"
          >
            Household Bill Ledger
          </h1>
          <p className="text-base text-[#525853] mt-1">
            Tap any bill below to inspect every item or edit a receipt line by line.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
          {monthKeys.length > 0 && (
            <div
              role="group"
              aria-label="Select month"
              className="inline-flex flex-wrap p-1 bg-[#EFEBE2] border border-[#DFD9CE] rounded-lg"
            >
              {monthKeys.map((monthKey) => {
                const active = effectiveMonthKey === monthKey;
                return (
                  <button
                    key={monthKey}
                    type="button"
                    onClick={() => onSelectMonthKey(monthKey)}
                    aria-pressed={active}
                    className={`min-h-[44px] px-4 py-2 rounded-md text-base font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] ${
                      active
                        ? 'bg-white text-[#1C201E] shadow-xs border border-[#DED8CE]'
                        : 'text-[#525853] hover:text-[#1C201E]'
                    }`}
                  >
                    {getShortMonthLabel(monthKey)}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={onOpenCreateMonth}
            className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
          >
            <CalendarPlus className="w-4 h-4" aria-hidden="true" />
            <span>New Month</span>
          </button>

          {!isFreshEmptyLedger && (
            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <Download className="w-4 h-4 text-[#1E6B4B]" aria-hidden="true" />
              <span>Export Report</span>
            </button>
          )}
        </div>
      </div>

      {isFreshEmptyLedger ? (
        <div className="bg-white border border-[#E5E0D8] rounded-xl p-8 sm:p-12 text-center space-y-5">
          <div className="w-12 h-12 rounded-full bg-[#ECF5F0] border border-[#C6DFD1] flex items-center justify-center mx-auto">
            <CalendarPlus className="w-6 h-6 text-[#1E6B4B]" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-2xl font-semibold text-[#1C201E]">
              Your Household Ledger Is Empty
            </h2>
            <p className="text-base text-[#525853] max-w-md mx-auto">
              Create your first month to set a budget target and carry forward savings, or scan a
              paper bill to begin recording items.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onOpenCreateMonth}
              className="inline-flex items-center gap-2 min-h-[48px] px-6 py-3 rounded-xl bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <CalendarPlus className="w-5 h-5" aria-hidden="true" />
              <span>Create New Month</span>
            </button>
            <button
              type="button"
              onClick={onGoToScan}
              className="inline-flex items-center gap-2 min-h-[48px] px-5 py-3 rounded-xl border border-[#CFC8BC] bg-white text-base font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors"
            >
              <Camera className="w-5 h-5 text-[#1E6B4B]" aria-hidden="true" />
              <span>Scan a Receipt</span>
            </button>
          </div>
        </div>
      ) : (
        <>
      {/* 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E5E0D8] rounded-xl p-5 flex flex-col justify-between">
          <span className="text-base font-medium text-[#525853]">Total Spent</span>
          <span className="tabular-money text-2xl font-semibold text-[#1C201E] mt-2">
            {formatAED(periodSummary.totalSpent)}
          </span>
          <span className="text-sm text-[#525853] mt-2">
            {periodSummary.receiptCount} {periodSummary.receiptCount === 1 ? 'bill' : 'bills'} ·{' '}
            {periodSummary.itemCount} items
          </span>
        </div>

        <div className="bg-white border border-[#E5E0D8] rounded-xl p-5 flex flex-col justify-between">
          <span className="text-base font-medium text-[#525853]">Spent by Card</span>
          <span className="tabular-money text-2xl font-semibold text-[#1C201E] mt-2">
            {formatAED(periodSummary.cardSpent)}
          </span>
          <span className="text-sm text-[#525853] mt-2">Includes card part of split bills</span>
        </div>

        <div className="bg-white border border-[#E5E0D8] rounded-xl p-5 flex flex-col justify-between">
          <span className="text-base font-medium text-[#525853]">Spent by Cash</span>
          <span className="tabular-money text-2xl font-semibold text-[#1C201E] mt-2">
            {formatAED(periodSummary.cashSpent)}
          </span>
          <span className="text-sm text-[#525853] mt-2">Includes cash part of split bills</span>
        </div>

        <div className="bg-white border border-[#E5E0D8] rounded-xl p-5 flex flex-col justify-between">
          <span className="text-base font-medium text-[#525853]">Remaining Budget</span>
          <span
            className={`tabular-money text-2xl font-semibold mt-2 ${
              periodSummary.rollover.status === 'over'
                ? 'text-[#B42318]'
                : 'text-[#1E6B4B]'
            }`}
          >
            {periodSummary.rollover.remaining >= 0
              ? formatAED(periodSummary.rollover.remaining)
              : `-${formatAED(Math.abs(periodSummary.rollover.remaining))}`}
          </span>
          {periodSummary.rollover.carriedIn > 0 && periodSummary.rollover.carriedInSourceLabel && (
            <span className="text-sm text-[#165339] mt-1">
              Includes +{formatAED(periodSummary.rollover.carriedIn)} from{' '}
              {periodSummary.rollover.carriedInSourceLabel}
            </span>
          )}
          <span
            className={`mt-2 inline-block self-start px-2 py-0.5 rounded text-sm font-medium border ${
              activeBudgetPeriod?.rolloverEnabled && activeBudgetPeriod.rolloverMode !== 'none'
                ? 'bg-[#ECF5F0] border-[#C6DFD1] text-[#165339]'
                : 'bg-[#F3EFE7] border-[#DCD6CC] text-[#525853]'
            }`}
          >
            {rolloverBadgeText}
          </span>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-[#E5E0D8] rounded-xl p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-5">
            <label
              htmlFor="ledger-search"
              className="block text-sm font-medium text-[#525853] mb-1.5"
            >
              Search Item or Shop
            </label>
            <div className="relative">
              <Search
                className="w-5 h-5 text-[#666C66] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="ledger-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="e.g. milk, tahini, Carrefour"
                className="w-full min-h-[44px] pl-11 pr-10 py-2 rounded-lg border border-[#CFC8BC] bg-[#FAF8F4] text-base text-[#1C201E] placeholder:text-[#767B75] focus:bg-white focus:border-[#1E6B4B] focus:outline-none focus:ring-2 focus:ring-[#1E6B4B]/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0 top-1/2 -translate-y-1/2 text-[#525853] hover:text-[#1C201E]"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-4">
            <span className="block text-sm font-medium text-[#525853] mb-1.5">
              Payment Method
            </span>
            <div
              role="group"
              aria-label="Filter by payment method"
              className="grid grid-cols-4 gap-1 p-1 bg-[#F3EFE7] border border-[#E5E0D8] rounded-lg"
            >
              {(['all', 'cash', 'card', 'split'] as const).map((method) => {
                const active = paymentFilter === method;
                const label =
                  method === 'all'
                    ? 'All'
                    : method === 'cash'
                      ? 'Cash'
                      : method === 'card'
                        ? 'Card'
                        : 'Split';
                return (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPaymentFilter(method)}
                    aria-pressed={active}
                    className={`min-h-[44px] px-2 py-1.5 rounded-md text-base font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] ${
                      active
                        ? 'bg-white text-[#1C201E] shadow-xs border border-[#DED8CE]'
                        : 'text-[#525853] hover:text-[#1C201E]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="ledger-category"
              className="block text-sm font-medium text-[#525853] mb-1.5"
            >
              Category
            </label>
            <select
              id="ledger-category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | CategoryName)}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#CFC8BC] bg-[#FAF8F4] text-base text-[#1C201E] focus:bg-white focus:border-[#1E6B4B] focus:outline-none"
            >
              <option value="all">All Categories</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {hasActiveFilters && (
          <div className="flex items-center justify-between pt-2 border-t border-[#ECE7DF] text-base">
            <span className="text-[#525853]">
              Showing <strong className="text-[#1C201E]">{filteredReceipts.length}</strong>{' '}
              matching {filteredReceipts.length === 1 ? 'bill' : 'bills'}
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[44px] px-3 py-1.5 rounded-lg text-base font-semibold text-[#1E6B4B] hover:bg-[#ECF5F0] transition-colors"
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>

      {/* Expandable Receipt Ledger */}
      {filteredReceipts.length === 0 ? (
        <div className="bg-white border border-[#E5E0D8] rounded-xl p-8 sm:p-12 text-center space-y-4">
          <p className="text-lg font-semibold text-[#1C201E]">
            {hasActiveFilters
              ? 'No bills match your current filters'
              : effectiveMonthKey
                ? `No bills recorded for ${getShortMonthLabel(effectiveMonthKey)} yet`
                : 'No bills recorded yet'}
          </p>
          <p className="text-base text-[#525853] max-w-md mx-auto">
            {hasActiveFilters
              ? 'Try clearing your search, switching months, or adding a new bill.'
              : 'Scan a paper receipt or enter a bill manually to add it to this month.'}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[48px] px-5 py-2.5 rounded-lg border border-[#CFC8BC] bg-white text-base font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors"
              >
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={onGoToScan}
              className="inline-flex items-center gap-2 min-h-[48px] px-5 py-2.5 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors"
            >
              <Camera className="w-4 h-4" aria-hidden="true" />
              <span>Scan a Bill</span>
            </button>
            <button
              type="button"
              onClick={() => onAddManualBill(effectiveMonthKey)}
              className="inline-flex items-center gap-2 min-h-[48px] px-5 py-2.5 rounded-lg border border-[#CFC8BC] bg-white text-base font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Enter Bill Manually</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#E5E0D8] rounded-xl divide-y divide-[#E5E0D8] overflow-hidden">
          {filteredReceipts.map((receipt) => {
            const items = itemsByReceipt.get(receipt.id) ?? [];
            const isExpanded = expandedReceiptIds.has(receipt.id);
            const panelId = `receipt-panel-${receipt.id}`;

            return (
              <article key={receipt.id} className="bg-white">
                <button
                  type="button"
                  onClick={() => toggleReceipt(receipt.id)}
                  aria-expanded={isExpanded}
                  aria-controls={panelId}
                  className="w-full min-h-[72px] px-4 sm:px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#FAF8F4] transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#1E6B4B]"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-base sm:text-lg font-semibold text-[#1C201E] truncate">
                        {receipt.merchant}
                      </h2>
                      {renderPaymentStamp(receipt.paymentMethod)}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm sm:text-base text-[#525853]">
                      <span>{formatReadableDate(receipt.purchaseDate)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {items.length} {items.length === 1 ? 'item' : 'items'}
                      </span>
                      {receipt.paymentMethod === 'split' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-money">
                            Cash {formatAED(receipt.paymentBreakdown.cashAmount)} + Card{' '}
                            {formatAED(receipt.paymentBreakdown.cardAmount)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="tabular-money text-base sm:text-lg font-semibold text-[#1C201E]">
                      {formatAED(receipt.total)}
                    </span>
                    <span className="w-8 h-8 rounded-lg flex items-center justify-center text-[#525853]">
                      {isExpanded ? (
                        <ChevronUp className="w-5 h-5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-5 h-5" aria-hidden="true" />
                      )}
                    </span>
                  </div>
                </button>

                {isExpanded && (
                  <div
                    id={panelId}
                    className="border-t border-[#ECE7DF] bg-[#FAF8F4] px-4 sm:px-6 py-4 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        {receipt.notes ? (
                          <p className="text-base text-[#525853] italic">
                            Note: {receipt.notes}
                          </p>
                        ) : (
                          <p className="text-sm text-[#6B716B]">No notes on this bill.</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {receipt.imageUrl && (
                          <button
                            type="button"
                            onClick={() => toggleReceiptPhoto(receipt.id)}
                            className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base font-medium text-[#1C201E] hover:bg-[#F3EFE7] transition-colors whitespace-nowrap shrink-0"
                          >
                            <ImageIcon className="w-4 h-4 text-[#1E6B4B]" aria-hidden="true" />
                            <span>
                              {expandedPhotoIds.has(receipt.id) ? 'Hide Photo' : 'Receipt Photo'}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onEditReceipt(receipt, items)}
                          className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base font-semibold text-[#1C201E] hover:bg-[#F3EFE7] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
                        >
                          <PenLine className="w-4 h-4" aria-hidden="true" />
                          <span>Edit Bill</span>
                        </button>
                      </div>
                    </div>

                    {receipt.imageUrl && expandedPhotoIds.has(receipt.id) && (
                      <div className="rounded-xl border border-[#E5E0D8] bg-white p-3 flex items-center justify-center">
                        <img
                          src={receipt.imageUrl}
                          alt={`Receipt photo for ${receipt.merchant}`}
                          referrerPolicy="no-referrer"
                          className="max-h-72 w-auto max-w-full object-contain rounded-lg"
                        />
                      </div>
                    )}

                    {/* Desktop Ledger Table */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[#DED8CE] text-sm font-semibold text-[#525853]">
                            <th scope="col" className="py-2.5 pr-4">
                              Item
                            </th>
                            <th scope="col" className="py-2.5 px-3">
                              Category
                            </th>
                            <th scope="col" className="py-2.5 px-3">
                              Type
                            </th>
                            <th scope="col" className="py-2.5 px-3 text-right">
                              Qty
                            </th>
                            <th scope="col" className="py-2.5 px-3 text-right">
                              Unit Price
                            </th>
                            <th scope="col" className="py-2.5 pl-3 text-right">
                              Line Total
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#ECE7DF]">
                          {items.map((item) => (
                            <tr key={item.id} className="text-base text-[#1C201E]">
                              <td className="py-3 pr-4">
                                <span className="font-medium">{item.cleanName}</span>
                                <span className="block text-sm text-[#6B716B]">
                                  {item.rawName}
                                </span>
                              </td>
                              <td className="py-3 px-3 text-[#525853]">{item.category}</td>
                              <td className="py-3 px-3 text-[#525853]">{item.subType}</td>
                              <td className="py-3 px-3 text-right tabular-money">
                                {item.quantity}
                              </td>
                              <td className="py-3 px-3 text-right tabular-money text-[#525853]">
                                {formatAED(item.unitPrice)}
                              </td>
                              <td className="py-3 pl-3 text-right tabular-money font-semibold">
                                {formatAED(item.lineTotal)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Line-Item Ledger Rows */}
                    <div className="md:hidden divide-y divide-[#ECE7DF]">
                      {items.map((item) => (
                        <div key={item.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-start justify-between gap-3">
                            <span className="text-base font-medium text-[#1C201E]">
                              {item.cleanName}
                            </span>
                            <span className="tabular-money text-base font-semibold text-[#1C201E] shrink-0">
                              {formatAED(item.lineTotal)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[#525853]">
                            <span>
                              {item.category} · {item.subType}
                            </span>
                            <span className="tabular-money">
                              {item.quantity} × {formatAED(item.unitPrice)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Receipt Totals Footer */}
                    <div className="pt-3 border-t border-[#DED8CE] flex flex-wrap items-center justify-between gap-3 text-base">
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[#525853]">
                        <span>
                          {isReceiptTaxInclusive(receipt) ? 'Items Sum:' : 'Subtotal:'}{' '}
                          <strong className="tabular-money text-[#1C201E]">
                            {formatAED(receipt.subtotal)}
                          </strong>
                        </span>
                        <span>
                          {isReceiptTaxInclusive(receipt) ? 'Includes VAT:' : 'VAT:'}{' '}
                          <strong className="tabular-money text-[#1C201E]">
                            {formatAED(receipt.tax)}
                          </strong>
                        </span>
                      </div>
                      <div className="text-[#1C201E] font-semibold">
                        Bill Total:{' '}
                        <span className="tabular-money">{formatAED(receipt.total)}</span>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
        </>
      )}

      <ExportReportModal
        open={exportOpen}
        receipts={receipts}
        lineItems={lineItems}
        budgetPeriods={budgetPeriods}
        monthKey={effectiveMonthKey}
        weekKey={defaultWeekKey}
        initialScope="month"
        onClose={() => setExportOpen(false)}
      />
    </section>
  );
};
