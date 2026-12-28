import React, { useMemo, useState } from 'react';
import { AlertTriangle, PiggyBank } from 'lucide-react';
import {
  SankeyFlowGraph,
  SankeyLinkData,
  SankeyNodeData,
  SankeyNodeTone,
  formatFilsAsAED,
} from '../utils/ledgerCalculations';

interface SankeyFlowCardProps {
  graph: SankeyFlowGraph;
}

const NODE_COLORS: Record<SankeyNodeTone, { node: string; link: string }> = {
  budget: { node: '#475569', link: 'rgba(71, 85, 105, 0.24)' },
  spend: { node: '#525853', link: 'rgba(82, 88, 83, 0.24)' },
  saved: { node: '#1E6B4B', link: 'rgba(30, 107, 75, 0.26)' },
  over: { node: '#B42318', link: 'rgba(180, 35, 24, 0.25)' },
  cash: { node: '#165339', link: 'rgba(22, 83, 57, 0.26)' },
  card: { node: '#274059', link: 'rgba(39, 64, 89, 0.26)' },
  category: { node: '#2C7A5B', link: 'rgba(44, 122, 91, 0.23)' },
  subType: { node: '#B45309', link: 'rgba(180, 83, 9, 0.20)' },
  other: { node: '#767B75', link: 'rgba(118, 123, 117, 0.22)' },
};

