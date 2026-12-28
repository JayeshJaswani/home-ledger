import React, { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, Plus, X } from 'lucide-react';
import { formatFirestoreSyncError } from '../lib/firebaseErrors';
import { BudgetPeriod, Receipt, RolloverMode } from '../types/ledger';
import {
  formatFilsAsAED,
  fromFils,
  getNextSuggestedMonthKey,
  getPeriodLabel,
  previewNewMonthRollover,
  toFils,
} from '../utils/ledgerCalculations';

interface CreateNewMonthModalProps {
  open: boolean;
  receipts: Receipt[];
  budgetPeriods: BudgetPeriod[];
  existingMonthlyKeys: string[];
  defaultMonthKey?: string;
  onCreateMonth: (
    period: BudgetPeriod,
    options?: { openAddBill?: boolean }
  ) => Promise<void>;
  onClose: () => void;
}

export const CreateNewMonthModal: React.FC<CreateNewMonthModalProps> = ({
  open,
  receipts,
  budgetPeriods,
  existingMonthlyKeys,
  defaultMonthKey,
  onCreateMonth,
  onClose,
}) => {
  const [monthKey, setMonthKey] = useState('');
  const [budgetAmountStr, setBudgetAmountStr] = useState('4500');
  const [rolloverEnabled, setRolloverEnabled] = useState(true);
  const [rolloverMode, setRolloverMode] = useState<RolloverMode>('full');
  const [rolloverCapStr, setRolloverCapStr] = useState('500');
  const [deficitRolloverEnabled, setDeficitRolloverEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    const latestMonthly = budgetPeriods
      .filter((bp) => bp.periodType === 'monthly')
      .sort((a, b) => a.periodKey.localeCompare(b.periodKey))
      .pop();

    const suggested = defaultMonthKey && /^\d{4}-\d{2}$/.test(defaultMonthKey)
      ? defaultMonthKey
      : getNextSuggestedMonthKey(existingMonthlyKeys);

    setMonthKey(suggested);
    setBudgetAmountStr(latestMonthly ? String(latestMonthly.budgetAmount) : '4500');
    setRolloverEnabled(latestMonthly ? latestMonthly.rolloverEnabled : true);
    setRolloverMode(latestMonthly ? latestMonthly.rolloverMode : 'full');
    setRolloverCapStr(latestMonthly ? String(latestMonthly.rolloverCapAmount || 500) : '500');
    setDeficitRolloverEnabled(latestMonthly ? latestMonthly.deficitRolloverEnabled : false);
    setError(null);
    setBusy(false);
  }, [open, budgetPeriods, existingMonthlyKeys, defaultMonthKey]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, busy, onClose]);

  const parsedBudget = useMemo(() => {
    const num = Number(budgetAmountStr);
    return Number.isFinite(num) && num >= 0 ? num : 0;
  }, [budgetAmountStr]);

  const parsedCap = useMemo(() => {
    const num = Number(rolloverCapStr);
    return Number.isFinite(num) && num >= 0 ? num : 0;
  }, [rolloverCapStr]);

  const alreadyExists = useMemo(
    () =>
      Boolean(
        monthKey &&
          budgetPeriods.some(
            (bp) => bp.periodType === 'monthly' && bp.periodKey === monthKey
          )
      ),
    [budgetPeriods, monthKey]
  );

  const rolloverPreview = useMemo(() => {
    if (!/^\d{4}-\d{2}$/.test(monthKey)) return null;
    return previewNewMonthRollover({
      receipts,
      budgetPeriods,
      targetMonthKey: monthKey,
      budgetAmount: parsedBudget,
    });
  }, [receipts, budgetPeriods, monthKey, parsedBudget]);

  if (!open) return null;

  const submitMonth = async (openAddBill: boolean) => {
    if (!/^\d{4}-\d{2}$/.test(monthKey)) {
      setError('Please pick a valid month (YYYY-MM).');
      return;
    }
    if (alreadyExists) {
      setError(
        `${getPeriodLabel(monthKey, 'monthly')} already has a budget. Pick a different month or adjust its target in Budgets & Growth.`
      );
      return;
    }
    const baseNum = Number(budgetAmountStr);
    if (!Number.isFinite(baseNum) || baseNum < 0) {
      setError('Please enter a valid monthly budget amount (0 or higher).');
      return;
    }

    const carriedInFils = rolloverPreview ? rolloverPreview.carriedInFils : 0;
    const baseFils = toFils(baseNum);
    const effectiveFils = baseFils + carriedInFils;

    let initialCarriedOutFils = 0;
    if (rolloverEnabled && rolloverMode !== 'none') {
      if (effectiveFils > 0) {
        initialCarriedOutFils =
          rolloverMode === 'capped'
            ? Math.min(effectiveFils, toFils(parsedCap))
            : effectiveFils;
      } else if (effectiveFils < 0 && deficitRolloverEnabled) {
        initialCarriedOutFils = effectiveFils;
      }
    }

    const newPeriod: BudgetPeriod = {
      id: `bp-monthly-${monthKey}`,
      periodType: 'monthly',
      periodKey: monthKey,
      budgetAmount: fromFils(baseFils),
      rolloverEnabled,
      rolloverMode: rolloverEnabled ? rolloverMode : 'none',
      rolloverCapAmount: fromFils(toFils(parsedCap)),
      deficitRolloverEnabled,
      carriedInAmount: fromFils(carriedInFils),
      carriedInSourceKey: rolloverPreview?.previousPeriodKey,
      carriedOutAmount: fromFils(initialCarriedOutFils),
    };

    setBusy(true);
    setError(null);
    try {
      await onCreateMonth(newPeriod, { openAddBill });
      onClose();
    } catch (err) {
      setError(formatFirestoreSyncError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1C201E]/45 backdrop-blur-xs overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-month-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-white border border-[#E5E0D8] rounded-xl shadow-xl p-5 sm:p-6 space-y-5 my-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-lg bg-[#ECF5F0] border border-[#C6DFD1] flex items-center justify-center shrink-0">
              <CalendarPlus className="w-5 h-5 text-[#1E6B4B]" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="create-month-title"
                className="font-display text-xl font-semibold text-[#1C201E]"
              >
                Create New Month
              </h2>
              <p className="text-sm text-[#525853]">
                Set your budget target and roll over any savings from the prior month.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close modal"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#525853] hover:text-[#1C201E] hover:bg-[#FAF8F4] transition-colors shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-[#FEF3F2] border border-[#FECDCA] text-sm font-medium text-[#912018]"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="new-month-picker"
              className="block text-sm font-medium text-[#525853] mb-1.5"
            >
              Month
            </label>
            <input
              id="new-month-picker"
              type="month"
              value={monthKey}
              onChange={(e) => {
                setMonthKey(e.target.value);
                setError(null);
              }}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#CFC8BC] bg-[#FAF8F4] text-base font-medium text-[#1C201E] focus:bg-white focus:border-[#1E6B4B] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="new-month-budget"
              className="block text-sm font-medium text-[#525853] mb-1.5"
            >
              Monthly Budget (AED)
            </label>
            <input
              id="new-month-budget"
              type="number"
              min="0"
              step="50"
              value={budgetAmountStr}
              onChange={(e) => setBudgetAmountStr(e.target.value)}
              placeholder="e.g. 4500"
              className="w-full min-h-[44px] px-3.5 py-2 rounded-lg border border-[#CFC8BC] bg-[#FAF8F4] text-base tabular-money font-medium text-[#1C201E] focus:bg-white focus:border-[#1E6B4B] focus:outline-none"
            />
          </div>
        </div>

        {alreadyExists && (
          <div className="p-3 rounded-lg bg-[#FEF6E7] border border-[#E7C996] text-sm font-medium text-[#8A4B04]">
            {getPeriodLabel(monthKey, 'monthly')} already has a budget period. Please select the next month.
          </div>
        )}

        {/* Rollover Preview Box */}
        {rolloverPreview && (
          <div className="rounded-xl border border-[#C6DFD1] bg-[#ECF5F0]/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[#165339]">
                Rollover Preview · {getPeriodLabel(monthKey, 'monthly')}
              </span>
              {rolloverPreview.previousPeriodLabel && (
                <span className="text-xs font-medium text-[#165339]">
                  From {rolloverPreview.previousPeriodLabel}
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 text-sm bg-white/85 rounded-lg p-3 border border-[#D4E6DC]">
              <div>
                <span className="block text-xs text-[#525853]">Base Budget</span>
                <span className="tabular-money font-semibold text-[#1C201E]">
                  {formatFilsAsAED(rolloverPreview.baseBudgetFils)}
                </span>
              </div>
              <div>
                <span className="block text-xs text-[#525853]">Carried In</span>
                <span
                  className={`tabular-money font-semibold ${
                    rolloverPreview.carriedInFils > 0
                      ? 'text-[#165339]'
                      : rolloverPreview.carriedInFils < 0
                        ? 'text-[#B42318]'
                        : 'text-[#525853]'
                  }`}
                >
                  {rolloverPreview.carriedInFils > 0
                    ? `+${formatFilsAsAED(rolloverPreview.carriedInFils)}`
                    : rolloverPreview.carriedInFils < 0
                      ? `-${formatFilsAsAED(Math.abs(rolloverPreview.carriedInFils))}`
                      : 'AED 0.00'}
                </span>
              </div>
              <div>
                <span className="block text-xs text-[#525853]">Available Start</span>
                <span className="tabular-money font-bold text-[#1E6B4B]">
                  {formatFilsAsAED(rolloverPreview.effectiveBudgetFils)}
                </span>
              </div>
            </div>

            <p className="text-sm text-[#165339] leading-relaxed">
              {rolloverPreview.explanationText}
            </p>
          </div>
        )}

        {/* Rollover Rule for the New Month */}
        <div className="rounded-xl border border-[#E5E0D8] bg-[#FAF8F4] p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#1C201E]">
                Future Rollover for This Month
              </p>
              <p className="text-xs text-[#525853]">
                Carry unspent money from {monthKey ? getPeriodLabel(monthKey, 'monthly') : 'this month'} into the following month.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={rolloverEnabled}
              onClick={() => {
                const next = !rolloverEnabled;
                setRolloverEnabled(next);
                if (next && rolloverMode === 'none') setRolloverMode('full');
                if (!next) setRolloverMode('none');
              }}
              className={`min-h-[44px] px-4 py-1.5 rounded-lg text-sm font-semibold border transition-colors shrink-0 ${
                rolloverEnabled
                  ? 'bg-[#1E6B4B] border-[#1E6B4B] text-white'
                  : 'bg-white border-[#CFC8BC] text-[#525853]'
              }`}
            >
              {rolloverEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          {rolloverEnabled && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#EFEBE2] rounded-lg border border-[#DFD9CE]">
                {(
                  [
                    { id: 'full', label: 'Full' },
                    { id: 'capped', label: 'Capped' },
                    { id: 'none', label: 'None' },
                  ] as { id: RolloverMode; label: string }[]
                ).map((opt) => {
                  const active = rolloverMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setRolloverMode(opt.id);
                        setRolloverEnabled(opt.id !== 'none');
                      }}
                      aria-pressed={active}
                      className={`min-h-[44px] px-2 py-1.5 rounded-md text-sm font-medium transition-colors ${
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

              {rolloverMode === 'capped' && (
                <div>
                  <label
                    htmlFor="new-month-cap"
                    className="block text-xs font-medium text-[#525853] mb-1"
                  >
                    Max Carryover Cap (AED)
                  </label>
                  <input
                    id="new-month-cap"
                    type="number"
                    min="0"
                    step="50"
                    value={rolloverCapStr}
                    onChange={(e) => setRolloverCapStr(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-1.5 rounded-lg border border-[#CFC8BC] bg-white text-sm tabular-money text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs font-medium text-[#525853]">
                  Carry overspend (deficit) if over budget
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={deficitRolloverEnabled}
                  onClick={() => setDeficitRolloverEnabled((v) => !v)}
                  className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors shrink-0 ${
                    deficitRolloverEnabled
                      ? 'bg-[#B45309] border-[#B45309] text-white'
                      : 'bg-white border-[#CFC8BC] text-[#525853]'
                  }`}
                >
                  {deficitRolloverEnabled ? 'ON' : 'OFF (AED 0 floor)'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row-reverse items-stretch sm:items-center justify-start gap-2.5 pt-2 border-t border-[#ECE7DF]">
          <button
            type="button"
            disabled={busy || alreadyExists}
            onClick={() => void submitMonth(true)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[48px] px-5 py-2.5 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{busy ? 'Creating...' : 'Create Month & Add Bill'}</span>
          </button>

          <button
            type="button"
            disabled={busy || alreadyExists}
            onClick={() => void submitMonth(false)}
            className="min-h-[48px] px-4 py-2.5 rounded-lg border border-[#1E6B4B] bg-[#ECF5F0] text-[#165339] text-base font-semibold hover:bg-[#DCEEE3] transition-colors disabled:opacity-50"
          >
            Create Month
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[48px] px-4 py-2.5 rounded-lg border border-[#CFC8BC] bg-white text-base font-medium text-[#1C201E] hover:bg-[#FAF8F4] transition-colors sm:mr-auto"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
