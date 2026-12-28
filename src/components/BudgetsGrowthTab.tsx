import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarPlus,
  ChevronRight,
  Download,
  Minus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  BudgetPeriod,
  BudgetPeriodType,
  CategoryName,
  LineItem,
  Receipt,
  RolloverMode,
} from '../types/ledger';
import {
  CostGrowthRow,
  buildCategorySubTypeSankey,
  buildCostGrowthDrillDown,
  buildPaymentMethodSankey,
  computeCostGrowthByCategory,
  computeCostGrowthBySubType,
  formatAED,
  formatPercentChange,
  formatSignedAED,
  getAvailableMonthlyKeys,
  getAvailableWeeklyKeys,
  getPeriodLabel,
  getPreviousPeriodKey,
  getReceiptPeriodSummary,
} from '../utils/ledgerCalculations';
import { CategorySpikeLineChart } from './CategorySpikeLineChart';
import { ConfirmDialog } from './ConfirmDialog';
import { CostGrowthDrillDownDrawer } from './CostGrowthDrillDownDrawer';
import { ExportReportModal } from './ExportReportModal';
import { SankeyFlowCard } from './SankeyFlowCard';

interface BudgetsGrowthTabProps {
  accountEmail?: string | null;
  receipts: Receipt[];
  lineItems: LineItem[];
  budgetPeriods: BudgetPeriod[];
  selectedMonthKey: string;
  onSelectMonthKey: (key: string) => void;
  onUpdateBudgetPeriod: (updated: BudgetPeriod) => Promise<void>;
  onCreateBudgetPeriod: (created: BudgetPeriod) => Promise<void>;
  onOpenCreateMonth: () => void;
  onClearAllData: () => Promise<void>;
}

interface GrowthSectionProps {
  title: string;
  subtitle: string;
  rows: CostGrowthRow[];
  currentLabel: string;
  previousLabel: string;
  showParentCategory?: boolean;
  onSelectRow: (row: CostGrowthRow) => void;
}