interface PositionedNode extends SankeyNodeData {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PositionedLink extends SankeyLinkData {
  path: string;
  strokeWidth: number;
}

function buildSankeyGeometry(graph: SankeyFlowGraph): {
  width: number;
  height: number;
  nodes: PositionedNode[];
  links: PositionedLink[];
} {
  const width = 660;
  const topPad = 20;
  const bottomPad = 20;
  const nodeWidth = 14;
  const colX: Record<0 | 1 | 2, number> = {
    0: 142,
    1: 318,
    2: 492,
  };

  const cols: Record<0 | 1 | 2, SankeyNodeData[]> = {
    0: graph.nodes.filter((n) => n.column === 0),
    1: graph.nodes.filter((n) => n.column === 1),
    2: graph.nodes.filter((n) => n.column === 2),
  };

  const maxCount = Math.max(cols[0].length, cols[1].length, cols[2].length, 1);
  const height = Math.max(250, topPad + bottomPad + maxCount * 32);
  const usableHeight = height - topPad - bottomPad;

  const nodeMap = new Map<string, PositionedNode>();
  const positionedNodes: PositionedNode[] = [];

  const gap = 10;
  for (const colIdx of [0, 1, 2] as const) {
    const colNodes = cols[colIdx];
    if (colNodes.length === 0) continue;

    const totalFils = colNodes.reduce((sum, n) => sum + n.amountFils, 0) || 1;
    const totalGaps = Math.max(0, colNodes.length - 1) * gap;
    const availableForBars = Math.max(80, usableHeight - totalGaps);
    const minBarH = 10;

    // Reserve minimum height so tiny slices remain visible & clickable, scaling remainder proportionally
    const rawHeights = colNodes.map((n) =>
      Math.max(minBarH, (n.amountFils / totalFils) * availableForBars)
    );
    const rawSum = rawHeights.reduce((a, b) => a + b, 0);
    const scale = rawSum > availableForBars ? availableForBars / rawSum : 1;
    const finalHeights = rawHeights.map((h) => Math.max(6, h * scale));
    const blockHeight =
      finalHeights.reduce((a, b) => a + b, 0) + Math.max(0, colNodes.length - 1) * gap;
    let currentY = topPad + Math.max(0, (usableHeight - blockHeight) / 2);

    colNodes.forEach((n, idx) => {
      const h = finalHeights[idx];
      const positioned: PositionedNode = {
        ...n,
        x: colX[colIdx],
        y: currentY,
        width: nodeWidth,
        height: h,
      };
      nodeMap.set(n.id, positioned);
      positionedNodes.push(positioned);
      currentY += h + gap;
    });
  }

  // Sort links cleanly by source Y then target Y to minimize crossings
  const sortedLinks = [...graph.links].sort((a, b) => {
    const sa = nodeMap.get(a.sourceId)?.y ?? 0;
    const sb = nodeMap.get(b.sourceId)?.y ?? 0;
    if (sa !== sb) return sa - sb;
    const ta = nodeMap.get(a.targetId)?.y ?? 0;
    const tb = nodeMap.get(b.targetId)?.y ?? 0;
    return ta - tb;
  });

  const outUsed = new Map<string, number>();
  const inUsed = new Map<string, number>();
  const positionedLinks: PositionedLink[] = [];

  for (const link of sortedLinks) {
    const src = nodeMap.get(link.sourceId);
    const tgt = nodeMap.get(link.targetId);
    if (!src || !tgt) continue;

    const srcTotal = src.amountFils > 0 ? src.amountFils : 1;
    const tgtTotal = tgt.amountFils > 0 ? tgt.amountFils : 1;
    const hFromSrc = (link.amountFils / srcTotal) * src.height;
    const hFromTgt = (link.amountFils / tgtTotal) * tgt.height;
    const thickness = Math.max(2, Math.min(hFromSrc, hFromTgt));

    const srcOffset = outUsed.get(src.id) ?? 0;
    const tgtOffset = inUsed.get(tgt.id) ?? 0;

    const y0 = src.y + srcOffset + hFromSrc / 2;
    const y1 = tgt.y + tgtOffset + hFromTgt / 2;

    outUsed.set(src.id, srcOffset + hFromSrc);
    inUsed.set(tgt.id, tgtOffset + hFromTgt);

    const x0 = src.x + src.width;
    const x1 = tgt.x;
    const cpx = (x0 + x1) / 2;

    const path = `M ${x0} ${y0} C ${cpx} ${y0}, ${cpx} ${y1}, ${x1} ${y1}`;
    positionedLinks.push({
      ...link,
      path,
      strokeWidth: Math.max(2.5, (hFromSrc + hFromTgt) / 2, thickness),
    });
  }

  return { width, height, nodes: positionedNodes, links: positionedLinks };
}

export const SankeyFlowCard: React.FC<SankeyFlowCardProps> = ({ graph }) => {
  const [selectedInfo, setSelectedInfo] = useState<{
    id: string;
    label: string;
    amountFils: number;
    sharePct: number;
  } | null>(null);

  const geometry = useMemo(() => buildSankeyGeometry(graph), [graph]);

  return (
    <article className="bg-white border border-[#E5E0D8] rounded-xl p-5 sm:p-6 flex flex-col justify-between space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-display text-lg sm:text-xl font-semibold text-[#1C201E]">
              {graph.title}
            </h3>
            <p className="text-sm text-[#525853] mt-0.5">{graph.subtitle}</p>
          </div>

          {graph.overBudgetFils > 0 ? (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#FECDCA] bg-[#FEF3F2] text-sm font-semibold text-[#B42318] shrink-0"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="tabular-money">
                Over Budget: +{formatFilsAsAED(graph.overBudgetFils)}
              </span>
            </span>
          ) : (
            graph.remainingFils > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#C6DFD1] bg-[#ECF5F0] text-sm font-semibold text-[#165339] shrink-0">
                <PiggyBank className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="tabular-money">
                  Saved: {formatFilsAsAED(graph.remainingFils)}
                </span>
              </span>
            )
          )}
        </div>
      </div>

      {graph.nodes.length === 0 ? (
        <div className="py-10 px-4 rounded-lg bg-[#FAF8F4] border border-[#E5E0D8] text-center">
          <p className="text-base text-[#525853]">
            No spending or budget data recorded for this period yet.
          </p>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto -mx-2 px-2 pb-1">
            <svg
              viewBox={`0 0 ${geometry.width} ${geometry.height}`}
              className="w-full min-w-[540px] h-auto select-none"
              role="img"
              aria-label={`${graph.title} diagram`}
            >
              {/* Links */}
              <g>
                {geometry.links.map((link) => {
                  const isActive = selectedInfo?.id === link.id;
                  const strokeColor =
                    isActive ? NODE_COLORS[link.tone].node : NODE_COLORS[link.tone].link;
                  return (
                    <path
                      key={link.id}
                      d={link.path}
                      fill="none"
                      stroke={strokeColor}
                      strokeOpacity={isActive ? 0.55 : 0.9}
                      strokeWidth={link.strokeWidth}
                      className="cursor-pointer transition-opacity hover:opacity-80"
                      onMouseEnter={() =>
                        setSelectedInfo({
                          id: link.id,
                          label: `${link.sourceLabel} → ${link.targetLabel}`,
                          amountFils: link.amountFils,
                          sharePct: link.sharePct,
                        })
                      }
                      onClick={() =>
                        setSelectedInfo({
                          id: link.id,
                          label: `${link.sourceLabel} → ${link.targetLabel}`,
                          amountFils: link.amountFils,
                          sharePct: link.sharePct,
                        })
                      }
                    >
                      <title>
                        {`${link.sourceLabel} → ${link.targetLabel}: ${formatFilsAsAED(
                          link.amountFils
                        )} (${link.sharePct.toFixed(1)}%)`}
                      </title>
                    </path>
                  );
                })}
              </g>

              {/* Nodes & Labels */}
              <g>
                {geometry.nodes.map((node) => {
                  const palette = NODE_COLORS[node.tone];
                  const isSelected = selectedInfo?.id === node.id;
                  const midY = node.y + node.height / 2;

                  const labelX =
                    node.column === 0
                      ? node.x - 8
                      : node.column === 1
                        ? node.x + node.width + 7
                        : node.x + node.width + 8;
                  const textAnchor = node.column === 0 ? 'end' : 'start';

                  return (
                    <g
                      key={node.id}
                      tabIndex={0}
                      role="button"
                      aria-label={`${node.label}: ${formatFilsAsAED(node.amountFils)} (${node.sharePct.toFixed(1)}%)`}
                      className="cursor-pointer focus:outline-none"
                      onMouseEnter={() =>
                        setSelectedInfo({
                          id: node.id,
                          label: node.label,
                          amountFils: node.amountFils,
                          sharePct: node.sharePct,
                        })
                      }
                      onFocus={() =>
                        setSelectedInfo({
                          id: node.id,
                          label: node.label,
                          amountFils: node.amountFils,
                          sharePct: node.sharePct,
                        })
                      }
                      onClick={() =>
                        setSelectedInfo({
                          id: node.id,
                          label: node.label,
                          amountFils: node.amountFils,
                          sharePct: node.sharePct,
                        })
                      }
                    >
                      <rect
                        x={node.x}
                        y={node.y}
                        width={node.width}
                        height={node.height}
                        rx={3}
                        fill={palette.node}
                        stroke={isSelected ? '#1C201E' : 'transparent'}
                        strokeWidth={isSelected ? 1.5 : 0}
                      />
                      <text
                        x={labelX}
                        y={midY - 2}
                        textAnchor={textAnchor}
                        dominantBaseline="auto"
                        fontSize={11.5}
                        fontWeight={600}
                        fill="#1C201E"
                        stroke="#FFFFFF"
                        strokeWidth={3.5}
                        paintOrder="stroke"
                      >
                        {node.label}
                      </text>
                      <text
                        x={labelX}
                        y={midY + 10}
                        textAnchor={textAnchor}
                        dominantBaseline="auto"
                        fontSize={10.5}
                        fontWeight={500}
                        fill="#525853"
                        stroke="#FFFFFF"
                        strokeWidth={3.5}
                        paintOrder="stroke"
                        style={{ fontFamily: 'IBM Plex Mono, monospace' }}
                      >
                        {formatFilsAsAED(node.amountFils)}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>

          {/* Interactive Readout Bar (works on touch & desktop hover) */}
          <div className="px-3.5 py-2.5 rounded-lg bg-[#FAF8F4] border border-[#E5E0D8] flex flex-wrap items-center justify-between gap-2 text-sm">
            {selectedInfo ? (
              <>
                <span className="font-medium text-[#1C201E]">{selectedInfo.label}</span>
                <span className="tabular-money font-semibold text-[#1E6B4B]">
                  {formatFilsAsAED(selectedInfo.amountFils)} ({selectedInfo.sharePct.toFixed(1)}%)
                </span>
              </>
            ) : (
              <span className="text-[#525853]">
                Tap or hover any bar or ribbon above to inspect exact AED flow amounts.
              </span>
            )}
          </div>
        </>
      )}
    </article>
  );
};
