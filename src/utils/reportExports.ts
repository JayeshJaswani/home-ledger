import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { BudgetPeriod, BudgetPeriodType, LineItem, PaymentMethod, Receipt } from '../types/ledger';
import {
  CostGrowthRow,
  calculateRollover,
  computeCostGrowthByCategory,
  computeCostGrowthBySubType,
  formatAED,
  formatPercentChange,
  formatReadableDate,
  formatSignedAED,
  fromFils,
  getAvailableMonthlyKeys,
  getPeriodKeyFromDate,
  getPeriodLabel,
  getPreviousPeriodKey,
  getReceiptCashAndCardFils,
  getReceiptPeriodSummary,
  getReceiptsForPeriod,
  isReceiptTaxInclusive,
  toDateInputValue,
  toFils,
} from './ledgerCalculations';

export type ExportScope = 'month' | 'week' | 'all';
export type ExportFormat = 'csv' | 'xlsx' | 'pdf';

export const EXPORT_LINE_ITEM_HEADERS = [
  'Purchase Date',
  'Period',
  'Merchant',
  'Payment Method',
  'Cash Portion (AED)',
  'Card Portion (AED)',
  'Receipt Total (AED)',
  'VAT Included (AED)',
  'Item Name',
  'Raw Receipt Name',
  'Quantity',
  'Unit Price (AED)',
  'Line Total (AED)',
  'Category',
  'Type (Sub-category)',
  'Notes',
] as const;

export interface ExportLineItemRow {
  purchaseDate: string;
  period: string;
  merchant: string;
  paymentMethodLabel: string;
  cashPortionAed: number;
  cardPortionAed: number;
  receiptTotalAed: number;
  vatIncludedAed: number;
  itemName: string;
  rawReceiptName: string;
  quantity: number;
  unitPriceAed: number;
  lineTotalAed: number;
  category: string;
  subType: string;
  notes: string;
}

export interface ExportMonthlyOverviewRow {
  periodKey: string;
  periodLabel: string;
  baseBudget: number;
  carriedIn: number;
  totalSpent: number;
  remaining: number;
  carriedOut: number;
  rolloverRuleNote: string;
}

export interface ExportDataset {
  scope: ExportScope;
  periodLabel: string;
  dateRangeLabel: string;
  filenameSlug: string;
  isAllDates: boolean;
  receiptCount: number;
  itemCount: number;
  summary: {
    baseBudget: number;
    carriedIn: number;
    carriedInSourceLabel?: string;
    totalSpent: number;
    cardSpent: number;
    cashSpent: number;
    remaining: number;
    carriedOut: number;
    rolloverRuleNote: string;
    summarySentence: string;
  };
  monthlyOverviews: ExportMonthlyOverviewRow[];
  growthComparison: {
    currentLabel: string;
    previousLabel: string;
    categoryRows: CostGrowthRow[];
    subTypeRows: CostGrowthRow[];
  };
  groupedReceipts: {
    receipt: Receipt;
    items: LineItem[];
  }[];
  lineItemRows: ExportLineItemRow[];
}

export interface ExportScopeOptionInfo {
  scope: ExportScope;
  title: string;
  periodLabel: string;
  filenameSlug: string;
  receiptCount: number;
  itemCount: number;
  totalSpent: number;
}

export function formatPaymentMethodLabel(method: PaymentMethod): string {
  if (method === 'cash') return 'Cash';
  if (method === 'card') return 'Card';
  if (method === 'split') return 'Split';
  return 'Unknown';
}

export function describeRolloverRule(budgetPeriod: BudgetPeriod | undefined): string {
  if (!budgetPeriod) return 'No budget target set for this period';
  if (!budgetPeriod.rolloverEnabled || budgetPeriod.rolloverMode === 'none') {
    return 'Rollover OFF (resets to base target next period)';
  }
  const deficitNote = budgetPeriod.deficitRolloverEnabled
    ? 'overspend carries forward'
    : 'negative balance clamps to AED 0.00';
  if (budgetPeriod.rolloverMode === 'capped') {
    return `Rollover ON · Capped at ${formatAED(budgetPeriod.rolloverCapAmount)} (${deficitNote})`;
  }
  return `Rollover ON · Full surplus carries forward (${deficitNote})`;
}

function sortReceiptsOldestFirst(receipts: Receipt[]): Receipt[] {
  return [...receipts].sort((a, b) => {
    const timeA = new Date(a.purchaseDate).getTime();
    const timeB = new Date(b.purchaseDate).getTime();
    const safeA = Number.isNaN(timeA) ? 0 : timeA;
    const safeB = Number.isNaN(timeB) ? 0 : timeB;
    if (safeA !== safeB) return safeA - safeB;
    return a.id.localeCompare(b.id);
  });
}