const GrowthBarAndTableSection: React.FC<GrowthSectionProps> = ({
  title,
  subtitle,
  rows,
  currentLabel,
  previousLabel,
  showParentCategory = false,
  onSelectRow,
}) => {
  const maxVal = useMemo(() => {
    let max = 0;
    for (const r of rows) {
      if (r.currentAmount > max) max = r.currentAmount;
      if (r.previousAmount > max) max = r.previousAmount;
    }
    return max > 0 ? max : 1;
  }, [rows]);

  return (
    <section className="bg-white border border-[#E5E0D8] rounded-xl p-5 sm:p-7 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#1C201E]">
            {title}
          </h2>
          <p className="text-base text-[#525853] mt-1">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-sm font-medium text-[#525853]">
          <span className="inline-flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded-xs bg-[#A8A196] inline-block" aria-hidden="true" />
            <span>{previousLabel}</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded-xs bg-[#1E6B4B] inline-block" aria-hidden="true" />
            <span>{currentLabel}</span>
          </span>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="text-base text-[#525853] py-6">
          No bills recorded in these two periods yet.
        </p>
      ) : (
        <>
          <div className="space-y-2 pt-1">
            {rows.map((row) => {
              const prevWidthPct = Math.max(
                row.previousAmount > 0 ? 2 : 0,
                (row.previousAmount / maxVal) * 100
              );
              const currWidthPct = Math.max(
                row.currentAmount > 0 ? 2 : 0,
                (row.currentAmount / maxVal) * 100
              );
              const isIncrease = row.aedChange > 0;
              const isDecrease = row.aedChange < 0;

              return (
                <button
                  key={row.label}
                  type="button"
                  onClick={() => onSelectRow(row)}
                  aria-label={`Inspect ${row.label} items (${formatSignedAED(row.aedChange)}, ${formatPercentChange(row.percentChange)})`}
                  className="w-full min-h-[44px] text-left space-y-1.5 rounded-lg px-3 py-2.5 -mx-3 hover:bg-[#FAF8F4] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] group"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className="text-base font-medium text-[#1C201E] group-hover:text-[#1E6B4B] transition-colors">
                        {row.label}
                      </span>
                      {showParentCategory && row.parentCategory && (
                        <span className="text-sm text-[#6B716B]">({row.parentCategory})</span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`tabular-money text-sm font-semibold inline-flex items-center gap-1 ${
                          isIncrease
                            ? 'text-[#B42318]'
                            : isDecrease
                              ? 'text-[#165339]'
                              : 'text-[#525853]'
                        }`}
                      >
                        {isIncrease ? (
                          <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                        ) : isDecrease ? (
                          <ArrowDownRight className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Minus className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span>
                          {formatSignedAED(row.aedChange)} ({formatPercentChange(row.percentChange)})
                        </span>
                      </span>
                      <ChevronRight
                        className="w-4 h-4 text-[#767B75] group-hover:text-[#1E6B4B] transition-colors"
                        aria-hidden="true"
                      />
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center gap-3">
                      <div className="flex-1 h-3 bg-[#F3EFE7] rounded-sm overflow-hidden">
                        <div
                          className="h-full bg-[#A8A196] rounded-sm transition-all duration-300"
                          style={{ width: `${prevWidthPct}%` }}
                        />
                      </div>
                      <span className="tabular-money text-sm text-[#525853] w-24 text-right shrink-0">
                        {formatAED(row.previousAmount)}
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="flex-1 h-3 bg-[#F3EFE7] rounded-sm overflow-hidden">
                        <div
                          className={`h-full rounded-sm transition-all duration-300 ${
                            isIncrease ? 'bg-[#B45309]' : 'bg-[#1E6B4B]'
                          }`}
                          style={{ width: `${currWidthPct}%` }}
                        />
                      </div>
                      <span className="tabular-money text-sm font-semibold text-[#1C201E] w-24 text-right shrink-0">
                        {formatAED(row.currentAmount)}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-4 border-t border-[#ECE7DF] overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[560px]">
              <thead>
                <tr className="border-b border-[#DED8CE] text-sm font-semibold text-[#525853]">
                  <th scope="col" className="py-2.5 pr-4">
                    {showParentCategory ? 'Item Type' : 'Category'}
                  </th>
                  <th scope="col" className="py-2.5 px-3 text-right">
                    {previousLabel}
                  </th>
                  <th scope="col" className="py-2.5 px-3 text-right">
                    {currentLabel}
                  </th>
                  <th scope="col" className="py-2.5 px-3 text-right">
                    Change (AED)
                  </th>
                  <th scope="col" className="py-2.5 pl-3 text-right">
                    Change (%)
                  </th>
                  <th scope="col" className="py-2.5 pl-2 w-8">
                    <span className="sr-only">Inspect items</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE7DF]">
                {rows.map((row) => {
                  const isIncrease = row.aedChange > 0;
                  const isDecrease = row.aedChange < 0;
                  const toneClass = isIncrease
                    ? 'text-[#B42318]'
                    : isDecrease
                      ? 'text-[#165339]'
                      : 'text-[#525853]';

                  return (
                    <tr
                      key={row.label}
                      className="text-base text-[#1C201E] hover:bg-[#FAF8F4] transition-colors"
                    >
                      <td className="py-1.5 pr-4">
                        <button
                          type="button"
                          onClick={() => onSelectRow(row)}
                          className="w-full min-h-[44px] py-1.5 text-left rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] hover:text-[#1E6B4B] transition-colors"
                        >
                          <span className="font-medium block">{row.label}</span>
                          {showParentCategory && row.parentCategory && (
                            <span className="block text-sm text-[#6B716B]">
                              {row.parentCategory}
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="py-3 px-3 text-right tabular-money text-[#525853]">
                        {formatAED(row.previousAmount)}
                      </td>
                      <td className="py-3 px-3 text-right tabular-money font-semibold">
                        {formatAED(row.currentAmount)}
                      </td>
                      <td className={`py-3 px-3 text-right tabular-money font-semibold ${toneClass}`}>
                        {formatSignedAED(row.aedChange)}
                      </td>
                      <td className={`py-3 pl-3 text-right tabular-money font-semibold ${toneClass}`}>
                        {formatPercentChange(row.percentChange)}
                      </td>
                      <td className="py-3 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectRow(row)}
                          aria-label={`Inspect ${row.label} purchases`}
                          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#525853] hover:text-[#1E6B4B] hover:bg-[#ECF5F0] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
                        >
                          <ChevronRight className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
};

export const BudgetsGrowthTab: React.FC<BudgetsGrowthTabProps> = ({
  accountEmail,
  receipts,
  lineItems,
  budgetPeriods,
  selectedMonthKey,
  onSelectMonthKey,
  onUpdateBudgetPeriod,
  onCreateBudgetPeriod,
  onOpenCreateMonth,
  onClearAllData,
}) => {
  const [periodType, setPeriodType] = useState<BudgetPeriodType>('monthly');
  const [selectedWeeklyKey, setSelectedWeeklyKey] = useState<string>('');
  const [isEditingTarget, setIsEditingTarget] = useState(false);
  const [budgetDraft, setBudgetDraft] = useState('');
  const [showRolloverSettings, setShowRolloverSettings] = useState(true);

  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [selectedDrillDown, setSelectedDrillDown] = useState<{
    kind: 'category' | 'subType';
    label: string;
    parentCategory?: CategoryName;
  } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  const monthlyOptions = useMemo(
    () => getAvailableMonthlyKeys(receipts, budgetPeriods),
    [receipts, budgetPeriods]
  );

  const weeklyOptions = useMemo(
    () => getAvailableWeeklyKeys(receipts, budgetPeriods),
    [receipts, budgetPeriods]
  );

  useEffect(() => {
    if (weeklyOptions.length === 0) {
      if (selectedWeeklyKey !== '') setSelectedWeeklyKey('');
    } else if (!selectedWeeklyKey || !weeklyOptions.includes(selectedWeeklyKey)) {
      setSelectedWeeklyKey(weeklyOptions[weeklyOptions.length - 1]);
    }
  }, [weeklyOptions, selectedWeeklyKey]);

  const effectiveMonthlyKey =
    selectedMonthKey && monthlyOptions.includes(selectedMonthKey)
      ? selectedMonthKey
      : monthlyOptions[monthlyOptions.length - 1] ?? '';

  const periodOptions = periodType === 'monthly' ? monthlyOptions : weeklyOptions;
  const activePeriodKey = periodType === 'monthly' ? effectiveMonthlyKey : selectedWeeklyKey;
  const previousPeriodKey = activePeriodKey
    ? getPreviousPeriodKey(activePeriodKey, periodType)
    : '';

  const activeBudget = useMemo(
    () =>
      activePeriodKey
        ? budgetPeriods.find(
            (bp) => bp.periodType === periodType && bp.periodKey === activePeriodKey
          )
        : undefined,
    [budgetPeriods, periodType, activePeriodKey]
  );

  const summary = useMemo(
    () =>
      getReceiptPeriodSummary(receipts, lineItems, activePeriodKey, activeBudget, periodType),
    [receipts, lineItems, activePeriodKey, activeBudget, periodType]
  );

  const categorySubTypeSankey = useMemo(
    () =>
      buildCategorySubTypeSankey({
        receipts,
        lineItems,
        periodKey: activePeriodKey,
        budgetPeriod: activeBudget,
        periodType,
      }),
    [receipts, lineItems, activePeriodKey, activeBudget, periodType]
  );

  const paymentMethodSankey = useMemo(
    () =>
      buildPaymentMethodSankey({
        receipts,
        lineItems,
        periodKey: activePeriodKey,
        budgetPeriod: activeBudget,
        periodType,
      }),
    [receipts, lineItems, activePeriodKey, activeBudget, periodType]
  );

  const categoryGrowth = useMemo(
    () =>
      activePeriodKey
        ? computeCostGrowthByCategory(
            receipts,
            lineItems,
            activePeriodKey,
            previousPeriodKey,
            periodType
          )
        : [],
    [receipts, lineItems, activePeriodKey, previousPeriodKey, periodType]
  );

  const subTypeGrowth = useMemo(
    () =>
      activePeriodKey
        ? computeCostGrowthBySubType(
            receipts,
            lineItems,
            activePeriodKey,
            previousPeriodKey,
            periodType
          )
        : [],
    [receipts, lineItems, activePeriodKey, previousPeriodKey, periodType]
  );

  const drillDownData = useMemo(() => {
    if (!selectedDrillDown || !activePeriodKey) return null;
    return buildCostGrowthDrillDown({
      receipts,
      lineItems,
      kind: selectedDrillDown.kind,
      label: selectedDrillDown.label,
      parentCategory: selectedDrillDown.parentCategory,
      currentPeriodKey: activePeriodKey,
      previousPeriodKey,
      periodType,
    });
  }, [
    selectedDrillDown,
    receipts,
    lineItems,
    activePeriodKey,
    previousPeriodKey,
    periodType,
  ]);

  const currentLabel = activePeriodKey
    ? periodType === 'monthly'
      ? getPeriodLabel(activePeriodKey, 'monthly')
      : activePeriodKey.replace(/^\d{4}-/, '')
    : 'Current';
  const previousLabel = previousPeriodKey
    ? periodType === 'monthly'
      ? getPeriodLabel(previousPeriodKey, 'monthly')
      : previousPeriodKey.replace(/^\d{4}-/, '')
    : 'Previous';

  const handleOpenEditTarget = () => {
    setBudgetDraft(String(activeBudget?.budgetAmount ?? 4500));
    setIsEditingTarget(true);
  };

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePeriodKey) return;
    const parsed = Number(budgetDraft);
    if (!Number.isFinite(parsed) || parsed < 0) return;

    if (activeBudget) {
      await onUpdateBudgetPeriod({
        ...activeBudget,
        budgetAmount: parsed,
      });
    } else {
      await onCreateBudgetPeriod({
        id: `bp-${periodType}-${activePeriodKey}`,
        periodType,
        periodKey: activePeriodKey,
        budgetAmount: parsed,
        rolloverEnabled: true,
        rolloverMode: 'full',
        rolloverCapAmount: 500,
        deficitRolloverEnabled: false,
        carriedInAmount: 0,
        carriedOutAmount: 0,
      });
    }
    setIsEditingTarget(false);
  };

  const handleToggleRollover = async () => {
    if (!activeBudget) return;
    const nextEnabled = !activeBudget.rolloverEnabled;
    await onUpdateBudgetPeriod({
      ...activeBudget,
      rolloverEnabled: nextEnabled,
      rolloverMode: nextEnabled
        ? activeBudget.rolloverMode === 'none'
          ? 'full'
          : activeBudget.rolloverMode
        : 'none',
    });
  };

  const handleChangeRolloverMode = async (mode: RolloverMode) => {
    if (!activeBudget) return;
    await onUpdateBudgetPeriod({
      ...activeBudget,
      rolloverEnabled: mode !== 'none',
      rolloverMode: mode,
    });
  };

  const handleToggleDeficitRollover = async () => {
    if (!activeBudget) return;
    await onUpdateBudgetPeriod({
      ...activeBudget,
      deficitRolloverEnabled: !activeBudget.deficitRolloverEnabled,
    });
  };

  const handleChangeCap = async (val: string) => {
    if (!activeBudget) return;
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) return;
    await onUpdateBudgetPeriod({
      ...activeBudget,
      rolloverCapAmount: num,
    });
  };

  const handleConfirmClearAll = async () => {
    setClearBusy(true);
    try {
      await onClearAllData();
      setShowClearConfirm(false);
      setActionNotice('All ledger data cleared. Create your first month to start fresh.');
    } finally {
      setClearBusy(false);
    }
  };

  const progressPct =
    summary.rollover.effectiveBudget > 0
      ? Math.min(100, Math.round((summary.totalSpent / summary.rollover.effectiveBudget) * 100))
      : 0;

  const isEmptyLedger = monthlyOptions.length === 0 && receipts.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C201E]">
            Budgets &amp; Cost Growth
          </h1>
          <p className="text-base text-[#525853] mt-1">
            See how your budget flows, spot category spikes, and track monthly rollover.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {!isEmptyLedger && (
            <>
              <div
                role="group"
                aria-label="Budget cadence"
                className="inline-flex p-1 bg-[#EFEBE2] border border-[#DFD9CE] rounded-lg"
              >
                {(['monthly', 'weekly'] as BudgetPeriodType[]).map((cadence) => {
                  const active = periodType === cadence;
                  return (
                    <button
                      key={cadence}
                      type="button"
                      onClick={() => setPeriodType(cadence)}
                      aria-pressed={active}
                      className={`min-h-[44px] px-4 py-2 rounded-md text-base font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B] ${
                        active
                          ? 'bg-white text-[#1C201E] shadow-xs border border-[#DED8CE]'
                          : 'text-[#525853] hover:text-[#1C201E]'
                      }`}
                    >
                      {cadence === 'monthly' ? 'Monthly' : 'Weekly'}
                    </button>
                  );
                })}
              </div>

              {periodOptions.length > 0 && (
                <>
                  <label htmlFor="budget-period-select" className="sr-only">
                    Choose period
                  </label>
                  <select
                    id="budget-period-select"
                    value={activePeriodKey}
                    onChange={(e) =>
                      periodType === 'monthly'
                        ? onSelectMonthKey(e.target.value)
                        : setSelectedWeeklyKey(e.target.value)
                    }
                    className="min-h-[44px] px-3.5 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base font-medium text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
                  >
                    {periodOptions.map((key) => (
                      <option key={key} value={key}>
                        {getPeriodLabel(key, periodType)}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </>
          )}

          <button
            type="button"
            onClick={onOpenCreateMonth}
            className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
          >
            <CalendarPlus className="w-4 h-4" aria-hidden="true" />
            <span>New Month</span>
          </button>

          {!isEmptyLedger && (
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

      {actionNotice && (
        <div
          role="status"
          className="p-4 rounded-xl bg-[#ECF5F0] border border-[#B7DBC8] text-base font-medium text-[#165339]"
        >
          {actionNotice}
        </div>
      )}

      {isEmptyLedger ? (
        <section className="bg-white border border-[#E5E0D8] rounded-xl p-8 sm:p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-[#ECF5F0] border border-[#C6DFD1] flex items-center justify-center mx-auto">
            <CalendarPlus className="w-6 h-6 text-[#1E6B4B]" aria-hidden="true" />
          </div>
          <h2 className="font-display text-2xl font-semibold text-[#1C201E]">
            Start Your Household Budget
          </h2>
          <p className="text-base text-[#525853] max-w-md mx-auto">
            Your ledger is fresh and empty. Create your first month to set a budget target, track
            cash &amp; card flows, and carry forward savings.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={onOpenCreateMonth}
              className="inline-flex items-center gap-2 min-h-[48px] px-6 py-3 rounded-xl bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
            >
              <CalendarPlus className="w-5 h-5" aria-hidden="true" />
              <span>Create New Month</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Budget & Rollover Card */}
          <section
            aria-labelledby="budget-card-heading"
            className="bg-white border border-[#E5E0D8] rounded-xl p-5 sm:p-7 space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#525853]">
                  {periodType === 'monthly' ? 'Monthly Budget Ledger' : 'Weekly Budget Ledger'}
                </p>
                <h2
                  id="budget-card-heading"
                  className="font-display text-xl sm:text-2xl font-semibold text-[#1C201E] mt-0.5"
                >
                  {activePeriodKey ? getPeriodLabel(activePeriodKey, periodType) : 'No period selected'}
                </h2>
              </div>

              {activePeriodKey && !isEditingTarget && (
                <button
                  type="button"
                  onClick={handleOpenEditTarget}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-[#FAF8F4] text-base font-medium text-[#1C201E] hover:bg-[#EFEBE2] transition-colors self-start whitespace-nowrap"
                >
                  {activeBudget ? 'Adjust Budget Target' : 'Set Budget Target'}
                </button>
              )}
            </div>

            {isEditingTarget && (
              <form
                onSubmit={handleSaveTarget}
                className="p-4 rounded-lg bg-[#FAF8F4] border border-[#E5E0D8] flex flex-wrap items-end gap-3"
              >
                <div>
                  <label
                    htmlFor="budget-target-input"
                    className="block text-sm font-medium text-[#525853] mb-1"
                  >
                    Base Budget Target (AED)
                  </label>
                  <input
                    id="budget-target-input"
                    type="number"
                    min="0"
                    step="10"
                    value={budgetDraft}
                    onChange={(e) => setBudgetDraft(e.target.value)}
                    className="min-h-[44px] w-44 px-3 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base tabular-money text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditingTarget(false)}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base font-medium text-[#1C201E] hover:bg-[#F3EFE7] transition-colors"
                >
                  Cancel
                </button>
              </form>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-2">
              <div>
                <span className="block text-sm text-[#525853]">Base Budget</span>
                <span className="tabular-money text-xl font-semibold text-[#1C201E] mt-1 block">
                  {formatAED(summary.rollover.baseBudget)}
                </span>
              </div>
              <div>
                <span className="block text-sm text-[#525853]">
                  Carried In
                  {summary.rollover.carriedInSourceLabel
                    ? ` from ${summary.rollover.carriedInSourceLabel}`
                    : ''}
                </span>
                <span
                  className={`tabular-money text-xl font-semibold mt-1 block ${
                    summary.rollover.carriedIn < 0 ? 'text-[#B42318]' : 'text-[#165339]'
                  }`}
                >
                  {formatSignedAED(summary.rollover.carriedIn)}
                </span>
              </div>
              <div>
                <span className="block text-sm text-[#525853]">Spent So Far</span>
                <span className="tabular-money text-xl font-semibold text-[#1C201E] mt-1 block">
                  {formatAED(summary.totalSpent)}
                </span>
              </div>
              <div>
                <span className="block text-sm text-[#525853]">
                  {summary.rollover.remaining >= 0 ? 'Saved / Remaining' : 'Over Budget'}
                </span>
                <span
                  className={`tabular-money text-xl font-semibold mt-1 block ${
                    summary.rollover.remaining >= 0 ? 'text-[#1E6B4B]' : 'text-[#B42318]'
                  }`}
                >
                  {formatAED(Math.abs(summary.rollover.remaining))}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-sm text-[#525853]">
                <span>
                  Used{' '}
                  <strong className="tabular-money text-[#1C201E]">{progressPct}%</strong> of{' '}
                  <span className="tabular-money">
                    {formatAED(summary.rollover.effectiveBudget)}
                  </span>{' '}
                  available
                </span>
                <span className="tabular-money">
                  {summary.receiptCount} {summary.receiptCount === 1 ? 'bill' : 'bills'}
                </span>
              </div>
              <div
                className="w-full h-3.5 bg-[#EFEBE2] rounded-md overflow-hidden"
                role="progressbar"
                aria-valuenow={progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Budget used percentage"
              >
                <div
                  className={`h-full rounded-md transition-all duration-300 ${
                    summary.rollover.status === 'over' ? 'bg-[#B42318]' : 'bg-[#1E6B4B]'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            <div
              className={`p-4 rounded-lg border text-base font-medium ${
                summary.rollover.status === 'over'
                  ? 'bg-[#FEF3F2] border-[#FECDCA] text-[#912018]'
                  : 'bg-[#ECF5F0] border-[#C6DFD1] text-[#165339]'
              }`}
            >
              {summary.rollover.summarySentence}
            </div>

            {activeBudget && (
              <div className="pt-4 border-t border-[#ECE7DF] space-y-4">
                <button
                  type="button"
                  onClick={() => setShowRolloverSettings((v) => !v)}
                  aria-expanded={showRolloverSettings}
                  className="inline-flex items-center gap-2 min-h-[44px] text-base font-semibold text-[#1C201E] hover:text-[#1E6B4B] transition-colors"
                >
                  <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                  <span>Rollover Settings</span>
                </button>

                {showRolloverSettings && (
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center bg-[#FAF8F4] p-4 rounded-lg border border-[#E5E0D8]">
                    <div className="md:col-span-3 flex items-center justify-between md:justify-start gap-3">
                      <span className="text-base font-medium text-[#1C201E]">Rollover</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={activeBudget.rolloverEnabled}
                        onClick={handleToggleRollover}
                        className={`min-h-[44px] px-4 py-2 rounded-lg text-base font-semibold border transition-colors ${
                          activeBudget.rolloverEnabled
                            ? 'bg-[#1E6B4B] border-[#1E6B4B] text-white'
                            : 'bg-white border-[#CFC8BC] text-[#525853]'
                        }`}
                      >
                        {activeBudget.rolloverEnabled ? 'ON' : 'OFF'}
                      </button>
                    </div>

                    <div className="md:col-span-5">
                      <span className="block text-sm font-medium text-[#525853] mb-1.5">
                        Carryover Rule
                      </span>
                      <div className="grid grid-cols-3 gap-1 p-1 bg-[#EFEBE2] rounded-lg border border-[#DFD9CE]">
                        {(
                          [
                            { id: 'full', label: 'Full' },
                            { id: 'capped', label: 'Capped' },
                            { id: 'none', label: 'None' },
                          ] as { id: RolloverMode; label: string }[]
                        ).map((opt) => {
                          const active = activeBudget.rolloverMode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => handleChangeRolloverMode(opt.id)}
                              aria-pressed={active}
                              className={`min-h-[44px] px-2 py-1.5 rounded-md text-base font-medium transition-colors whitespace-nowrap ${
                                active
                                  ? 'bg-white text-[#1C201E] shadow-xs border border-[#DED8CE]'
                                  : 'text-[#525853] hover:text-[#1C201E]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="md:col-span-4 flex items-center justify-between md:justify-end gap-3">
                      <span className="text-sm font-medium text-[#525853]">
                        Carry overspend (deficit)
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={activeBudget.deficitRolloverEnabled}
                        onClick={handleToggleDeficitRollover}
                        className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm font-semibold border transition-colors ${
                          activeBudget.deficitRolloverEnabled
                            ? 'bg-[#B45309] border-[#B45309] text-white'
                            : 'bg-white border-[#CFC8BC] text-[#525853]'
                        }`}
                      >
                        {activeBudget.deficitRolloverEnabled ? 'ON' : 'OFF (AED 0 floor)'}
                      </button>
                    </div>

                    {activeBudget.rolloverMode === 'capped' && (
                      <div className="md:col-span-4">
                        <label
                          htmlFor="rollover-cap-input"
                          className="block text-sm font-medium text-[#525853] mb-1"
                        >
                          Max Carryover (AED)
                        </label>
                        <input
                          id="rollover-cap-input"
                          type="number"
                          min="0"
                          step="10"
                          value={activeBudget.rolloverCapAmount}
                          onChange={(e) => handleChangeCap(e.target.value)}
                          className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base tabular-money text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Two Responsive Sankey Flow Diagrams (Side by side on desktop, stacked on mobile) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SankeyFlowCard graph={categorySubTypeSankey} />
            <SankeyFlowCard graph={paymentMethodSankey} />
          </div>

          {/* Category Spike Line Charts + Weekly Drill-Down */}
          <CategorySpikeLineChart
            receipts={receipts}
            lineItems={lineItems}
            budgetPeriods={budgetPeriods}
            activeMonthKey={effectiveMonthlyKey}
          />

          {/* Growth Section A: By Category */}
          <GrowthBarAndTableSection
            title="Cost Growth by Category"
            subtitle={`Comparing ${currentLabel} against ${previousLabel} across your main household categories. Tap any row to inspect items.`}
            rows={categoryGrowth}
            currentLabel={currentLabel}
            previousLabel={previousLabel}
            onSelectRow={(row) =>
              setSelectedDrillDown({
                kind: 'category',
                label: row.label,
              })
            }
          />

          {/* Growth Section B: By Type */}
          <GrowthBarAndTableSection
            title="Cost Growth by Type"
            subtitle={`Item-level groups comparing ${currentLabel} against ${previousLabel}. Tap any row to see exact receipts and line items.`}
            rows={subTypeGrowth}
            currentLabel={currentLabel}
            previousLabel={previousLabel}
            showParentCategory
            onSelectRow={(row) =>
              setSelectedDrillDown({
                kind: 'subType',
                label: row.label,
                parentCategory: row.parentCategory,
              })
            }
          />
        </>
      )}

      {/* Account & Clear All Ledger Data */}
      <section className="bg-white border border-[#E5E0D8] rounded-xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-base font-medium text-[#1C201E]">
            Signed in as {accountEmail ?? 'Family Account'}
          </p>
          <p className="text-sm text-[#525853] mt-0.5">
            Need a completely clean slate? Permanently clear all bills, budgets, and learned items.
          </p>
        </div>
        <button
          type="button"
          disabled={isEmptyLedger && budgetPeriods.length === 0}
          onClick={() => {
            setActionNotice(null);
            setShowClearConfirm(true);
          }}
          className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#FECDCA] bg-[#FEF3F2] text-base font-semibold text-[#B42318] hover:bg-[#FEE4E2] transition-colors self-start sm:self-auto whitespace-nowrap shrink-0 disabled:opacity-45"
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
          <span>Clear All Ledger Data</span>
        </button>
      </section>

      <ConfirmDialog
        open={showClearConfirm}
        title="Clear all ledger data?"
        description="This permanently removes every bill, line item, monthly budget, and learned item alias in your account so you can start completely fresh. This action cannot be undone."
        confirmLabel="Clear All Data"
        tone="danger"
        busy={clearBusy}
        onConfirm={handleConfirmClearAll}
        onCancel={() => setShowClearConfirm(false)}
      />

      <CostGrowthDrillDownDrawer
        data={drillDownData}
        currentLabel={currentLabel}
        previousLabel={previousLabel}
        onClose={() => setSelectedDrillDown(null)}
      />

      <ExportReportModal
        open={exportOpen}
        receipts={receipts}
        lineItems={lineItems}
        budgetPeriods={budgetPeriods}
        monthKey={effectiveMonthlyKey}
        weekKey={selectedWeeklyKey}
        initialScope={periodType === 'weekly' ? 'week' : 'month'}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
};

