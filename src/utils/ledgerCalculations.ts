import {
  BudgetPeriod,
  BudgetPeriodType,
  CATEGORY_TAXONOMY,
  CategoryName,
  ItemAlias,
  LedgerFilterState,
  LineItem,
  Receipt,
  SubTypeName,
} from '../types/ledger';

// --- Integer Fils Arithmetic (1 AED = 100 fils) ---
export function toFils(aedAmount: number): number {
  if (!Number.isFinite(aedAmount)) return 0;
  return Math.round((aedAmount + Number.EPSILON) * 100);
}

export function fromFils(fils: number): number {
  if (!Number.isFinite(fils)) return 0;
  return Math.round(fils) / 100;
}

export function roundCurrency(value: number): number {
  return fromFils(toFils(value));
}

export function formatFilsAsAED(fils: number): string {
  return formatAED(fromFils(fils));
}

export function formatAED(amount: number): string {
  const safe = fromFils(toFils(amount));
  return `AED ${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSignedAED(amount: number): string {
  const fils = toFils(amount);
  if (fils > 0) return `+${formatFilsAsAED(fils)}`;
  if (fils < 0) return `-${formatFilsAsAED(Math.abs(fils))}`;
  return formatAED(0);
}

export function formatPercentChange(pct: number | null): string {
  if (pct === null) return 'New';
  const rounded = Math.round(pct * 10) / 10;
  if (rounded > 0) return `+${rounded.toFixed(1)}%`;
  if (rounded < 0) return `${rounded.toFixed(1)}%`;
  return '0.0%';
}

export function formatReadableDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function toDateInputValue(isoString: string): string {
  const todayStr = new Date().toISOString().slice(0, 10);
  if (!isoString) return todayStr;
  const match = isoString.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return todayStr;
  return date.toISOString().slice(0, 10);
}

export function getPeriodLabel(periodKey: string, periodType: BudgetPeriodType): string {
  if (periodType === 'monthly') {
    const [yearStr, monthStr] = periodKey.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    if (!Number.isFinite(year) || !Number.isFinite(month)) return periodKey;
    const date = new Date(year, month - 1, 1);
    return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  const match = periodKey.match(/^(\d{4})-W(\d{2})$/);
  if (!match) return periodKey;
  const year = Number(match[1]);
  const week = Number(match[2]);
  // ISO week Monday calculation
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - jan4Day + 1);
  const start = new Date(week1Monday);
  start.setUTCDate(week1Monday.getUTCDate() + (week - 1) * 7);
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 6);
  const fmt = (d: Date) =>
    d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `Week ${week} · ${fmt(start)} – ${fmt(end)}`;
}

export function getShortMonthLabel(periodKey: string): string {
  const [yearStr, monthStr] = periodKey.split('-');
  const date = new Date(Number(yearStr), Number(monthStr) - 1, 1);
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

export function getPeriodKeyFromDate(
  isoString: string,
  periodType: BudgetPeriodType
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';

  if (periodType === 'monthly') {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  }

  const temp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = temp.getUTCDay() || 7;
  temp.setUTCDate(temp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((temp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${temp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function getPreviousPeriodKey(
  periodKey: string,
  periodType: BudgetPeriodType
): string {
  if (periodType === 'monthly') {
    const [yearStr, monthStr] = periodKey.split('-');
    let year = Number(yearStr);
    let month = Number(monthStr) - 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    return `${year}-${String(month).padStart(2, '0')}`;
  }

  const [yearStr, weekPart] = periodKey.split('-W');
  const year = Number(yearStr);
  const week = Number(weekPart);
  if (week > 1) {
    return `${year}-W${String(week - 1).padStart(2, '0')}`;
  }
  return `${year - 1}-W52`;
}

export function getNextPeriodKey(
  periodKey: string,
  periodType: BudgetPeriodType
): string {
  if (periodType === 'monthly') {
    const [yearStr, monthStr] = periodKey.split('-');
    let year = Number(yearStr);
    let month = Number(monthStr) + 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    return `${year}-${String(month).padStart(2, '0')}`;
  }

  const [yearStr, weekPart] = periodKey.split('-W');
  const year = Number(yearStr);
  const week = Number(weekPart);
  if (week < 52) {
    return `${year}-W${String(week + 1).padStart(2, '0')}`;
  }
  return `${year + 1}-W01`;
}

export function getReceiptsForPeriod(
  receipts: Receipt[],
  periodKey: string,
  periodType: BudgetPeriodType = 'monthly'
): Receipt[] {
  return receipts
    .filter((r) => getPeriodKeyFromDate(r.purchaseDate, periodType) === periodKey)
    .sort((a, b) => new Date(b.purchaseDate).getTime() - new Date(a.purchaseDate).getTime());
}

export function getCurrentCalendarMonthKey(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function getAvailableMonthlyKeys(
  receipts: Receipt[],
  budgetPeriods: BudgetPeriod[]
): string[] {
  const keys = new Set<string>();
  for (const bp of budgetPeriods) {
    if (bp.periodType === 'monthly' && bp.periodKey) keys.add(bp.periodKey);
  }
  for (const r of receipts) {
    const k = getPeriodKeyFromDate(r.purchaseDate, 'monthly');
    if (k) keys.add(k);
  }
  return Array.from(keys).sort();
}

export function getNextSuggestedMonthKey(existingMonthlyKeys: string[]): string {
  if (existingMonthlyKeys.length === 0) {
    return getCurrentCalendarMonthKey();
  }
  const latest = existingMonthlyKeys[existingMonthlyKeys.length - 1];
  return getNextPeriodKey(latest, 'monthly');
}

export function isReceiptTaxInclusive(
  receipt: Pick<Receipt, 'currency' | 'taxInclusive'> | undefined
): boolean {
  if (!receipt) return true;
  if (typeof receipt.taxInclusive === 'boolean') return receipt.taxInclusive;
  return receipt.currency === 'AED';
}

// --- Receipt & Line-Item Fils Math ---
export interface ReceiptMathCheck {
  lineItemsSumFils: number;
  taxFils: number;
  taxInclusive: boolean;
  expectedTotalFils: number;
  receiptTotalFils: number;
  differenceFils: number;
  hasMismatch: boolean;
}

export function computeReceiptMathCheck(
  lineItemTotals: number[],
  taxAmount: number,
  receiptTotal: number,
  taxInclusive = true
): ReceiptMathCheck {
  const lineItemsSumFils = lineItemTotals.reduce((acc, val) => acc + toFils(val), 0);
  const taxFils = toFils(taxAmount);
  const expectedTotalFils = taxInclusive ? lineItemsSumFils : lineItemsSumFils + taxFils;
  const receiptTotalFils = toFils(receiptTotal);
  const differenceFils = receiptTotalFils - expectedTotalFils;

  return {
    lineItemsSumFils,
    taxFils,
    taxInclusive,
    expectedTotalFils,
    receiptTotalFils,
    differenceFils,
    hasMismatch: differenceFils !== 0,
  };
}

export interface PeriodRolloverCalculation {
  effectiveBudget: number;
  baseBudget: number;
  carriedIn: number;
  carriedInSourceKey?: string;
  carriedInSourceLabel?: string;
  spent: number;
  remaining: number;
  carriedOut: number;
  status: 'under' | 'exact' | 'over';
  summarySentence: string;
}

export function calculateRollover(
  budgetPeriod: BudgetPeriod | undefined,
  totalSpent: number,
  cadenceLabel: 'month' | 'week'
): PeriodRolloverCalculation {
  const spentFils = toFils(totalSpent);

  if (!budgetPeriod) {
    return {
      effectiveBudget: 0,
      baseBudget: 0,
      carriedIn: 0,
      spent: fromFils(spentFils),
      remaining: fromFils(-spentFils),
      carriedOut: 0,
      status: spentFils > 0 ? 'over' : 'exact',
      summarySentence: `You spent ${formatFilsAsAED(spentFils)} this ${cadenceLabel}. No budget target is set for this ${cadenceLabel} yet.`,
    };
  }

  const baseBudgetFils = toFils(budgetPeriod.budgetAmount);
  const carriedInFils = toFils(budgetPeriod.carriedInAmount);
  const effectiveBudgetFils = baseBudgetFils + carriedInFils;
  const remainingFils = effectiveBudgetFils - spentFils;

  const periodType: BudgetPeriodType = cadenceLabel === 'month' ? 'monthly' : 'weekly';
  const nextPeriodKey = getNextPeriodKey(budgetPeriod.periodKey, periodType);
  const nextLabel =
    periodType === 'monthly'
      ? getPeriodLabel(nextPeriodKey, 'monthly')
      : `next week (${nextPeriodKey.replace(/^\d{4}-/, '')})`;

  let carriedOutFils = 0;

  if (budgetPeriod.rolloverEnabled && budgetPeriod.rolloverMode !== 'none') {
    if (remainingFils > 0) {
      if (budgetPeriod.rolloverMode === 'full') {
        carriedOutFils = remainingFils;
      } else if (budgetPeriod.rolloverMode === 'capped') {
        const capFils = Math.max(0, toFils(budgetPeriod.rolloverCapAmount));
        carriedOutFils = Math.min(remainingFils, capFils);
      }
    } else if (remainingFils < 0) {
      // Explicitly clamp negative carryover to AED 0.00 unless deficit rollover is enabled
      carriedOutFils = budgetPeriod.deficitRolloverEnabled ? remainingFils : 0;
    }
  }

  const carriedInSourceLabel = budgetPeriod.carriedInSourceKey
    ? getPeriodLabel(budgetPeriod.carriedInSourceKey, periodType)
    : undefined;

  let summarySentence = '';
  if (remainingFils > 0) {
    if (!budgetPeriod.rolloverEnabled || budgetPeriod.rolloverMode === 'none') {
      summarySentence = `You saved ${formatFilsAsAED(remainingFils)} this ${cadenceLabel}. Rollover is OFF, so your budget resets to your base target in ${nextLabel}.`;
    } else if (budgetPeriod.rolloverMode === 'capped' && remainingFils > carriedOutFils) {
      summarySentence = `You saved ${formatFilsAsAED(remainingFils)} this ${cadenceLabel}. Rollover is capped at ${formatAED(budgetPeriod.rolloverCapAmount)}, so ${formatFilsAsAED(carriedOutFils)} carries into ${nextLabel}.`;
    } else {
      summarySentence = `You saved ${formatFilsAsAED(remainingFils)}. Because rollover is ON, ${formatFilsAsAED(carriedOutFils)} carries into ${nextLabel}.`;
    }
  } else if (remainingFils === 0) {
    summarySentence = `You matched your ${formatFilsAsAED(effectiveBudgetFils)} budget exactly this ${cadenceLabel}, with AED 0.00 left to carry into ${nextLabel}.`;
  } else {
    const overFils = Math.abs(remainingFils);
    if (
      budgetPeriod.rolloverEnabled &&
      budgetPeriod.rolloverMode !== 'none' &&
      budgetPeriod.deficitRolloverEnabled
    ) {
      summarySentence = `You spent ${formatFilsAsAED(overFils)} over your ${formatFilsAsAED(effectiveBudgetFils)} budget. Deficit rollover is ON, so -${formatFilsAsAED(overFils)} carries into ${nextLabel}.`;
    } else {
      summarySentence = `You spent ${formatFilsAsAED(overFils)} over your ${formatFilsAsAED(effectiveBudgetFils)} budget. Negative balances clamp to AED 0.00, so AED 0.00 carries into ${nextLabel}.`;
    }
  }

  return {
    effectiveBudget: fromFils(effectiveBudgetFils),
    baseBudget: fromFils(baseBudgetFils),
    carriedIn: fromFils(carriedInFils),
    carriedInSourceKey: budgetPeriod.carriedInSourceKey,
    carriedInSourceLabel,
    spent: fromFils(spentFils),
    remaining: fromFils(remainingFils),
    carriedOut: fromFils(carriedOutFils),
    status: remainingFils > 0 ? 'under' : remainingFils < 0 ? 'over' : 'exact',
    summarySentence,
  };
}

export function syncBudgetRolloverChain(
  budgetPeriods: BudgetPeriod[],
  receipts: Receipt[]
): BudgetPeriod[] {
  const byId = new Map(budgetPeriods.map((bp) => [bp.id, { ...bp }]));

  const syncCadence = (periodType: BudgetPeriodType) => {
    const list = Array.from(byId.values())
      .filter((bp) => bp.periodType === periodType)
      .sort((a, b) => a.periodKey.localeCompare(b.periodKey));

    let runningCarryFils = 0;
    let previousKey: string | undefined;

    for (const bp of list) {
      const periodReceipts = getReceiptsForPeriod(receipts, bp.periodKey, periodType);
      const spentFils = periodReceipts.reduce((sum, r) => sum + toFils(r.total), 0);

      const updated: BudgetPeriod = {
        ...bp,
        carriedInAmount: previousKey ? fromFils(runningCarryFils) : fromFils(toFils(bp.carriedInAmount)),
        carriedInSourceKey: previousKey && runningCarryFils !== 0 ? previousKey : undefined,
      };

      const calc = calculateRollover(
        updated,
        fromFils(spentFils),
        periodType === 'monthly' ? 'month' : 'week'
      );
      updated.carriedOutAmount = calc.carriedOut;
      byId.set(updated.id, updated);

      runningCarryFils = toFils(calc.carriedOut);
      previousKey = updated.periodKey;
    }
  };

  syncCadence('monthly');
  syncCadence('weekly');

  return Array.from(byId.values());
}

export interface PeriodSummaryMetrics {
  totalSpent: number;
  cardSpent: number;
  cashSpent: number;
  receiptCount: number;
  itemCount: number;
  rollover: PeriodRolloverCalculation;
}

export function getAvailableWeeklyKeys(
  receipts: Receipt[],
  budgetPeriods: BudgetPeriod[]
): string[] {
  const keys = new Set<string>();
  for (const bp of budgetPeriods) {
    if (bp.periodType === 'weekly' && bp.periodKey) keys.add(bp.periodKey);
  }
  for (const r of receipts) {
    const k = getPeriodKeyFromDate(r.purchaseDate, 'weekly');
    if (k) keys.add(k);
  }
  return Array.from(keys).sort();
}

export function getReceiptCashAndCardFils(receipt: Receipt): {
  cashFils: number;
  cardFils: number;
} {
  if (receipt.paymentMethod === 'cash') {
    return {
      cashFils: toFils(receipt.paymentBreakdown.cashAmount || receipt.total),
      cardFils: 0,
    };
  }
  if (receipt.paymentMethod === 'card') {
    return {
      cashFils: 0,
      cardFils: toFils(receipt.paymentBreakdown.cardAmount || receipt.total),
    };
  }
  if (receipt.paymentMethod === 'split') {
    return {
      cashFils: toFils(receipt.paymentBreakdown.cashAmount),
      cardFils: toFils(receipt.paymentBreakdown.cardAmount),
    };
  }
  return { cashFils: 0, cardFils: 0 };
}

export function getReceiptPeriodSummary(
  receipts: Receipt[],
  lineItems: LineItem[],
  periodKey: string,
  budgetPeriod: BudgetPeriod | undefined,
  periodType: BudgetPeriodType = 'monthly'
): PeriodSummaryMetrics {
  const periodReceipts = getReceiptsForPeriod(receipts, periodKey, periodType);
  const receiptIds = new Set(periodReceipts.map((r) => r.id));

  let totalFils = 0;
  let cardFils = 0;
  let cashFils = 0;

  for (const r of periodReceipts) {
    totalFils += toFils(r.total);
    const split = getReceiptCashAndCardFils(r);
    cashFils += split.cashFils;
    cardFils += split.cardFils;
  }

  const itemCount = lineItems.filter((li) => receiptIds.has(li.receiptId)).length;
  const rollover = calculateRollover(
    budgetPeriod,
    fromFils(totalFils),
    periodType === 'monthly' ? 'month' : 'week'
  );

  return {
    totalSpent: fromFils(totalFils),
    cardSpent: fromFils(cardFils),
    cashSpent: fromFils(cashFils),
    receiptCount: periodReceipts.length,
    itemCount,
    rollover,
  };
}

export function filterReceipts(
  receipts: Receipt[],
  lineItems: LineItem[],
  filters: LedgerFilterState
): Receipt[] {
  const itemsByReceipt = new Map<string, LineItem[]>();
  for (const item of lineItems) {
    const existing = itemsByReceipt.get(item.receiptId) ?? [];
    existing.push(item);
    itemsByReceipt.set(item.receiptId, existing);
  }

  const query = filters.searchQuery.trim().toLowerCase();

  return receipts
    .filter((receipt) => {
      if (getPeriodKeyFromDate(receipt.purchaseDate, 'monthly') !== filters.periodKey) {
        return false;
      }

      if (filters.paymentMethod !== 'all' && receipt.paymentMethod !== filters.paymentMethod) {
        return false;
      }

      const items = itemsByReceipt.get(receipt.id) ?? [];

      if (filters.category !== 'all') {
        const hasCategory = items.some((item) => item.category === filters.category);
        if (!hasCategory) return false;
      }

      if (query.length > 0) {
        const matchesMerchant = receipt.merchant.toLowerCase().includes(query);
        const matchesNotes = receipt.notes.toLowerCase().includes(query);
        const matchesItem = items.some(
          (item) =>
            item.cleanName.toLowerCase().includes(query) ||
            item.rawName.toLowerCase().includes(query) ||
            item.subType.toLowerCase().includes(query) ||
            item.category.toLowerCase().includes(query)
        );
        if (!matchesMerchant && !matchesNotes && !matchesItem) return false;
      }

      return true;
    })
    .sort((a, b) => new Date(b.purchaseDate).getTime() - new Date(a.purchaseDate).getTime());
}

/**
 * Returns line-item spend in integer fils.
 * When taxInclusive is true (UAE retail default), lineTotal already includes VAT.
 * When taxInclusive is false, distributes receipt tax proportionally across line items.
 */
export function getLineItemTaxInclusiveFils(
  item: LineItem,
  receipt: Receipt | undefined
): number {
  const lineFils = toFils(item.lineTotal);
  if (!receipt || isReceiptTaxInclusive(receipt)) {
    return lineFils;
  }
  const subtotalFils = toFils(receipt.subtotal);
  const taxFils = toFils(receipt.tax);
  if (subtotalFils <= 0 || taxFils <= 0) {
    return lineFils;
  }
  const taxShareFils = Math.round((lineFils / subtotalFils) * taxFils);
  return lineFils + taxShareFils;
}

export interface CostGrowthRow {
  label: string;
  parentCategory?: CategoryName;
  previousAmount: number;
  currentAmount: number;
  aedChange: number;
  percentChange: number | null;
}

export function computeCostGrowthByCategory(
  receipts: Receipt[],
  lineItems: LineItem[],
  currentPeriodKey: string,
  previousPeriodKey: string,
  periodType: BudgetPeriodType = 'monthly'
): CostGrowthRow[] {
  const receiptMap = new Map(receipts.map((r) => [r.id, r]));
  const categories = Object.keys(CATEGORY_TAXONOMY) as CategoryName[];

  const currentFilsMap = new Map<CategoryName, number>();
  const previousFilsMap = new Map<CategoryName, number>();

  for (const cat of categories) {
    currentFilsMap.set(cat, 0);
    previousFilsMap.set(cat, 0);
  }

  for (const item of lineItems) {
    const receipt = receiptMap.get(item.receiptId);
    if (!receipt) continue;
    const itemPeriod = getPeriodKeyFromDate(receipt.purchaseDate, periodType);
    const amountFils = getLineItemTaxInclusiveFils(item, receipt);

    if (itemPeriod === currentPeriodKey) {
      currentFilsMap.set(item.category, (currentFilsMap.get(item.category) ?? 0) + amountFils);
    } else if (itemPeriod === previousPeriodKey) {
      previousFilsMap.set(item.category, (previousFilsMap.get(item.category) ?? 0) + amountFils);
    }
  }

  return categories
    .map((category) => {
      const previousFils = previousFilsMap.get(category) ?? 0;
      const currentFils = currentFilsMap.get(category) ?? 0;
      const changeFils = currentFils - previousFils;
      const percentChange =
        previousFils > 0 ? ((currentFils - previousFils) / previousFils) * 100 : null;

      return {
        label: category,
        previousAmount: fromFils(previousFils),
        currentAmount: fromFils(currentFils),
        aedChange: fromFils(changeFils),
        percentChange,
      };
    })
    .filter((row) => row.previousAmount > 0 || row.currentAmount > 0)
    .sort((a, b) => Math.abs(b.aedChange) - Math.abs(a.aedChange));
}

export function computeCostGrowthBySubType(
  receipts: Receipt[],
  lineItems: LineItem[],
  currentPeriodKey: string,
  previousPeriodKey: string,
  periodType: BudgetPeriodType = 'monthly'
): CostGrowthRow[] {
  const receiptMap = new Map(receipts.map((r) => [r.id, r]));

  const currentFilsMap = new Map<SubTypeName, number>();
  const previousFilsMap = new Map<SubTypeName, number>();
  const parentCategoryMap = new Map<SubTypeName, CategoryName>();

  for (const [cat, subTypes] of Object.entries(CATEGORY_TAXONOMY) as [
    CategoryName,
    SubTypeName[],
  ][]) {
    for (const sub of subTypes) {
      parentCategoryMap.set(sub, cat);
    }
  }

  for (const item of lineItems) {
    const receipt = receiptMap.get(item.receiptId);
    if (!receipt) continue;
    const itemPeriod = getPeriodKeyFromDate(receipt.purchaseDate, periodType);
    const amountFils = getLineItemTaxInclusiveFils(item, receipt);

    if (itemPeriod === currentPeriodKey) {
      currentFilsMap.set(item.subType, (currentFilsMap.get(item.subType) ?? 0) + amountFils);
    } else if (itemPeriod === previousPeriodKey) {
      previousFilsMap.set(item.subType, (previousFilsMap.get(item.subType) ?? 0) + amountFils);
    }
  }

  const allSubTypes = new Set<SubTypeName>([
    ...currentFilsMap.keys(),
    ...previousFilsMap.keys(),
  ]);

  return Array.from(allSubTypes)
    .map((subType) => {
      const previousFils = previousFilsMap.get(subType) ?? 0;
      const currentFils = currentFilsMap.get(subType) ?? 0;
      const changeFils = currentFils - previousFils;
      const percentChange =
        previousFils > 0 ? ((currentFils - previousFils) / previousFils) * 100 : null;

      return {
        label: subType,
        parentCategory: parentCategoryMap.get(subType),
        previousAmount: fromFils(previousFils),
        currentAmount: fromFils(currentFils),
        aedChange: fromFils(changeFils),
        percentChange,
      };
    })
    .filter((row) => row.previousAmount > 0 || row.currentAmount > 0)
    .sort((a, b) => b.aedChange - a.aedChange);
}

export interface CostGrowthDrillDownItem {
  lineItem: LineItem;
  receipt: Receipt;
  effectiveAmountFils: number;
  effectiveAmount: number;
  taxInclusive: boolean;
}

export interface CostGrowthDrillDownData {
  kind: 'category' | 'subType';
  label: string;
  parentCategory?: CategoryName;
  currentPeriodKey: string;
  previousPeriodKey: string;
  periodType: BudgetPeriodType;
  previousTotalFils: number;
  currentTotalFils: number;
  changeFils: number;
  percentChange: number | null;
  currentItems: CostGrowthDrillDownItem[];
  previousItems: CostGrowthDrillDownItem[];
}

export function buildCostGrowthDrillDown(params: {
  receipts: Receipt[];
  lineItems: LineItem[];
  kind: 'category' | 'subType';
  label: string;
  parentCategory?: CategoryName;
  currentPeriodKey: string;
  previousPeriodKey: string;
  periodType: BudgetPeriodType;
}): CostGrowthDrillDownData {
  const {
    receipts,
    lineItems,
    kind,
    label,
    parentCategory,
    currentPeriodKey,
    previousPeriodKey,
    periodType,
  } = params;

  const receiptMap = new Map(receipts.map((r) => [r.id, r]));
  const currentItems: CostGrowthDrillDownItem[] = [];
  const previousItems: CostGrowthDrillDownItem[] = [];
  let currentTotalFils = 0;
  let previousTotalFils = 0;

  for (const item of lineItems) {
    const matches = kind === 'category' ? item.category === label : item.subType === label;
    if (!matches) continue;

    const receipt = receiptMap.get(item.receiptId);
    if (!receipt) continue;

    const itemPeriod = getPeriodKeyFromDate(receipt.purchaseDate, periodType);
    if (itemPeriod !== currentPeriodKey && itemPeriod !== previousPeriodKey) {
      continue;
    }

    const effectiveAmountFils = getLineItemTaxInclusiveFils(item, receipt);
    const entry: CostGrowthDrillDownItem = {
      lineItem: item,
      receipt,
      effectiveAmountFils,
      effectiveAmount: fromFils(effectiveAmountFils),
      taxInclusive: isReceiptTaxInclusive(receipt),
    };

    if (itemPeriod === currentPeriodKey) {
      currentItems.push(entry);
      currentTotalFils += effectiveAmountFils;
    } else {
      previousItems.push(entry);
      previousTotalFils += effectiveAmountFils;
    }
  }

  const sortNewestFirst = (a: CostGrowthDrillDownItem, b: CostGrowthDrillDownItem) => {
    const timeDiff =
      new Date(b.receipt.purchaseDate).getTime() - new Date(a.receipt.purchaseDate).getTime();
    if (timeDiff !== 0) return timeDiff;
    return b.effectiveAmountFils - a.effectiveAmountFils;
  };

  currentItems.sort(sortNewestFirst);
  previousItems.sort(sortNewestFirst);

  const changeFils = currentTotalFils - previousTotalFils;
  const percentChange =
    previousTotalFils > 0 ? ((currentTotalFils - previousTotalFils) / previousTotalFils) * 100 : null;

  return {
    kind,
    label,
    parentCategory,
    currentPeriodKey,
    previousPeriodKey,
    periodType,
    previousTotalFils,
    currentTotalFils,
    changeFils,
    percentChange,
    currentItems,
    previousItems,
  };
}

// --- Sankey Cashflow Graph Builders (Exact Integer Fils) ---
export type SankeyNodeTone =
  | 'budget'
  | 'spend'
  | 'saved'
  | 'over'
  | 'cash'
  | 'card'
  | 'category'
  | 'subType'
  | 'other';

export interface SankeyNodeData {
  id: string;
  column: 0 | 1 | 2;
  label: string;
  amountFils: number;
  sharePct: number;
  tone: SankeyNodeTone;
}

export interface SankeyLinkData {
  id: string;
  sourceId: string;
  targetId: string;
  sourceLabel: string;
  targetLabel: string;
  amountFils: number;
  sharePct: number;
  tone: SankeyNodeTone;
}

export interface SankeyFlowGraph {
  title: string;
  subtitle: string;
  rootMode: 'budget' | 'spend';
  rootAmountFils: number;
  effectiveBudgetFils: number;
  totalSpentFils: number;
  remainingFils: number;
  overBudgetFils: number;
  nodes: SankeyNodeData[];
  links: SankeyLinkData[];
}

function allocateFilsByWeights(totalToAllocateFils: number, weightsFils: number[]): number[] {
  const sumWeights = weightsFils.reduce((acc, w) => acc + Math.max(0, w), 0);
  if (totalToAllocateFils <= 0 || sumWeights <= 0) {
    return weightsFils.map(() => 0);
  }

  const raw = weightsFils.map((w) => (Math.max(0, w) * totalToAllocateFils) / sumWeights);
  const floored = raw.map((val) => Math.floor(val));
  let remainder = totalToAllocateFils - floored.reduce((acc, v) => acc + v, 0);

  const rankedIndices = raw
    .map((val, idx) => ({ idx, frac: val - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);

  for (let i = 0; i < rankedIndices.length && remainder > 0; i++) {
    floored[rankedIndices[i].idx] += 1;
    remainder -= 1;
  }

  return floored;
}

export function buildCategorySubTypeSankey(params: {
  receipts: Receipt[];
  lineItems: LineItem[];
  periodKey: string;
  budgetPeriod: BudgetPeriod | undefined;
  periodType: BudgetPeriodType;
}): SankeyFlowGraph {
  const { receipts, lineItems, periodKey, budgetPeriod, periodType } = params;
  const periodReceipts = getReceiptsForPeriod(receipts, periodKey, periodType);
  const receiptMap = new Map(periodReceipts.map((r) => [r.id, r]));

  const summary = getReceiptPeriodSummary(
    receipts,
    lineItems,
    periodKey,
    budgetPeriod,
    periodType
  );
  const effectiveBudgetFils = toFils(summary.rollover.effectiveBudget);
  const totalSpentFils = toFils(summary.totalSpent);
  const hasBudget = effectiveBudgetFils > 0;
  const remainingFils = hasBudget ? Math.max(0, effectiveBudgetFils - totalSpentFils) : 0;
  const overBudgetFils = hasBudget ? Math.max(0, totalSpentFils - effectiveBudgetFils) : 0;

  const useBudgetRoot = hasBudget && overBudgetFils === 0;
  const rootMode: 'budget' | 'spend' = useBudgetRoot ? 'budget' : 'spend';
  const rootAmountFils = useBudgetRoot ? effectiveBudgetFils : totalSpentFils;
  const denominator = rootAmountFils > 0 ? rootAmountFils : 1;

  const catTotals = new Map<string, number>();
  const subTypeTotals = new Map<string, { category: string; subType: string; fils: number }>();
  let itemsTotalFils = 0;

  for (const item of lineItems) {
    const receipt = receiptMap.get(item.receiptId);
    if (!receipt) continue;
    const itemFils = getLineItemTaxInclusiveFils(item, receipt);
    if (itemFils <= 0) continue;
    itemsTotalFils += itemFils;
    catTotals.set(item.category, (catTotals.get(item.category) ?? 0) + itemFils);

    const subKey = `${item.category}::${item.subType}`;
    const existing = subTypeTotals.get(subKey);
    if (existing) {
      existing.fils += itemFils;
    } else {
      subTypeTotals.set(subKey, {
        category: item.category,
        subType: item.subType,
        fils: itemFils,
      });
    }
  }

  // If a receipt total was manually adjusted away from sum of items, reconcile without distorting categories
  const residualFils = totalSpentFils - itemsTotalFils;
  if (residualFils > 0) {
    catTotals.set('Other / Unitemized', (catTotals.get('Other / Unitemized') ?? 0) + residualFils);
    subTypeTotals.set('Other / Unitemized::Receipt Adjustment', {
      category: 'Other / Unitemized',
      subType: 'Receipt Adjustment',
      fils: residualFils,
    });
  }

  const nodes: SankeyNodeData[] = [];
  const links: SankeyLinkData[] = [];

  if (rootAmountFils <= 0) {
    return {
      title: 'Category & Sub-Type Flow',
      subtitle: 'Budget or spend flowing through Categories into Sub-Types.',
      rootMode,
      rootAmountFils: 0,
      effectiveBudgetFils,
      totalSpentFils,
      remainingFils,
      overBudgetFils,
      nodes,
      links,
    };
  }

  const rootId = 'root-flow';
  const rootLabel = useBudgetRoot ? 'Available Budget' : 'Total Spend';
  nodes.push({
    id: rootId,
    column: 0,
    label: rootLabel,
    amountFils: rootAmountFils,
    sharePct: 100,
    tone: useBudgetRoot ? 'budget' : 'spend',
  });

  const sortedCategories = Array.from(catTotals.entries()).sort((a, b) => b[1] - a[1]);
  for (const [catName, catFils] of sortedCategories) {
    if (catFils <= 0) continue;
    const catId = `cat-${catName}`;
    const catTone: SankeyNodeTone = catName === 'Other / Unitemized' ? 'other' : 'category';
    nodes.push({
      id: catId,
      column: 1,
      label: catName,
      amountFils: catFils,
      sharePct: (catFils / denominator) * 100,
      tone: catTone,
    });
    links.push({
      id: `${rootId}->${catId}`,
      sourceId: rootId,
      targetId: catId,
      sourceLabel: rootLabel,
      targetLabel: catName,
      amountFils: catFils,
      sharePct: (catFils / denominator) * 100,
      tone: catTone,
    });
  }

  if (useBudgetRoot && remainingFils > 0) {
    const savedId = 'col1-saved';
    nodes.push({
      id: savedId,
      column: 1,
      label: 'Remaining / Saved',
      amountFils: remainingFils,
      sharePct: (remainingFils / denominator) * 100,
      tone: 'saved',
    });
    links.push({
      id: `${rootId}->${savedId}`,
      sourceId: rootId,
      targetId: savedId,
      sourceLabel: rootLabel,
      targetLabel: 'Remaining / Saved',
      amountFils: remainingFils,
      sharePct: (remainingFils / denominator) * 100,
      tone: 'saved',
    });
  }

  const sortedSubTypes = Array.from(subTypeTotals.values()).sort((a, b) => b.fils - a.fils);
  for (const entry of sortedSubTypes) {
    if (entry.fils <= 0) continue;
    const catId = `cat-${entry.category}`;
    const subId = `sub-${entry.category}-${entry.subType}`;
    const subTone: SankeyNodeTone =
      entry.category === 'Other / Unitemized' ? 'other' : 'subType';
    nodes.push({
      id: subId,
      column: 2,
      label: entry.subType,
      amountFils: entry.fils,
      sharePct: (entry.fils / denominator) * 100,
      tone: subTone,
    });
    links.push({
      id: `${catId}->${subId}`,
      sourceId: catId,
      targetId: subId,
      sourceLabel: entry.category,
      targetLabel: entry.subType,
      amountFils: entry.fils,
      sharePct: (entry.fils / denominator) * 100,
      tone: subTone,
    });
  }

  return {
    title: 'Category & Sub-Type Flow',
    subtitle: 'How your budget flows across Categories into exact item Sub-Types.',
    rootMode,
    rootAmountFils,
    effectiveBudgetFils,
    totalSpentFils,
    remainingFils,
    overBudgetFils,
    nodes,
    links,
  };
}

export function buildPaymentMethodSankey(params: {
  receipts: Receipt[];
  lineItems: LineItem[];
  periodKey: string;
  budgetPeriod: BudgetPeriod | undefined;
  periodType: BudgetPeriodType;
}): SankeyFlowGraph {
  const { receipts, lineItems, periodKey, budgetPeriod, periodType } = params;
  const periodReceipts = getReceiptsForPeriod(receipts, periodKey, periodType);
  const itemsByReceipt = new Map<string, LineItem[]>();
  for (const item of lineItems) {
    const list = itemsByReceipt.get(item.receiptId) ?? [];
    list.push(item);
    itemsByReceipt.set(item.receiptId, list);
  }

  const summary = getReceiptPeriodSummary(
    receipts,
    lineItems,
    periodKey,
    budgetPeriod,
    periodType
  );
  const effectiveBudgetFils = toFils(summary.rollover.effectiveBudget);
  const totalSpentFils = toFils(summary.totalSpent);
  const hasBudget = effectiveBudgetFils > 0;
  const remainingFils = hasBudget ? Math.max(0, effectiveBudgetFils - totalSpentFils) : 0;
  const overBudgetFils = hasBudget ? Math.max(0, totalSpentFils - effectiveBudgetFils) : 0;

  const useBudgetRoot = hasBudget && overBudgetFils === 0;
  const rootMode: 'budget' | 'spend' = useBudgetRoot ? 'budget' : 'spend';
  const rootAmountFils = useBudgetRoot ? effectiveBudgetFils : totalSpentFils;
  const denominator = rootAmountFils > 0 ? rootAmountFils : 1;

  const cashToCat = new Map<string, number>();
  const cardToCat = new Map<string, number>();
  const otherToCat = new Map<string, number>();

  for (const receipt of periodReceipts) {
    const receiptTotalFils = toFils(receipt.total);
    if (receiptTotalFils <= 0) continue;

    const rItems = itemsByReceipt.get(receipt.id) ?? [];
    const catWeights = new Map<string, number>();
    let itemsSumFils = 0;
    for (const item of rItems) {
      const f = getLineItemTaxInclusiveFils(item, receipt);
      if (f <= 0) continue;
      itemsSumFils += f;
      catWeights.set(item.category, (catWeights.get(item.category) ?? 0) + f);
    }

    const residual = receiptTotalFils - itemsSumFils;
    if (residual > 0) {
      catWeights.set(
        'Other / Unitemized',
        (catWeights.get('Other / Unitemized') ?? 0) + residual
      );
    }

    const catEntries = Array.from(catWeights.entries());
    if (catEntries.length === 0) continue;

    const { cashFils, cardFils } = getReceiptCashAndCardFils(receipt);
    const otherFils = Math.max(0, receiptTotalFils - (cashFils + cardFils));
    const weights = catEntries.map(([, w]) => w);

    // Allocate Cash portion across categories, Card portion, and Other portion using exact integer fils
    const cashAlloc = allocateFilsByWeights(cashFils, weights);
    const cardAlloc = allocateFilsByWeights(cardFils, weights);
    const otherAlloc = allocateFilsByWeights(otherFils, weights);

    catEntries.forEach(([catName], idx) => {
      if (cashAlloc[idx] > 0) {
        cashToCat.set(catName, (cashToCat.get(catName) ?? 0) + cashAlloc[idx]);
      }
      if (cardAlloc[idx] > 0) {
        cardToCat.set(catName, (cardToCat.get(catName) ?? 0) + cardAlloc[idx]);
      }
      if (otherAlloc[idx] > 0) {
        otherToCat.set(catName, (otherToCat.get(catName) ?? 0) + otherAlloc[idx]);
      }
    });
  }

  const totalCashFils = Array.from(cashToCat.values()).reduce((a, b) => a + b, 0);
  const totalCardFils = Array.from(cardToCat.values()).reduce((a, b) => a + b, 0);
  const totalOtherFils = Array.from(otherToCat.values()).reduce((a, b) => a + b, 0);

  const nodes: SankeyNodeData[] = [];
  const links: SankeyLinkData[] = [];

  if (rootAmountFils <= 0) {
    return {
      title: 'Payment Method Flow',
      subtitle: 'Cash and Card (including split bills) mapped into Categories.',
      rootMode,
      rootAmountFils: 0,
      effectiveBudgetFils,
      totalSpentFils,
      remainingFils,
      overBudgetFils,
      nodes,
      links,
    };
  }

  const rootId = 'pm-root';
  const rootLabel = useBudgetRoot ? 'Available Budget' : 'Total Spend';
  nodes.push({
    id: rootId,
    column: 0,
    label: rootLabel,
    amountFils: rootAmountFils,
    sharePct: 100,
    tone: useBudgetRoot ? 'budget' : 'spend',
  });

  const methods: { id: string; label: string; fils: number; tone: SankeyNodeTone; map: Map<string, number> }[] = [
    { id: 'pm-card', label: 'Card', fils: totalCardFils, tone: 'card', map: cardToCat },
    { id: 'pm-cash', label: 'Cash', fils: totalCashFils, tone: 'cash', map: cashToCat },
  ];
  if (totalOtherFils > 0) {
    methods.push({
      id: 'pm-other',
      label: 'Other / Unspecified',
      fils: totalOtherFils,
      tone: 'other',
      map: otherToCat,
    });
  }

  const catTotals = new Map<string, number>();
  for (const m of methods) {
    if (m.fils <= 0) continue;
    nodes.push({
      id: m.id,
      column: 1,
      label: m.label,
      amountFils: m.fils,
      sharePct: (m.fils / denominator) * 100,
      tone: m.tone,
    });
    links.push({
      id: `${rootId}->${m.id}`,
      sourceId: rootId,
      targetId: m.id,
      sourceLabel: rootLabel,
      targetLabel: m.label,
      amountFils: m.fils,
      sharePct: (m.fils / denominator) * 100,
      tone: m.tone,
    });

    for (const [catName, catFils] of m.map.entries()) {
      if (catFils <= 0) continue;
      catTotals.set(catName, (catTotals.get(catName) ?? 0) + catFils);
      links.push({
        id: `${m.id}->pm-cat-${catName}`,
        sourceId: m.id,
        targetId: `pm-cat-${catName}`,
        sourceLabel: m.label,
        targetLabel: catName,
        amountFils: catFils,
        sharePct: (catFils / denominator) * 100,
        tone: m.tone,
      });
    }
  }

  if (useBudgetRoot && remainingFils > 0) {
    const savedId = 'pm-saved';
    nodes.push({
      id: savedId,
      column: 1,
      label: 'Remaining / Saved',
      amountFils: remainingFils,
      sharePct: (remainingFils / denominator) * 100,
      tone: 'saved',
    });
    links.push({
      id: `${rootId}->${savedId}`,
      sourceId: rootId,
      targetId: savedId,
      sourceLabel: rootLabel,
      targetLabel: 'Remaining / Saved',
      amountFils: remainingFils,
      sharePct: (remainingFils / denominator) * 100,
      tone: 'saved',
    });
  }

  const sortedCats = Array.from(catTotals.entries()).sort((a, b) => b[1] - a[1]);
  for (const [catName, catFils] of sortedCats) {
    nodes.push({
      id: `pm-cat-${catName}`,
      column: 2,
      label: catName,
      amountFils: catFils,
      sharePct: (catFils / denominator) * 100,
      tone: catName === 'Other / Unitemized' ? 'other' : 'category',
    });
  }

  return {
    title: 'Payment Method Flow',
    subtitle: 'Cash and Card (split bills allocated in exact fils) flowing into Categories.',
    rootMode,
    rootAmountFils,
    effectiveBudgetFils,
    totalSpentFils,
    remainingFils,
    overBudgetFils,
    nodes,
    links,
  };
}

// --- Category Spike Line Chart Builders (Monthly & Weekly Drill-Down) ---
export interface CategoryTrendPoint {
  key: string;
  label: string;
  shortLabel: string;
  amountFils: number;
  isSpike: boolean;
  pctVsAverage: number | null;
}

export interface CategoryTrendSeries {
  category: CategoryName;
  totalFils: number;
  averageFils: number;
  peakFils: number;
  peakLabel: string | null;
  spikeCount: number;
  points: CategoryTrendPoint[];
}

export interface CategoryTrendResult {
  mode: 'monthly' | 'weekly';
  monthKey?: string;
  buckets: { key: string; label: string; shortLabel: string }[];
  series: CategoryTrendSeries[];
}

export function buildCategoryMonthlyTrends(
  receipts: Receipt[],
  lineItems: LineItem[],
  budgetPeriods: BudgetPeriod[]
): CategoryTrendResult {
  const monthKeys = getAvailableMonthlyKeys(receipts, budgetPeriods);
  const buckets = monthKeys.map((key) => ({
    key,
    label: getPeriodLabel(key, 'monthly'),
    shortLabel: getShortMonthLabel(key),
  }));

  const receiptMap = new Map(receipts.map((r) => [r.id, r]));
  const categories = Object.keys(CATEGORY_TAXONOMY) as CategoryName[];
  const sums = new Map<CategoryName, Map<string, number>>();
  for (const cat of categories) {
    sums.set(cat, new Map());
  }

  for (const item of lineItems) {
    const receipt = receiptMap.get(item.receiptId);
    if (!receipt) continue;
    const mk = getPeriodKeyFromDate(receipt.purchaseDate, 'monthly');
    if (!mk) continue;
    const amountFils = getLineItemTaxInclusiveFils(item, receipt);
    const catMap = sums.get(item.category);
    if (catMap) {
      catMap.set(mk, (catMap.get(mk) ?? 0) + amountFils);
    }
  }

  const series: CategoryTrendSeries[] = categories.map((category) => {
    const catMap = sums.get(category)!;
    const totalFils = buckets.reduce((sum, b) => sum + (catMap.get(b.key) ?? 0), 0);
    const nonZeroCount = buckets.filter((b) => (catMap.get(b.key) ?? 0) > 0).length;
    const divisor = buckets.length > 0 ? buckets.length : 1;
    const averageFils = Math.round(totalFils / divisor);

    let peakFils = 0;
    let peakLabel: string | null = null;
    let spikeCount = 0;

    const points: CategoryTrendPoint[] = buckets.map((b) => {
      const amountFils = catMap.get(b.key) ?? 0;
      if (amountFils > peakFils) {
        peakFils = amountFils;
        peakLabel = b.shortLabel;
      }
      const pctVsAverage =
        averageFils > 0 ? ((amountFils - averageFils) / averageFils) * 100 : null;
      const isSpike =
        nonZeroCount >= 2 &&
        amountFils > 0 &&
        averageFils > 0 &&
        amountFils >= Math.round(averageFils * 1.2) &&
        amountFils - averageFils >= 100;
      if (isSpike) spikeCount += 1;

      return {
        key: b.key,
        label: b.label,
        shortLabel: b.shortLabel,
        amountFils,
        isSpike,
        pctVsAverage,
      };
    });

    return {
      category,
      totalFils,
      averageFils,
      peakFils,
      peakLabel,
      spikeCount,
      points,
    };
  });

  return {
    mode: 'monthly',
    buckets,
    series,
  };
}

export function buildCategoryWeeklyTrends(
  receipts: Receipt[],
  lineItems: LineItem[],
  monthKey: string
): CategoryTrendResult {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const daysInMonth =
    Number.isFinite(year) && Number.isFinite(month)
      ? new Date(year, month, 0).getDate()
      : 31;
  const shortMonth =
    Number.isFinite(year) && Number.isFinite(month)
      ? new Date(year, month - 1, 1).toLocaleDateString('en-US', { month: 'short' })
      : monthKey;

  const weekDefs: { key: string; startDay: number; endDay: number }[] = [
    { key: 'w1', startDay: 1, endDay: 7 },
    { key: 'w2', startDay: 8, endDay: 14 },
    { key: 'w3', startDay: 15, endDay: 21 },
    { key: 'w4', startDay: 22, endDay: 28 },
  ];
  if (daysInMonth > 28) {
    weekDefs.push({ key: 'w5', startDay: 29, endDay: daysInMonth });
  }

  const buckets = weekDefs.map((w, idx) => ({
    key: w.key,
    label: `Week ${idx + 1} (${shortMonth} ${w.startDay}–${w.endDay})`,
    shortLabel: `Wk ${idx + 1} (${w.startDay}–${w.endDay})`,
  }));

  const monthReceipts = getReceiptsForPeriod(receipts, monthKey, 'monthly');
  const receiptMap = new Map(monthReceipts.map((r) => [r.id, r]));
  const categories = Object.keys(CATEGORY_TAXONOMY) as CategoryName[];
  const sums = new Map<CategoryName, Map<string, number>>();
  for (const cat of categories) {
    sums.set(cat, new Map());
  }

  for (const item of lineItems) {
    const receipt = receiptMap.get(item.receiptId);
    if (!receipt) continue;
    const dateStr = toDateInputValue(receipt.purchaseDate);
    const day = Number(dateStr.split('-')[2] ?? '1');
    const weekIdx = Math.min(weekDefs.length - 1, Math.max(0, Math.floor((day - 1) / 7)));
    const wKey = weekDefs[weekIdx].key;
    const amountFils = getLineItemTaxInclusiveFils(item, receipt);
    const catMap = sums.get(item.category);
    if (catMap) {
      catMap.set(wKey, (catMap.get(wKey) ?? 0) + amountFils);
    }
  }

  const series: CategoryTrendSeries[] = categories.map((category) => {
    const catMap = sums.get(category)!;
    const totalFils = buckets.reduce((sum, b) => sum + (catMap.get(b.key) ?? 0), 0);
    const nonZeroCount = buckets.filter((b) => (catMap.get(b.key) ?? 0) > 0).length;
    const divisor = buckets.length > 0 ? buckets.length : 1;
    const averageFils = Math.round(totalFils / divisor);

    let peakFils = 0;
    let peakLabel: string | null = null;
    let spikeCount = 0;

    const points: CategoryTrendPoint[] = buckets.map((b) => {
      const amountFils = catMap.get(b.key) ?? 0;
      if (amountFils > peakFils) {
        peakFils = amountFils;
        peakLabel = b.shortLabel;
      }
      const pctVsAverage =
        averageFils > 0 ? ((amountFils - averageFils) / averageFils) * 100 : null;
      const isSpike =
        nonZeroCount >= 2 &&
        amountFils > 0 &&
        averageFils > 0 &&
        amountFils >= Math.round(averageFils * 1.2) &&
        amountFils - averageFils >= 100;
      if (isSpike) spikeCount += 1;

      return {
        key: b.key,
        label: b.label,
        shortLabel: b.shortLabel,
        amountFils,
        isSpike,
        pctVsAverage,
      };
    });

    return {
      category,
      totalFils,
      averageFils,
      peakFils,
      peakLabel,
      spikeCount,
      points,
    };
  });

  return {
    mode: 'weekly',
    monthKey,
    buckets,
    series,
  };
}

// --- Create New Month Rollover Preview Helper ---
export interface NewMonthRolloverPreview {
  previousPeriodKey?: string;
  previousPeriodLabel?: string;
  previousRemainingFils: number;
  carriedInFils: number;
  baseBudgetFils: number;
  effectiveBudgetFils: number;
  explanationText: string;
}

export function previewNewMonthRollover(params: {
  receipts: Receipt[];
  budgetPeriods: BudgetPeriod[];
  targetMonthKey: string;
  budgetAmount: number;
}): NewMonthRolloverPreview {
  const { receipts, budgetPeriods, targetMonthKey, budgetAmount } = params;
  const baseBudgetFils = Math.max(0, toFils(budgetAmount));
  const synced = syncBudgetRolloverChain(budgetPeriods, receipts);

  const priorMonths = synced
    .filter((bp) => bp.periodType === 'monthly' && bp.periodKey < targetMonthKey)
    .sort((a, b) => a.periodKey.localeCompare(b.periodKey));

  const immediatePrevKey = getPreviousPeriodKey(targetMonthKey, 'monthly');
  const prevBudget =
    priorMonths.find((bp) => bp.periodKey === immediatePrevKey) ??
    priorMonths[priorMonths.length - 1];

  if (!prevBudget) {
    return {
      previousRemainingFils: 0,
      carriedInFils: 0,
      baseBudgetFils,
      effectiveBudgetFils: baseBudgetFils,
      explanationText: `Starting fresh in ${getPeriodLabel(
        targetMonthKey,
        'monthly'
      )} with a base target of ${formatFilsAsAED(baseBudgetFils)}.`,
    };
  }

  const prevReceipts = getReceiptsForPeriod(receipts, prevBudget.periodKey, 'monthly');
  const prevSpentFils = prevReceipts.reduce((sum, r) => sum + toFils(r.total), 0);
  const prevCalc = calculateRollover(prevBudget, fromFils(prevSpentFils), 'month');
  const carriedInFils = toFils(prevCalc.carriedOut);
  const effectiveBudgetFils = baseBudgetFils + carriedInFils;
  const prevLabel = getPeriodLabel(prevBudget.periodKey, 'monthly');

  let explanationText: string;
  if (!prevBudget.rolloverEnabled || prevBudget.rolloverMode === 'none') {
    explanationText = `${prevLabel} has rollover OFF, so AED 0.00 carries forward. Available budget starts at ${formatFilsAsAED(
      effectiveBudgetFils
    )}.`;
  } else if (carriedInFils > 0) {
    explanationText = `${prevLabel} saved ${formatFilsAsAED(
      toFils(prevCalc.remaining)
    )}. Applying ${prevLabel}'s rollover rule carries +${formatFilsAsAED(
      carriedInFils
    )} forward, giving ${formatFilsAsAED(effectiveBudgetFils)} available.`;
  } else if (carriedInFils < 0) {
    explanationText = `${prevLabel} ended ${formatFilsAsAED(
      Math.abs(toFils(prevCalc.remaining))
    )} over budget with deficit rollover ON, carrying -${formatFilsAsAED(
      Math.abs(carriedInFils)
    )} into ${getPeriodLabel(targetMonthKey, 'monthly')}.`;
  } else if (prevCalc.remaining < 0) {
    explanationText = `${prevLabel} spent over budget, and negative carryover clamps to AED 0.00. Available budget starts at ${formatFilsAsAED(
      effectiveBudgetFils
    )}.`;
  } else {
    explanationText = `${prevLabel} balanced to AED 0.00 remaining, so available budget starts at ${formatFilsAsAED(
      effectiveBudgetFils
    )}.`;
  }

  return {
    previousPeriodKey: prevBudget.periodKey,
    previousPeriodLabel: prevLabel,
    previousRemainingFils: toFils(prevCalc.remaining),
    carriedInFils,
    baseBudgetFils,
    effectiveBudgetFils,
    explanationText,
  };
}

// --- Item Alias Normalization & Matching ---
export function normalizeItemName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function toAliasDocId(normalizedName: string): string {
  const safe = normalizedName
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);
  return safe ? `alias-${safe}` : `alias-${Date.now()}`;
}

export function findMatchingItemAlias(
  itemName: string,
  aliases: ItemAlias[]
): ItemAlias | undefined {
  const norm = normalizeItemName(itemName);
  if (norm.length < 2) return undefined;

  const exact = aliases.find((a) => a.normalizedName === norm);
  if (exact) return exact;

  // Also match partial staple words when length >= 3 (e.g. "milk" -> "fresh full cream milk (2l)")
  if (norm.length >= 3) {
    return aliases.find(
      (a) => a.normalizedName.includes(norm) || norm.includes(a.normalizedName)
    );
  }
  return undefined;
}