function buildItemsByReceiptMap(lineItems: LineItem[]): Map<string, LineItem[]> {
  const map = new Map<string, LineItem[]>();
  for (const item of lineItems) {
    const list = map.get(item.receiptId) ?? [];
    list.push(item);
    map.set(item.receiptId, list);
  }
  return map;
}

export function getExportScopeOptions(params: {
  receipts: Receipt[];
  lineItems: LineItem[];
  monthKey: string;
  weekKey: string;
}): ExportScopeOptionInfo[] {
  const { receipts, lineItems, monthKey, weekKey } = params;
  const itemsByReceipt = buildItemsByReceiptMap(lineItems);

  const summarize = (list: Receipt[]) => {
    let totalFils = 0;
    let itemCount = 0;
    for (const r of list) {
      totalFils += toFils(r.total);
      itemCount += itemsByReceipt.get(r.id)?.length ?? 0;
    }
    return {
      receiptCount: list.length,
      itemCount,
      totalSpent: fromFils(totalFils),
    };
  };

  const monthReceipts = getReceiptsForPeriod(receipts, monthKey, 'monthly');
  const weekReceipts = getReceiptsForPeriod(receipts, weekKey, 'weekly');

  return [
    {
      scope: 'month',
      title: 'Current Month',
      periodLabel: getPeriodLabel(monthKey, 'monthly'),
      filenameSlug: `home-ledger-${monthKey}`,
      ...summarize(monthReceipts),
    },
    {
      scope: 'week',
      title: 'Current Week',
      periodLabel: getPeriodLabel(weekKey, 'weekly'),
      filenameSlug: `home-ledger-${weekKey}`,
      ...summarize(weekReceipts),
    },
    {
      scope: 'all',
      title: 'All Dates',
      periodLabel: 'All Recorded Dates',
      filenameSlug: 'home-ledger-all-dates',
      ...summarize(receipts),
    },
  ];
}

