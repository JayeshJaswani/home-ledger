import React, { useEffect } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  CreditCard,
  Minus,
  Split,
  X,
} from 'lucide-react';
import { PaymentMethod } from '../types/ledger';
import {
  CostGrowthDrillDownData,
  CostGrowthDrillDownItem,
  formatFilsAsAED,
  formatPercentChange,
  formatReadableDate,
  formatSignedAED,
  fromFils,
} from '../utils/ledgerCalculations';

interface CostGrowthDrillDownDrawerProps {
  data: CostGrowthDrillDownData | null;
  currentLabel: string;
  previousLabel: string;
  onClose: () => void;
}

function renderPaymentBadge(method: PaymentMethod) {
  if (method === 'card') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#D7DFE6] bg-[#F4F7FA] text-xs font-medium text-[#274059]">
        <CreditCard className="w-3 h-3" aria-hidden="true" />
        <span>Card</span>
      </span>
    );
  }
  if (method === 'cash') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#C6DFD1] bg-[#ECF5F0] text-xs font-medium text-[#165339]">
        <Banknote className="w-3 h-3" aria-hidden="true" />
        <span>Cash</span>
      </span>
    );
  }
  if (method === 'split') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#E7C996] bg-[#FEF6E7] text-xs font-medium text-[#8A4B04]">
        <Split className="w-3 h-3" aria-hidden="true" />
        <span>Split</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#DCD6CC] bg-[#F3EFE7] text-xs font-medium text-[#525853]">
      <span>Other</span>
    </span>
  );
}

const PeriodItemList: React.FC<{
  title: string;
  totalFils: number;
  items: CostGrowthDrillDownItem[];
  emptyMessage: string;
  showSubType: boolean;
}> = ({ title, totalFils, items, emptyMessage, showSubType }) => {
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-3 border-b border-[#DED8CE] pb-2">
        <div>
          <h3 className="text-base font-semibold text-[#1C201E]">{title}</h3>
          <p className="text-sm text-[#525853]">
            {items.length} {items.length === 1 ? 'item' : 'items'}
          </p>
        </div>
        <span className="tabular-money text-base font-semibold text-[#1C201E]">
          {formatFilsAsAED(totalFils)}
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-base text-[#525853] py-4 bg-[#FAF8F4] border border-[#E5E0D8] rounded-lg px-4">
          {emptyMessage}
        </p>
      ) : (
        <div className="bg-white border border-[#E5E0D8] rounded-xl divide-y divide-[#ECE7DF]">
          {items.map((entry) => {
            const { lineItem, receipt, effectiveAmountFils, taxInclusive } = entry;
            const hasDistinctRawName =
              lineItem.rawName &&
              lineItem.rawName.trim().toLowerCase() !== lineItem.cleanName.trim().toLowerCase();

            return (
              <div
                key={`${receipt.id}-${lineItem.id}`}
                className="p-4 flex items-start justify-between gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-[#1C201E]">
                      {lineItem.cleanName}
                    </span>
                    {renderPaymentBadge(receipt.paymentMethod)}
                  </div>

                  {hasDistinctRawName && (
                    <p className="text-sm text-[#6B716B]">From receipt: {lineItem.rawName}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-[#525853]">
                    <span className="font-medium text-[#1C201E]">{receipt.merchant}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatReadableDate(receipt.purchaseDate)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-money">
                      Qty {lineItem.quantity}
                    </span>
                    {showSubType && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{lineItem.subType}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="text-right shrink-0 space-y-0.5">
                  <span className="tabular-money text-base font-semibold text-[#1C201E] block">
                    {formatFilsAsAED(effectiveAmountFils)}
                  </span>
                  <span className="text-xs text-[#6B716B] block">
                    {taxInclusive ? 'VAT included' : 'incl. VAT share'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export const CostGrowthDrillDownDrawer: React.FC<CostGrowthDrillDownDrawerProps> = ({
  data,
  currentLabel,
  previousLabel,
  onClose,
}) => {
  useEffect(() => {
    if (!data) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [data, onClose]);

  if (!data) return null;

  const isIncrease = data.changeFils > 0;
  const isDecrease = data.changeFils < 0;
  const deltaToneClass = isIncrease
    ? 'text-[#B42318]'
    : isDecrease
      ? 'text-[#165339]'
      : 'text-[#525853]';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drilldown-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-2xl bg-[#FAF8F4] h-[92vh] sm:h-full mt-auto sm:mt-0 rounded-t-2xl sm:rounded-none border-t sm:border-t-0 sm:border-l border-[#E5E0D8] shadow-2xl flex flex-col overflow-hidden">
        {/* Sticky Drawer Header */}
        <header className="bg-white border-b border-[#E5E0D8] px-5 sm:px-6 py-4 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[#525853]">
              {data.kind === 'category'
                ? 'Cost Growth by Category'
                : `Cost Growth by Type${data.parentCategory ? ` · ${data.parentCategory}` : ''}`}
            </p>
            <h2
              id="drilldown-title"
              className="font-display text-2xl font-semibold text-[#1C201E] mt-0.5 truncate"
            >
              {data.label}
            </h2>
            <p className="text-sm text-[#525853] mt-0.5">
              Comparing {currentLabel} against {previousLabel}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail drawer"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-[#CFC8BC] bg-white text-[#1C201E] hover:bg-[#F3EFE7] transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
          {/* 4-Metric Reconciliation Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white border border-[#E5E0D8] rounded-xl p-4">
            <div>
              <span className="block text-xs font-medium text-[#525853]">{previousLabel}</span>
              <span className="tabular-money text-lg font-semibold text-[#1C201E] mt-1 block">
                {formatFilsAsAED(data.previousTotalFils)}
              </span>
            </div>
            <div>
              <span className="block text-xs font-medium text-[#525853]">{currentLabel}</span>
              <span className="tabular-money text-lg font-semibold text-[#1C201E] mt-1 block">
                {formatFilsAsAED(data.currentTotalFils)}
              </span>
            </div>
            <div>
              <span className="block text-xs font-medium text-[#525853]">Net Change</span>
              <span className={`tabular-money text-lg font-semibold mt-1 block ${deltaToneClass}`}>
                {formatSignedAED(fromFils(data.changeFils))}
              </span>
            </div>
            <div>
              <span className="block text-xs font-medium text-[#525853]">Change (%)</span>
              <span
                className={`tabular-money text-lg font-semibold mt-1 inline-flex items-center gap-1 ${deltaToneClass}`}
              >
                {isIncrease ? (
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                ) : isDecrease ? (
                  <ArrowDownRight className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Minus className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{formatPercentChange(data.percentChange)}</span>
              </span>
            </div>
          </div>

          <PeriodItemList
            title={`${currentLabel} Purchases`}
            totalFils={data.currentTotalFils}
            items={data.currentItems}
            emptyMessage={`No ${data.label} items recorded in ${currentLabel}.`}
            showSubType={data.kind === 'category'}
          />

          <PeriodItemList
            title={`${previousLabel} Purchases`}
            totalFils={data.previousTotalFils}
            items={data.previousItems}
            emptyMessage={`No ${data.label} items recorded in ${previousLabel}.`}
            showSubType={data.kind === 'category'}
          />
        </div>

        {/* Bottom Close Bar */}
        <footer className="bg-white border-t border-[#E5E0D8] px-5 sm:px-6 py-3.5 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E6B4B]"
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
};
