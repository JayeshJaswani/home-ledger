import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, CalendarRange, TrendingUp } from 'lucide-react';
import { BudgetPeriod, CATEGORY_TAXONOMY, CategoryName, LineItem, Receipt } from '../types/ledger';
import {
  buildCategoryMonthlyTrends,
  buildCategoryWeeklyTrends,
  formatFilsAsAED,
  getPeriodLabel,
} from '../utils/ledgerCalculations';

interface CategorySpikeLineChartProps {
  receipts: Receipt[];
  lineItems: LineItem[];
  budgetPeriods: BudgetPeriod[];
  activeMonthKey: string;
}

const CATEGORIES = Object.keys(CATEGORY_TAXONOMY) as CategoryName[];

const CATEGORY_COLORS: Record<CategoryName, string> = {
  Groceries: '#1E6B4B',
  Household: '#274059',
  Utilities: '#B45309',
  Personal: '#7C3AED',
};

export const CategorySpikeLineChart: React.FC<CategorySpikeLineChartProps> = ({
  receipts,
  lineItems,
  budgetPeriods,
  activeMonthKey,
}) => {
  const [selectedCategories, setSelectedCategories] = useState<'all' | CategoryName[]>('all');
  const [drillMonthKey, setDrillMonthKey] = useState<string | null>(null);
  const [focusedBucketKey, setFocusedBucketKey] = useState<string | null>(null);

  const monthlyTrend = useMemo(
    () => buildCategoryMonthlyTrends(receipts, lineItems, budgetPeriods),
    [receipts, lineItems, budgetPeriods]
  );

  const weeklyTrend = useMemo(() => {
    if (!drillMonthKey) return null;
    return buildCategoryWeeklyTrends(receipts, lineItems, drillMonthKey);
  }, [receipts, lineItems, drillMonthKey]);

  const activeTrend = weeklyTrend ?? monthlyTrend;

  const visibleSeries = useMemo(() => {
    if (selectedCategories === 'all') return activeTrend.series;
    const set = new Set(selectedCategories);
    return activeTrend.series.filter((s) => set.has(s.category));
  }, [activeTrend.series, selectedCategories]);

  const handleToggleCategoryChip = (cat: CategoryName) => {
    setSelectedCategories((prev) => {
      if (prev === 'all') return [cat];
      if (prev.includes(cat)) {
        const next = prev.filter((c) => c !== cat);
        return next.length === 0 ? 'all' : next;
      }
      const next = [...prev, cat];
      return next.length === CATEGORIES.length ? 'all' : next;
    });
  };

  // Build spike alerts across visible categories
  const spikeAlerts = useMemo(() => {
    const alerts: {
      category: CategoryName;
      bucketKey: string;
      bucketLabel: string;
      amountFils: number;
      pctVsAverage: number | null;
    }[] = [];
    for (const s of visibleSeries) {
      for (const pt of s.points) {
        if (pt.isSpike) {
          alerts.push({
            category: s.category,
            bucketKey: pt.key,
            bucketLabel: pt.shortLabel,
            amountFils: pt.amountFils,
            pctVsAverage: pt.pctVsAverage,
          });
        }
      }
    }
    return alerts.sort((a, b) => b.amountFils - a.amountFils);
  }, [visibleSeries]);

  const resolvedFocusedBucketKey = useMemo(() => {
    if (
      focusedBucketKey &&
      activeTrend.buckets.some((b) => b.key === focusedBucketKey)
    ) {
      return focusedBucketKey;
    }
    if (spikeAlerts.length > 0) return spikeAlerts[0].bucketKey;
    return activeTrend.buckets[activeTrend.buckets.length - 1]?.key ?? null;
  }, [focusedBucketKey, activeTrend.buckets, spikeAlerts]);

  const focusedBucketIndex = activeTrend.buckets.findIndex(
    (b) => b.key === resolvedFocusedBucketKey
  );
  const focusedBucket =
    focusedBucketIndex >= 0 ? activeTrend.buckets[focusedBucketIndex] : undefined;

  // Chart SVG dimensions
  const chartWidth = Math.max(520, activeTrend.buckets.length * 96 + 96);
  const chartHeight = 250;
  const padLeft = 68;
  const padRight = 24;
  const padTop = 22;
  const padBottom = 42;
  const plotW = chartWidth - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;

  const maxFils = useMemo(() => {
    let max = 0;
    for (const s of visibleSeries) {
      for (const pt of s.points) {
        if (pt.amountFils > max) max = pt.amountFils;
      }
    }
    return max > 0 ? Math.ceil(max * 1.12) : 10000;
  }, [visibleSeries]);

  const getX = (idx: number) => {
    const count = activeTrend.buckets.length;
    if (count <= 1) return padLeft + plotW / 2;
    return padLeft + (idx / (count - 1)) * plotW;
  };

  const getY = (amountFils: number) => {
    const ratio = Math.min(1, Math.max(0, amountFils / maxFils));
    return padTop + plotH - ratio * plotH;
  };

  const singleSelectedSeries = visibleSeries.length === 1 ? visibleSeries[0] : null;
  const drillTargetMonth =
    monthlyTrend.buckets.some((b) => b.key === activeMonthKey)
      ? activeMonthKey
      : monthlyTrend.buckets[monthlyTrend.buckets.length - 1]?.key ?? '';

  return (
    <section
      aria-labelledby="spike-chart-heading"
      className="bg-white border border-[#E5E0D8] rounded-xl p-5 sm:p-7 space-y-5"
    >
      {/* Header + Drill-down Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-[#1E6B4B]" aria-hidden="true" />
            <h2
              id="spike-chart-heading"
              className="font-display text-xl sm:text-2xl font-semibold text-[#1C201E]"
            >
              {drillMonthKey
                ? `Weekly Category Spend · ${getPeriodLabel(drillMonthKey, 'monthly')}`
                : 'Category Spend Trends & Spikes'}
            </h2>
          </div>
          <p className="text-base text-[#525853] mt-1">
            {drillMonthKey
              ? 'Week-by-week spending inside this month. Spikes above average are flagged.'
              : 'Month-on-month spending per category. Tap any month or click Weekly Drill-Down to inspect weeks.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {drillMonthKey ? (
            <>
              <select
                aria-label="Switch month for weekly breakdown"
                value={drillMonthKey}
                onChange={(e) => {
                  setDrillMonthKey(e.target.value);
                  setFocusedBucketKey(null);
                }}
                className="min-h-[44px] px-3 py-2 rounded-lg border border-[#CFC8BC] bg-white text-base font-medium text-[#1C201E] focus:border-[#1E6B4B] focus:outline-none"
              >
                {monthlyTrend.buckets.map((b) => (
                  <option key={b.key} value={b.key}>
                    {b.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setDrillMonthKey(null);
                  setFocusedBucketKey(null);
                }}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#CFC8BC] bg-[#FAF8F4] text-base font-semibold text-[#1C201E] hover:bg-[#EFEBE2] transition-colors"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Back to Monthly</span>
              </button>
            </>
          ) : (
            drillTargetMonth && (
              <button
                type="button"
                onClick={() => {
                  setDrillMonthKey(drillTargetMonth);
                  setFocusedBucketKey(null);
                }}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#1E6B4B] bg-[#ECF5F0] text-base font-semibold text-[#165339] hover:bg-[#DDF0E6] transition-colors whitespace-nowrap"
              >
                <CalendarRange className="w-4 h-4" aria-hidden="true" />
                <span>Weekly Drill-Down ({getPeriodLabel(drillTargetMonth, 'monthly')})</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Category Filter Chips */}
      <div
        role="group"
        aria-label="Filter categories on chart"
        className="flex flex-wrap items-center gap-2"
      >
        <button
          type="button"
          onClick={() => setSelectedCategories('all')}
          aria-pressed={selectedCategories === 'all'}
          className={`min-h-[44px] px-4 py-2 rounded-lg text-sm sm:text-base font-semibold border transition-colors ${
            selectedCategories === 'all'
              ? 'bg-[#1E6B4B] border-[#1E6B4B] text-white'
              : 'bg-[#FAF8F4] border-[#DCD6CC] text-[#1C201E] hover:bg-[#EFEBE2]'
          }`}
        >
          All Categories
        </button>

        {CATEGORIES.map((cat) => {
          const active =
            selectedCategories === 'all' ? false : selectedCategories.includes(cat);
          const color = CATEGORY_COLORS[cat];
          return (
            <button
              key={cat}
              type="button"
              onClick={() => handleToggleCategoryChip(cat)}
              aria-pressed={active}
              className={`min-h-[44px] px-3.5 py-2 rounded-lg text-sm sm:text-base font-medium border inline-flex items-center gap-2 transition-colors ${
                active
                  ? 'bg-white border-[#1C201E] text-[#1C201E] shadow-xs font-semibold'
                  : selectedCategories === 'all'
                    ? 'bg-white border-[#E5E0D8] text-[#1C201E] hover:bg-[#FAF8F4]'
                    : 'bg-[#FAF8F4] border-[#E5E0D8] text-[#6B716B] hover:text-[#1C201E]'
              }`}
            >
              <span
                className="w-3 h-3 rounded-full shrink-0"
                style={{ backgroundColor: color }}
                aria-hidden="true"
              />
              <span>{cat}</span>
            </button>
          );
        })}
      </div>

      {/* Spike Alerts */}
      {spikeAlerts.length > 0 && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-[#FEF6E7] border border-[#E7C996] text-[#784005] flex flex-wrap items-center gap-2.5"
        >
          <div className="inline-flex items-center gap-2 font-semibold text-sm sm:text-base">
            <AlertTriangle className="w-4 h-4 shrink-0 text-[#B45309]" aria-hidden="true" />
            <span>Spikes above period average:</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {spikeAlerts.map((alert) => (
              <button
                key={`${alert.category}-${alert.bucketKey}`}
                type="button"
                onClick={() => setFocusedBucketKey(alert.bucketKey)}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-white border border-[#E2BA78] text-sm font-medium text-[#784005] hover:bg-[#FFFDF8] transition-colors"
              >
                {alert.category} · {alert.bucketLabel}:{' '}
                <span className="tabular-money font-semibold">
                  {formatFilsAsAED(alert.amountFils)}
                </span>
                {alert.pctVsAverage !== null && ` (+${Math.round(alert.pctVsAverage)}% vs avg)`}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Chart Canvas */}
      {activeTrend.buckets.length === 0 ? (
        <div className="py-10 px-4 rounded-xl bg-[#FAF8F4] border border-[#E5E0D8] text-center">
          <p className="text-base text-[#525853]">
            Add receipts or create monthly budgets to see category trend lines and spike alerts.
          </p>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto -mx-2 px-2">
            <svg
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="w-full min-w-[500px] h-auto select-none"
              role="img"
              aria-label="Category spend line chart"
            >
              {/* Horizontal Y-Axis Gridlines */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const y = padTop + plotH - t * plotH;
                const valFils = Math.round(maxFils * t);
                return (
                  <g key={t}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={chartWidth - padRight}
                      y2={y}
                      stroke="#ECE7DF"
                      strokeDasharray={t === 0 ? undefined : '3 3'}
                    />
                    <text
                      x={padLeft - 8}
                      y={y + 4}
                      textAnchor="end"
                      fontSize={10.5}
                      fill="#525853"
                      style={{ fontFamily: 'IBM Plex Mono, monospace' }}
                    >
                      {Math.round(valFils / 100)}
                    </text>
                  </g>
                );
              })}

              {/* Dashed Average Line when a single category is selected */}
              {singleSelectedSeries && singleSelectedSeries.averageFils > 0 && (
                <g>
                  <line
                    x1={padLeft}
                    y1={getY(singleSelectedSeries.averageFils)}
                    x2={chartWidth - padRight}
                    y2={getY(singleSelectedSeries.averageFils)}
                    stroke="#B45309"
                    strokeWidth={1.5}
                    strokeDasharray="5 4"
                  />
                  <text
                    x={chartWidth - padRight}
                    y={getY(singleSelectedSeries.averageFils) - 5}
                    textAnchor="end"
                    fontSize={10.5}
                    fontWeight={600}
                    fill="#B45309"
                  >
                    Avg {formatFilsAsAED(singleSelectedSeries.averageFils)}
                  </text>
                </g>
              )}

              {/* Active Bucket Vertical Guide */}
              {focusedBucketIndex >= 0 && (
                <line
                  x1={getX(focusedBucketIndex)}
                  y1={padTop}
                  x2={getX(focusedBucketIndex)}
                  y2={padTop + plotH}
                  stroke="#D5CFC4"
                  strokeWidth={1.5}
                />
              )}

              {/* X-Axis Labels */}
              {activeTrend.buckets.map((bucket, idx) => {
                const x = getX(idx);
                const isFocused = bucket.key === resolvedFocusedBucketKey;
                return (
                  <g
                    key={bucket.key}
                    className="cursor-pointer"
                    onClick={() => setFocusedBucketKey(bucket.key)}
                  >
                    <text
                      x={x}
                      y={chartHeight - 14}
                      textAnchor="middle"
                      fontSize={11.5}
                      fontWeight={isFocused ? 700 : 500}
                      fill={isFocused ? '#1E6B4B' : '#525853'}
                    >
                      {bucket.shortLabel}
                    </text>
                  </g>
                );
              })}

              {/* Lines & Points */}
              {visibleSeries.map((series) => {
                const color = CATEGORY_COLORS[series.category];
                const coords = series.points.map((pt, idx) => ({
                  pt,
                  x: getX(idx),
                  y: getY(pt.amountFils),
                }));
                const pathD = coords
                  .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`)
                  .join(' ');

                return (
                  <g key={series.category}>
                    <path
                      d={pathD}
                      fill="none"
                      stroke={color}
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {coords.map(({ pt, x, y }) => {
                      const isFocused = pt.key === resolvedFocusedBucketKey;
                      return (
                        <g
                          key={`${series.category}-${pt.key}`}
                          className="cursor-pointer"
                          onMouseEnter={() => setFocusedBucketKey(pt.key)}
                          onClick={() => {
                            setFocusedBucketKey(pt.key);
                            if (!drillMonthKey && activeTrend.mode === 'monthly') {
                              // Clicking same focused month opens its weekly drill-down
                              if (resolvedFocusedBucketKey === pt.key) {
                                setDrillMonthKey(pt.key);
                                setFocusedBucketKey(null);
                              }
                            }
                          }}
                        >
                          {pt.isSpike && (
                            <circle
                              cx={x}
                              cy={y}
                              r={9}
                              fill="rgba(180, 35, 24, 0.14)"
                              stroke="#B42318"
                              strokeWidth={1.5}
                            />
                          )}
                          <circle
                            cx={x}
                            cy={y}
                            r={isFocused ? 6 : 4.5}
                            fill={pt.isSpike ? '#B42318' : color}
                            stroke="#FFFFFF"
                            strokeWidth={2}
                          />
                          <circle cx={x} cy={y} r={18} fill="transparent">
                            <title>
                              {`${series.category} · ${pt.label}: ${formatFilsAsAED(pt.amountFils)}${
                                pt.isSpike ? ' (Spike above avg)' : ''
                              }`}
                            </title>
                          </circle>
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Focused Period / Week AED Readout Card */}
          {focusedBucket && focusedBucketIndex >= 0 && (
            <div className="p-4 rounded-xl bg-[#FAF8F4] border border-[#E5E0D8] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-[#525853]">
                    {activeTrend.mode === 'monthly' ? 'Selected Month' : 'Selected Week'}
                  </p>
                  <p className="text-base font-semibold text-[#1C201E]">
                    {focusedBucket.label}
                  </p>
                </div>

                {activeTrend.mode === 'monthly' && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrillMonthKey(focusedBucket.key);
                      setFocusedBucketKey(null);
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#1E6B4B] bg-white text-sm font-semibold text-[#1E6B4B] hover:bg-[#ECF5F0] transition-colors"
                  >
                    <CalendarRange className="w-4 h-4" aria-hidden="true" />
                    <span>Inspect Weeks in {focusedBucket.shortLabel}</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {visibleSeries.map((s) => {
                  const pt = s.points[focusedBucketIndex];
                  if (!pt) return null;
                  const color = CATEGORY_COLORS[s.category];
                  return (
                    <div
                      key={s.category}
                      className={`p-3 rounded-lg bg-white border ${
                        pt.isSpike ? 'border-[#E2BA78]' : 'border-[#E5E0D8]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#525853]">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: color }}
                            aria-hidden="true"
                          />
                          <span>{s.category}</span>
                        </span>
                        {pt.isSpike && (
                          <span className="text-xs font-semibold text-[#B42318]">Spike</span>
                        )}
                      </div>
                      <p className="tabular-money text-lg font-semibold text-[#1C201E] mt-1">
                        {formatFilsAsAED(pt.amountFils)}
                      </p>
                      <p className="text-xs text-[#6B716B] mt-0.5 tabular-money">
                        Avg: {formatFilsAsAED(s.averageFils)}
                        {pt.pctVsAverage !== null && pt.amountFils > 0
                          ? ` (${pt.pctVsAverage >= 0 ? '+' : ''}${Math.round(pt.pctVsAverage)}%)`
                          : ''}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};