export function buildExportDataset(params: {
  receipts: Receipt[];
  lineItems: LineItem[];
  budgetPeriods: BudgetPeriod[];
  scope: ExportScope;
  monthKey: string;
  weekKey: string;
}): ExportDataset {
  const { receipts, lineItems, budgetPeriods, scope, monthKey, weekKey } = params;
  const itemsByReceipt = buildItemsByReceiptMap(lineItems);

  let scopedReceiptsRaw: Receipt[];
  let periodLabel: string;
  let filenameSlug: string;
  let periodTypeForRows: BudgetPeriodType = 'monthly';

  if (scope === 'month') {
    scopedReceiptsRaw = getReceiptsForPeriod(receipts, monthKey, 'monthly');
    periodLabel = getPeriodLabel(monthKey, 'monthly');
    filenameSlug = `home-ledger-${monthKey}`;
    periodTypeForRows = 'monthly';
  } else if (scope === 'week') {
    scopedReceiptsRaw = getReceiptsForPeriod(receipts, weekKey, 'weekly');
    periodLabel = getPeriodLabel(weekKey, 'weekly');
    filenameSlug = `home-ledger-${weekKey}`;
    periodTypeForRows = 'weekly';
  } else {
    scopedReceiptsRaw = [...receipts];
    periodLabel = 'All Recorded Dates';
    filenameSlug = 'home-ledger-all-dates';
    periodTypeForRows = 'monthly';
  }

  // Chronological oldest-first order (confirmed for itemized PDF & clean timeline exports)
  const groupedReceipts = sortReceiptsOldestFirst(scopedReceiptsRaw).map((receipt) => ({
    receipt,
    items: itemsByReceipt.get(receipt.id) ?? [],
  }));

  const dateRangeLabel = (() => {
    if (groupedReceipts.length === 0) return periodLabel;
    const firstDate = formatReadableDate(groupedReceipts[0].receipt.purchaseDate);
    const lastDate = formatReadableDate(
      groupedReceipts[groupedReceipts.length - 1].receipt.purchaseDate
    );
    if (scope === 'all') {
      return firstDate === lastDate
        ? `All Recorded Dates (${firstDate})`
        : `All Recorded Dates (${firstDate} - ${lastDate})`;
    }
    return firstDate === lastDate
      ? `${periodLabel} (${firstDate})`
      : `${periodLabel} (${firstDate} - ${lastDate})`;
  })();

  let totalFils = 0;
  let cashFils = 0;
  let cardFils = 0;
  let itemCount = 0;
  const lineItemRows: ExportLineItemRow[] = [];

  for (const { receipt, items } of groupedReceipts) {
    totalFils += toFils(receipt.total);
    const split = getReceiptCashAndCardFils(receipt);
    cashFils += split.cashFils;
    cardFils += split.cardFils;
    itemCount += items.length;

    const purchaseDate = toDateInputValue(receipt.purchaseDate);
    const periodCol = getPeriodKeyFromDate(receipt.purchaseDate, periodTypeForRows) || monthKey;
    const paymentMethodLabel = formatPaymentMethodLabel(receipt.paymentMethod);
    const cashPortionAed = fromFils(split.cashFils);
    const cardPortionAed = fromFils(split.cardFils);
    const receiptTotalAed = fromFils(toFils(receipt.total));
    const vatIncludedAed = fromFils(toFils(receipt.tax));

    if (items.length === 0) {
      lineItemRows.push({
        purchaseDate,
        period: periodCol,
        merchant: receipt.merchant,
        paymentMethodLabel,
        cashPortionAed,
        cardPortionAed,
        receiptTotalAed,
        vatIncludedAed,
        itemName: '(Receipt summary — no itemized rows)',
        rawReceiptName: '',
        quantity: 1,
        unitPriceAed: receiptTotalAed,
        lineTotalAed: receiptTotalAed,
        category: '',
        subType: '',
        notes: receipt.notes || '',
      });
    } else {
      for (const item of items) {
        lineItemRows.push({
          purchaseDate,
          period: periodCol,
          merchant: receipt.merchant,
          paymentMethodLabel,
          cashPortionAed,
          cardPortionAed,
          receiptTotalAed,
          vatIncludedAed,
          itemName: item.cleanName,
          rawReceiptName: item.rawName,
          quantity: item.quantity,
          unitPriceAed: fromFils(toFils(item.unitPrice)),
          lineTotalAed: fromFils(toFils(item.lineTotal)),
          category: item.category,
          subType: item.subType,
          notes: receipt.notes || '',
        });
      }
    }
  }

  // Monthly budget overviews (helpful in All Dates workbook/PDF)
  const monthlyKeys = getAvailableMonthlyKeys(receipts, budgetPeriods);
  const monthlyOverviews: ExportMonthlyOverviewRow[] = monthlyKeys.map((key) => {
    const bp = budgetPeriods.find((b) => b.periodType === 'monthly' && b.periodKey === key);
    const periodSummary = getReceiptPeriodSummary(receipts, lineItems, key, bp, 'monthly');
    return {
      periodKey: key,
      periodLabel: getPeriodLabel(key, 'monthly'),
      baseBudget: periodSummary.rollover.baseBudget,
      carriedIn: periodSummary.rollover.carriedIn,
      totalSpent: periodSummary.totalSpent,
      remaining: periodSummary.rollover.remaining,
      carriedOut: periodSummary.rollover.carriedOut,
      rolloverRuleNote: describeRolloverRule(bp),
    };
  });

  // Period Summary & Rollover
  let summary: ExportDataset['summary'];
  if (scope === 'month' || scope === 'week') {
    const activeKey = scope === 'month' ? monthKey : weekKey;
    const activeType: BudgetPeriodType = scope === 'month' ? 'monthly' : 'weekly';
    const activeBudget = budgetPeriods.find(
      (bp) => bp.periodType === activeType && bp.periodKey === activeKey
    );
    const periodSummary = getReceiptPeriodSummary(
      receipts,
      lineItems,
      activeKey,
      activeBudget,
      activeType
    );

    summary = {
      baseBudget: periodSummary.rollover.baseBudget,
      carriedIn: periodSummary.rollover.carriedIn,
      carriedInSourceLabel: periodSummary.rollover.carriedInSourceLabel,
      totalSpent: periodSummary.totalSpent,
      cardSpent: periodSummary.cardSpent,
      cashSpent: periodSummary.cashSpent,
      remaining: periodSummary.rollover.remaining,
      carriedOut: periodSummary.rollover.carriedOut,
      rolloverRuleNote: describeRolloverRule(activeBudget),
      summarySentence: periodSummary.rollover.summarySentence,
    };
  } else {
    const baseBudgetFils = monthlyOverviews.reduce((sum, m) => sum + toFils(m.baseBudget), 0);
    const totalSpent = fromFils(totalFils);
    const cardSpent = fromFils(cardFils);
    const cashSpent = fromFils(cashFils);
    const remainingFils = baseBudgetFils - totalFils;

    summary = {
      baseBudget: fromFils(baseBudgetFils),
      carriedIn: 0,
      totalSpent,
      cardSpent,
      cashSpent,
      remaining: fromFils(remainingFils),
      carriedOut: 0,
      rolloverRuleNote: 'Multi-period export — rollover rules are tracked per month and week.',
      summarySentence: `Across all recorded dates (${groupedReceipts.length} ${
        groupedReceipts.length === 1 ? 'bill' : 'bills'
      }, ${itemCount} items), total spending is ${formatAED(totalSpent)} (${formatAED(
        cardSpent
      )} card, ${formatAED(cashSpent)} cash).`,
    };
  }

  // Cost Growth comparison period pair
  let growthCurrentKey = monthKey;
  let growthType: BudgetPeriodType = 'monthly';
  if (scope === 'week') {
    growthCurrentKey = weekKey;
    growthType = 'weekly';
  } else if (scope === 'all') {
    const keysWithReceipts = monthlyKeys.filter(
      (k) => getReceiptsForPeriod(receipts, k, 'monthly').length > 0
    );
    growthCurrentKey =
      keysWithReceipts.length > 0
        ? keysWithReceipts[keysWithReceipts.length - 1]
        : monthlyKeys[monthlyKeys.length - 1] || monthKey;
    growthType = 'monthly';
  }
  const growthPreviousKey = getPreviousPeriodKey(growthCurrentKey, growthType);

  const categoryRows = computeCostGrowthByCategory(
    receipts,
    lineItems,
    growthCurrentKey,
    growthPreviousKey,
    growthType
  );
  const subTypeRows = computeCostGrowthBySubType(
    receipts,
    lineItems,
    growthCurrentKey,
    growthPreviousKey,
    growthType
  );

  const currentGrowthLabel =
    growthType === 'monthly'
      ? getPeriodLabel(growthCurrentKey, 'monthly')
      : growthCurrentKey.replace(/^\d{4}-/, '');
  const previousGrowthLabel =
    growthType === 'monthly'
      ? getPeriodLabel(growthPreviousKey, 'monthly')
      : growthPreviousKey.replace(/^\d{4}-/, '');

  return {
    scope,
    periodLabel,
    dateRangeLabel,
    filenameSlug,
    isAllDates: scope === 'all',
    receiptCount: groupedReceipts.length,
    itemCount,
    summary,
    monthlyOverviews,
    growthComparison: {
      currentLabel: currentGrowthLabel,
      previousLabel: previousGrowthLabel,
      categoryRows,
      subTypeRows,
    },
    groupedReceipts,
    lineItemRows,
  };
}

// --- CSV Generator ---
const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const CSV_LEADING_WS_FORMULA_RE = /^[\s\u00A0\u200B-\u200D\uFEFF]+[=+\-@]/;

function escapeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  const str =
    CSV_FORMULA_PREFIX_RE.test(raw) || CSV_LEADING_WS_FORMULA_RE.test(raw)
      ? `'${raw}`
      : raw;
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(dataset: ExportDataset): string {
  const headerLine = EXPORT_LINE_ITEM_HEADERS.map(escapeCsvCell).join(',');
  const dataLines = dataset.lineItemRows.map((row) =>
    [
      row.purchaseDate,
      row.period,
      row.merchant,
      row.paymentMethodLabel,
      row.cashPortionAed.toFixed(2),
      row.cardPortionAed.toFixed(2),
      row.receiptTotalAed.toFixed(2),
      row.vatIncludedAed.toFixed(2),
      row.itemName,
      row.rawReceiptName,
      row.quantity,
      row.unitPriceAed.toFixed(2),
      row.lineTotalAed.toFixed(2),
      row.category,
      row.subType,
      row.notes,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}\r\n`;
}

export function downloadLedgerCsv(dataset: ExportDataset): void {
  const csv = buildCsvContent(dataset);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBrowserDownload(blob, `${dataset.filenameSlug}.csv`);
}

// --- Excel (.xlsx) Generator via SheetJS ---
function applyCurrencyFormat(
  ws: XLSX.WorkSheet,
  startRowZeroBased: number,
  endRowZeroBased: number,
  colIndices: number[]
) {
  for (let r = startRowZeroBased; r <= endRowZeroBased; r++) {
    for (const c of colIndices) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell && cell.t === 'n') {
        cell.z = '#,##0.00';
      }
    }
  }
}

export function buildXlsxWorkbook(dataset: ExportDataset): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Summary
  const summaryRows: (string | number)[][] = [
    ['Home Ledger — Financial Summary', '', ''],
    ['Report Period', dataset.dateRangeLabel, ''],
    ['Generated On', new Date().toISOString().slice(0, 10), ''],
    ['Bills / Line Items', `${dataset.receiptCount} bills · ${dataset.itemCount} line items`, ''],
    ['', '', ''],
    ['Metric', 'Amount (AED)', 'Notes & Rollover Detail'],
  ];

  const currencySummaryRowIndices: number[] = [];
  if (!dataset.isAllDates) {
    summaryRows.push([
      'Budget Target',
      dataset.summary.baseBudget,
      'Base budget configured for this period',
    ]);
    currencySummaryRowIndices.push(summaryRows.length - 1);

    summaryRows.push([
      'Carried In',
      dataset.summary.carriedIn,
      dataset.summary.carriedInSourceLabel
        ? `From ${dataset.summary.carriedInSourceLabel}`
        : 'No prior carryover applied',
    ]);
    currencySummaryRowIndices.push(summaryRows.length - 1);

    summaryRows.push([
      'Effective Available Budget',
      fromFils(toFils(dataset.summary.baseBudget) + toFils(dataset.summary.carriedIn)),
      'Budget Target + Carried In',
    ]);
    currencySummaryRowIndices.push(summaryRows.length - 1);
  }

  summaryRows.push(['Total Spent', dataset.summary.totalSpent, 'UAE VAT-inclusive total spend']);
  currencySummaryRowIndices.push(summaryRows.length - 1);

  summaryRows.push([
    'Spent by Card',
    dataset.summary.cardSpent,
    'Includes card portion of split bills',
  ]);
  currencySummaryRowIndices.push(summaryRows.length - 1);

  summaryRows.push([
    'Spent by Cash',
    dataset.summary.cashSpent,
    'Includes cash portion of split bills',
  ]);
  currencySummaryRowIndices.push(summaryRows.length - 1);

  if (!dataset.isAllDates) {
    summaryRows.push([
      dataset.summary.remaining >= 0 ? 'Remaining / Saved' : 'Over Budget',
      dataset.summary.remaining,
      dataset.summary.remaining >= 0 ? 'Under available budget' : 'Spent above available budget',
    ]);
    currencySummaryRowIndices.push(summaryRows.length - 1);

    summaryRows.push([
      'Carried Out',
      dataset.summary.carriedOut,
      dataset.summary.rolloverRuleNote,
    ]);
    currencySummaryRowIndices.push(summaryRows.length - 1);
  } else {
    summaryRows.push([
      'Rollover Rule',
      '',
      dataset.summary.rolloverRuleNote,
    ]);
  }

  summaryRows.push(['Summary Note', '', dataset.summary.summarySentence]);

  if (dataset.isAllDates && dataset.monthlyOverviews.length > 0) {
    summaryRows.push(['', '', '']);
    summaryRows.push(['Monthly Budget & Rollover Breakdown', '', '']);
    summaryRows.push([
      'Month',
      'Base Budget (AED)',
      'Carried In (AED)',
      'Total Spent (AED)',
      'Remaining (AED)',
      'Carried Out (AED)',
      'Rollover Rule',
    ]);
    for (const m of dataset.monthlyOverviews) {
      summaryRows.push([
        m.periodLabel,
        m.baseBudget,
        m.carriedIn,
        m.totalSpent,
        m.remaining,
        m.carriedOut,
        m.rolloverRuleNote,
      ]);
      const idx = summaryRows.length - 1;
      currencySummaryRowIndices.push(idx);
    }
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  for (const rIdx of currencySummaryRowIndices) {
    applyCurrencyFormat(wsSummary, rIdx, rIdx, [1, 2, 3, 4, 5]);
  }
  wsSummary['!cols'] = [
    { wch: 28 },
    { wch: 18 },
    { wch: 52 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 44 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  // Sheet 2: Line Items (numeric AED cells)
  const lineItemAoa: (string | number)[][] = [
    [...EXPORT_LINE_ITEM_HEADERS],
    ...dataset.lineItemRows.map((row) => [
      row.purchaseDate,
      row.period,
      row.merchant,
      row.paymentMethodLabel,
      row.cashPortionAed,
      row.cardPortionAed,
      row.receiptTotalAed,
      row.vatIncludedAed,
      row.itemName,
      row.rawReceiptName,
      row.quantity,
      row.unitPriceAed,
      row.lineTotalAed,
      row.category,
      row.subType,
      row.notes,
    ]),
  ];
  const wsLineItems = XLSX.utils.aoa_to_sheet(lineItemAoa);
  if (lineItemAoa.length > 1) {
    applyCurrencyFormat(wsLineItems, 1, lineItemAoa.length - 1, [4, 5, 6, 7, 11, 12]);
  }
  wsLineItems['!cols'] = [
    { wch: 14 }, // Purchase Date
    { wch: 11 }, // Period
    { wch: 26 }, // Merchant
    { wch: 15 }, // Payment Method
    { wch: 18 }, // Cash Portion (AED)
    { wch: 18 }, // Card Portion (AED)
    { wch: 18 }, // Receipt Total (AED)
    { wch: 18 }, // VAT Included (AED)
    { wch: 28 }, // Item Name
    { wch: 26 }, // Raw Receipt Name
    { wch: 10 }, // Quantity
    { wch: 16 }, // Unit Price (AED)
    { wch: 16 }, // Line Total (AED)
    { wch: 15 }, // Category
    { wch: 22 }, // Type
    { wch: 32 }, // Notes
  ];
  XLSX.utils.book_append_sheet(wb, wsLineItems, 'Line Items');

  // Sheet 3: Category & Type Growth
  const growthAoa: (string | number)[][] = [
    [
      `Cost Growth Comparison: ${dataset.growthComparison.currentLabel} vs. ${dataset.growthComparison.previousLabel}`,
      '',
      '',
      '',
      '',
      '',
    ],
    ['', '', '', '', '', ''],
    ['Cost Growth by Category', '', '', '', '', ''],
    ['Category', 'Previous (AED)', 'Current (AED)', 'Change (AED)', 'Change (%)'],
  ];

  const categoryStartRow = growthAoa.length;
  for (const row of dataset.growthComparison.categoryRows) {
    growthAoa.push([
      row.label,
      row.previousAmount,
      row.currentAmount,
      row.aedChange,
      row.percentChange === null ? 'New' : Number((row.percentChange / 100).toFixed(4)),
    ]);
  }
  const categoryEndRow = growthAoa.length - 1;

  growthAoa.push(['', '', '', '', '']);
  growthAoa.push(['Cost Growth by Type (Sub-category)', '', '', '', '', '']);
  growthAoa.push([
    'Type (Sub-category)',
    'Category',
    'Previous (AED)',
    'Current (AED)',
    'Change (AED)',
    'Change (%)',
  ]);

  const subTypeStartRow = growthAoa.length;
  for (const row of dataset.growthComparison.subTypeRows) {
    growthAoa.push([
      row.label,
      row.parentCategory ?? '',
      row.previousAmount,
      row.currentAmount,
      row.aedChange,
      row.percentChange === null ? 'New' : Number((row.percentChange / 100).toFixed(4)),
    ]);
  }
  const subTypeEndRow = growthAoa.length - 1;

  const wsGrowth = XLSX.utils.aoa_to_sheet(growthAoa);
  if (categoryEndRow >= categoryStartRow) {
    applyCurrencyFormat(wsGrowth, categoryStartRow, categoryEndRow, [1, 2, 3]);
    for (let r = categoryStartRow; r <= categoryEndRow; r++) {
      const addr = XLSX.utils.encode_cell({ r, c: 4 });
      if (wsGrowth[addr] && wsGrowth[addr].t === 'n') {
        wsGrowth[addr].z = '+0.0%;-0.0%;0.0%';
      }
    }
  }
  if (subTypeEndRow >= subTypeStartRow) {
    applyCurrencyFormat(wsGrowth, subTypeStartRow, subTypeEndRow, [2, 3, 4]);
    for (let r = subTypeStartRow; r <= subTypeEndRow; r++) {
      const addr = XLSX.utils.encode_cell({ r, c: 5 });
      if (wsGrowth[addr] && wsGrowth[addr].t === 'n') {
        wsGrowth[addr].z = '+0.0%;-0.0%;0.0%';
      }
    }
  }
  wsGrowth['!cols'] = [
    { wch: 24 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, wsGrowth, 'Category & Type Growth');

  return wb;
}

export function downloadLedgerXlsx(dataset: ExportDataset): void {
  const wb = buildXlsxWorkbook(dataset);
  XLSX.writeFile(wb, `${dataset.filenameSlug}.xlsx`);
}

// --- Printable A4 PDF Generator via jsPDF + jspdf-autotable ---
function getLastTableY(doc: jsPDF, fallbackY: number): number {
  const withTable = doc as unknown as { lastAutoTable?: { finalY?: number } };
  return typeof withTable.lastAutoTable?.finalY === 'number'
    ? withTable.lastAutoTable.finalY
    : fallbackY;
}

export function downloadLedgerPdf(dataset: ExportDataset): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  let cursorY = 16;

  // Title Banner
  doc.setFillColor(30, 107, 75); // #1E6B4B
  doc.rect(margin, cursorY, contentWidth, 1.4, 'F');
  cursorY += 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(28, 32, 30);
  doc.text('Home Ledger - Household Expense Report', margin, cursorY);
  cursorY += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(82, 88, 83);
  doc.text(
    `Period: ${dataset.dateRangeLabel}   |   ${dataset.receiptCount} ${
      dataset.receiptCount === 1 ? 'bill' : 'bills'
    }, ${dataset.itemCount} items`,
    margin,
    cursorY
  );
  cursorY += 5;
  doc.text(`Generated: ${formatReadableDate(new Date().toISOString())}`, margin, cursorY);
  cursorY += 7;

  // Budget & Rollover Summary Box
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(28, 32, 30);
  doc.text('Budget & Payment Summary', margin, cursorY);
  cursorY += 3;

  const summaryTableBody: string[][] = [];
  if (!dataset.isAllDates) {
    summaryTableBody.push([
      'Base Budget Target',
      formatAED(dataset.summary.baseBudget),
      'Carried In',
      dataset.summary.carriedInSourceLabel
        ? `${formatSignedAED(dataset.summary.carriedIn)} (from ${dataset.summary.carriedInSourceLabel})`
        : formatSignedAED(dataset.summary.carriedIn),
    ]);
    summaryTableBody.push([
      'Total Spent',
      formatAED(dataset.summary.totalSpent),
      dataset.summary.remaining >= 0 ? 'Remaining / Saved' : 'Over Budget',
      formatAED(Math.abs(dataset.summary.remaining)),
    ]);
    summaryTableBody.push([
      'Spent by Card',
      formatAED(dataset.summary.cardSpent),
      'Spent by Cash',
      formatAED(dataset.summary.cashSpent),
    ]);
    summaryTableBody.push([
      'Carried Out',
      formatAED(dataset.summary.carriedOut),
      'Rollover Rule',
      dataset.summary.rolloverRuleNote,
    ]);
  } else {
    summaryTableBody.push([
      'Total Spent (All Dates)',
      formatAED(dataset.summary.totalSpent),
      'Bills & Items',
      `${dataset.receiptCount} bills / ${dataset.itemCount} items`,
    ]);
    summaryTableBody.push([
      'Spent by Card',
      formatAED(dataset.summary.cardSpent),
      'Spent by Cash',
      formatAED(dataset.summary.cashSpent),
    ]);
  }

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    theme: 'grid',
    body: summaryTableBody,
    styles: {
      fontSize: 9,
      cellPadding: 2.5,
      textColor: [28, 32, 30],
      lineColor: [229, 224, 216],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [250, 248, 244], cellWidth: 38 },
      1: { halign: 'right', cellWidth: 38 },
      2: { fontStyle: 'bold', fillColor: [250, 248, 244], cellWidth: 38 },
      3: { halign: 'left', cellWidth: contentWidth - 114 },
    },
  });

  cursorY = getLastTableY(doc, cursorY) + 3;

  // Plain-English Rollover Summary Sentence Box
  const sentenceLines = doc.splitTextToSize(dataset.summary.summarySentence, contentWidth - 8);
  const sentenceBoxHeight = Math.max(10, sentenceLines.length * 4.6 + 4.5);
  doc.setFillColor(236, 245, 240);
  doc.setDrawColor(198, 223, 209);
  doc.roundedRect(margin, cursorY, contentWidth, sentenceBoxHeight, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(22, 83, 57);
  doc.text(sentenceLines, margin + 4, cursorY + 5.5);
  cursorY += sentenceBoxHeight + 8;

  // Cost Growth Summary Tables
  if (dataset.growthComparison.categoryRows.length > 0) {
    if (cursorY > pageHeight - 55) {
      doc.addPage();
      cursorY = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(28, 32, 30);
    doc.text(
      `Cost Growth by Category (${dataset.growthComparison.currentLabel} vs. ${dataset.growthComparison.previousLabel})`,
      margin,
      cursorY
    );
    cursorY += 3;

    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      showHead: 'everyPage',
      head: [
        [
          'Category',
          dataset.growthComparison.previousLabel,
          dataset.growthComparison.currentLabel,
          'Change (AED)',
          'Change (%)',
        ],
      ],
      body: dataset.growthComparison.categoryRows.map((row) => [
        row.label,
        formatAED(row.previousAmount),
        formatAED(row.currentAmount),
        formatSignedAED(row.aedChange),
        formatPercentChange(row.percentChange),
      ]),
      styles: {
        fontSize: 8.5,
        cellPadding: 2.2,
        textColor: [28, 32, 30],
        lineColor: [229, 224, 216],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [30, 107, 75],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      columnStyles: {
        0: { cellWidth: 46 },
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right', fontStyle: 'bold' },
        4: { halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && (data.column.index === 3 || data.column.index === 4)) {
          const row = dataset.growthComparison.categoryRows[data.row.index];
          if (row) {
            if (row.aedChange > 0) data.cell.styles.textColor = [180, 35, 24];
            else if (row.aedChange < 0) data.cell.styles.textColor = [22, 83, 57];
          }
        }
      },
    });
    cursorY = getLastTableY(doc, cursorY) + 7;
  }

  if (dataset.growthComparison.subTypeRows.length > 0) {
    if (cursorY > pageHeight - 55) {
      doc.addPage();
      cursorY = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(28, 32, 30);
    doc.text(
      `Cost Growth by Type (${dataset.growthComparison.currentLabel} vs. ${dataset.growthComparison.previousLabel})`,
      margin,
      cursorY
    );
    cursorY += 3;

    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      showHead: 'everyPage',
      head: [
        [
          'Type',
          'Category',
          dataset.growthComparison.previousLabel,
          dataset.growthComparison.currentLabel,
          'Change (AED)',
          'Change (%)',
        ],
      ],
      body: dataset.growthComparison.subTypeRows.map((row) => [
        row.label,
        row.parentCategory ?? '',
        formatAED(row.previousAmount),
        formatAED(row.currentAmount),
        formatSignedAED(row.aedChange),
        formatPercentChange(row.percentChange),
      ]),
      styles: {
        fontSize: 8.5,
        cellPadding: 2.2,
        textColor: [28, 32, 30],
        lineColor: [229, 224, 216],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [30, 107, 75],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
      columnStyles: {
        0: { cellWidth: 40 },
        1: { cellWidth: 26 },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right', fontStyle: 'bold' },
        5: { halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && (data.column.index === 4 || data.column.index === 5)) {
          const row = dataset.growthComparison.subTypeRows[data.row.index];
          if (row) {
            if (row.aedChange > 0) data.cell.styles.textColor = [180, 35, 24];
            else if (row.aedChange < 0) data.cell.styles.textColor = [22, 83, 57];
          }
        }
      },
    });
    cursorY = getLastTableY(doc, cursorY) + 9;
  }

  // Itemized Receipt Ledger (Oldest Bills First in Chronological Order)
  if (cursorY > pageHeight - 45) {
    doc.addPage();
    cursorY = 16;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(28, 32, 30);
  doc.text('Itemized Receipt Ledger (Oldest First)', margin, cursorY);
  cursorY += 5;

  for (const { receipt, items } of dataset.groupedReceipts) {
    if (cursorY > pageHeight - 40) {
      doc.addPage();
      cursorY = 16;
    }

    const taxInc = isReceiptTaxInclusive(receipt);
    const paymentLabel =
      receipt.paymentMethod === 'split'
        ? `Split (Cash ${formatAED(receipt.paymentBreakdown.cashAmount)} + Card ${formatAED(
            receipt.paymentBreakdown.cardAmount
          )})`
        : formatPaymentMethodLabel(receipt.paymentMethod);

    const vatNote = taxInc
      ? receipt.tax > 0
        ? `Includes VAT ${formatAED(receipt.tax)} (VAT included)`
        : 'VAT included'
      : `VAT added: ${formatAED(receipt.tax)}`;

    // Receipt header strip
    doc.setFillColor(246, 243, 236);
    doc.setDrawColor(222, 216, 206);
    doc.roundedRect(margin, cursorY, contentWidth, 12.5, 1.2, 1.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(28, 32, 30);
    doc.text(receipt.merchant, margin + 3, cursorY + 4.8);

    doc.setFont('helvetica', 'bold');
    doc.text(formatAED(receipt.total), pageWidth - margin - 3, cursorY + 4.8, {
      align: 'right',
    });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(82, 88, 83);
    doc.text(
      `${formatReadableDate(receipt.purchaseDate)}   |   ${paymentLabel}`,
      margin + 3,
      cursorY + 9.8
    );
    doc.text(vatNote, pageWidth - margin - 3, cursorY + 9.8, { align: 'right' });

    cursorY += 13.5;

    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      showHead: 'everyPage',
      head: [['Item', 'Category', 'Type', 'Qty', 'Unit (AED)', 'Total (AED)']],
      body:
        items.length > 0
          ? items.map((item) => [
              item.rawName && item.rawName !== item.cleanName
                ? `${item.cleanName}\n(${item.rawName})`
                : item.cleanName,
              item.category,
              item.subType,
              String(item.quantity),
              fromFils(toFils(item.unitPrice)).toFixed(2),
              fromFils(toFils(item.lineTotal)).toFixed(2),
            ])
          : [['(No itemized lines recorded)', '-', '-', '1', '0.00', fromFils(toFils(receipt.total)).toFixed(2)]],
      styles: {
        fontSize: 8.2,
        cellPadding: 2,
        textColor: [28, 32, 30],
        lineColor: [236, 231, 223],
        lineWidth: 0.15,
      },
      headStyles: {
        fillColor: [239, 235, 226],
        textColor: [28, 32, 30],
        fontStyle: 'bold',
      },
      columnStyles: {
        0: { cellWidth: 62 },
        1: { cellWidth: 26 },
        2: { cellWidth: 34 },
        3: { halign: 'right', cellWidth: 14 },
        4: { halign: 'right', cellWidth: 23 },
        5: { halign: 'right', fontStyle: 'bold', cellWidth: 23 },
      },
    });

    cursorY = getLastTableY(doc, cursorY) + 2;

    if (receipt.notes) {
      if (cursorY > pageHeight - 16) {
        doc.addPage();
        cursorY = 16;
      }
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.2);
      doc.setTextColor(82, 88, 83);
      const noteLines = doc.splitTextToSize(`Note: ${receipt.notes}`, contentWidth);
      doc.text(noteLines, margin + 2, cursorY + 2.5);
      cursorY += noteLines.length * 3.8 + 2;
    }

    cursorY += 5;
  }

  // Footer Page Numbers on Every Page
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(229, 224, 216);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(107, 113, 107);
    doc.text(`Home Ledger  |  ${dataset.periodLabel}`, margin, pageHeight - 7);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, pageHeight - 7, {
      align: 'right',
    });
  }

  doc.save(`${dataset.filenameSlug}.pdf`);
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}
