import { CHART_FALLBACK_PALETTE, formatChartTick } from '../utils/ooxmlCommon.js';

function niceMax(val) {
  if (!Number.isFinite(val) || val <= 0) return 10;
  const exp = Math.floor(Math.log10(val));
  const frac = val / 10 ** exp;
  let nice = 10;
  if (frac <= 1) nice = 1;
  else if (frac <= 2) nice = 2;
  else if (frac <= 2.5) nice = 2.5;
  else if (frac <= 5) nice = 5;
  else nice = 10;
  return nice * 10 ** exp;
}

function niceMin(val) {
  if (!Number.isFinite(val) || val >= 0) return 0;
  return -niceMax(-val);
}

function computeAxisBounds(chart) {
  const { chartType, grouping, series, categories } = chart;
  const isStacked = grouping === 'stacked' || grouping === 'percentStacked';
  if (grouping === 'percentStacked' && (chartType === 'bar' || chartType === 'area' || chartType === 'line')) {
    return { min: 0, max: 100, isPercent: true };
  }

  let minV = 0;
  let maxV = 0;

  if (isStacked && (chartType === 'bar' || chartType === 'area')) {
    const len = categories.length;
    for (let i = 0; i < len; i += 1) {
      let posSum = 0;
      let negSum = 0;
      for (const s of series) {
        const v = Number(s.values[i]);
        if (!Number.isFinite(v)) continue;
        if (v >= 0) posSum += v;
        else negSum += v;
      }
      if (posSum > maxV) maxV = posSum;
      if (negSum < minV) minV = negSum;
    }
  } else {
    for (const s of series) {
      for (const raw of s.values) {
        const v = Number(raw);
        if (!Number.isFinite(v)) continue;
        if (v > maxV) maxV = v;
        if (v < minV) minV = v;
      }
    }
  }

  if (maxV === 0 && minV === 0) return { min: 0, max: 10, isPercent: false };
  return {
    min: minV < 0 ? niceMin(minV) : 0,
    max: maxV > 0 ? niceMax(maxV) : 0,
    isPercent: false,
  };
}

function truncateLabel(text, maxChars = 14) {
  const str = String(text ?? '').trim();
  if (str.length <= maxChars) return str;
  return `${str.slice(0, maxChars - 1)}…`;
}

function polarToCartesian(cx, cy, r, angleRad) {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

function describeArcSlice(cx, cy, outerR, innerR, startAngle, endAngle) {
  const sweep = endAngle - startAngle;
  if (sweep >= Math.PI * 2 - 0.0001) {
    // Full circle slice
    const mid = startAngle + Math.PI;
    const p1 = polarToCartesian(cx, cy, outerR, startAngle);
    const p2 = polarToCartesian(cx, cy, outerR, mid);
    if (innerR <= 0) {
      return `M ${p1.x} ${p1.y} A ${outerR} ${outerR} 0 1 1 ${p2.x} ${p2.y} A ${outerR} ${outerR} 0 1 1 ${p1.x} ${p1.y} Z`;
    }
    const i1 = polarToCartesian(cx, cy, innerR, startAngle);
    const i2 = polarToCartesian(cx, cy, innerR, mid);
    return `M ${p1.x} ${p1.y} A ${outerR} ${outerR} 0 1 1 ${p2.x} ${p2.y} A ${outerR} ${outerR} 0 1 1 ${p1.x} ${p1.y} Z M ${i1.x} ${i1.y} A ${innerR} ${innerR} 0 1 0 ${i2.x} ${i2.y} A ${innerR} ${innerR} 0 1 0 ${i1.x} ${i1.y} Z`;
  }
  const large = sweep > Math.PI ? 1 : 0;
  const oStart = polarToCartesian(cx, cy, outerR, startAngle);
  const oEnd = polarToCartesian(cx, cy, outerR, endAngle);
  if (innerR <= 0) {
    return `M ${cx} ${cy} L ${oStart.x} ${oStart.y} A ${outerR} ${outerR} 0 ${large} 1 ${oEnd.x} ${oEnd.y} Z`;
  }
  const iEnd = polarToCartesian(cx, cy, innerR, endAngle);
  const iStart = polarToCartesian(cx, cy, innerR, startAngle);
  return `M ${oStart.x} ${oStart.y} A ${outerR} ${outerR} 0 ${large} 1 ${oEnd.x} ${oEnd.y} L ${iEnd.x} ${iEnd.y} A ${innerR} ${innerR} 0 ${large} 0 ${iStart.x} ${iStart.y} Z`;
}

/**
 * Pure React + SVG renderer for OOXML charts extracted from .pptx and .xlsx files.
 */
export default function OoxmlChartView({ chart, compact = false, className = '' }) {
  if (!chart || !chart.series?.length) return null;

  const {
    chartType,
    barDir = 'col',
    grouping = 'clustered',
    title,
    legendPos,
    categories,
    series,
    piePalette,
    hasDataLabels,
    numFmt,
    xAxisTitle,
    yAxisTitle,
  } = chart;

  const W = 600;
  const H = compact ? 320 : 340;
  const showLegend = Boolean(legendPos) && (
    chartType === 'pie' || chartType === 'doughnut' ? categories.length > 0 : series.length > 1 || Boolean(series[0]?.name)
  );

  const padTop = title ? 44 : 20;
  const padBottom = (showLegend && legendPos === 'b' ? 54 : 34) + (xAxisTitle ? 16 : 0);
  const padLeft = (barDir === 'bar' && chartType === 'bar' ? 92 : 54) + (yAxisTitle ? 16 : 0);
  const padRight = showLegend && legendPos === 'r' ? 128 : 22;
  const plotW = Math.max(120, W - padLeft - padRight);
  const plotH = Math.max(100, H - padTop - padBottom);

  const isHorizontalBar = chartType === 'bar' && barDir === 'bar';
  const isStacked = grouping === 'stacked' || grouping === 'percentStacked';

  const { min, max, isPercent } = computeAxisBounds(chart);
  const span = Math.max(0.0001, max - min);
  const tickCount = 5;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => min + (span * i) / tickCount);

  const yFor = (val) => padTop + plotH - ((val - min) / span) * plotH;
  const xForVal = (val) => padLeft + ((val - min) / span) * plotW;

  const renderLegendItems = () => {
    if (chartType === 'pie' || chartType === 'doughnut') {
      return categories.slice(0, 10).map((cat, idx) => ({
        label: truncateLabel(cat, 18),
        color: piePalette?.[idx] || CHART_FALLBACK_PALETTE[idx % CHART_FALLBACK_PALETTE.length],
      }));
    }
    return series.slice(0, 10).map((s, idx) => ({
      label: truncateLabel(s.name, 20),
      color: s.color || CHART_FALLBACK_PALETTE[idx % CHART_FALLBACK_PALETTE.length],
    }));
  };

  const legendItems = showLegend ? renderLegendItems() : [];

  return (
    <div
      data-testid="ooxml-chart"
      className={`w-full h-full flex flex-col bg-white border border-gray-200/90 rounded-lg overflow-hidden text-[#1f2328] ${className}`}
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-full block"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={title || 'Grafico'}
      >
        {/* Title */}
        {title && (
          <text
            x={W / 2}
            y={25}
            textAnchor="middle"
            fill="#374151"
            fontSize="15"
            fontWeight="700"
            fontFamily="Calibri, system-ui, sans-serif"
          >
            {truncateLabel(title, 54)}
          </text>
        )}

        {/* --- BAR / COLUMN --- */}
        {chartType === 'bar' && !isHorizontalBar && (() => {
          const catCount = Math.max(1, categories.length);
          const groupW = plotW / catCount;
          const zeroY = yFor(0);
          return (
            <g>
              {ticks.map((t, ti) => {
                const y = yFor(t);
                return (
                  <g key={ti}>
                    <line x1={padLeft} y1={y} x2={padLeft + plotW} y2={y} stroke={t === 0 ? '#9ca3af' : '#e5e7eb'} strokeWidth={t === 0 ? 1.2 : 1} />
                    <text x={padLeft - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#6b7280">
                      {isPercent ? `${Math.round(t)}%` : formatChartTick(t, numFmt)}
                    </text>
                  </g>
                );
              })}

              {categories.map((cat, ci) => {
                const catX = padLeft + ci * groupW;
                const innerPad = groupW * 0.18;
                const usableW = Math.max(6, groupW - innerPad * 2);

                let posBase = 0;
                let negBase = 0;
                const stackTotal = grouping === 'percentStacked'
                  ? series.reduce((sum, s) => sum + Math.max(0, Math.abs(Number(s.values[ci]) || 0)), 0) || 1
                  : 1;

                return (
                  <g key={ci}>
                    {series.map((s, si) => {
                      const raw = Number(s.values[ci]);
                      if (!Number.isFinite(raw)) return null;
                      const val = grouping === 'percentStacked' ? (raw / stackTotal) * 100 : raw;
                      const barColor = s.pointColors?.[ci] || s.color;

                      if (isStacked) {
                        const start = val >= 0 ? posBase : negBase;
                        const end = start + val;
                        if (val >= 0) posBase = end;
                        else negBase = end;
                        const yTop = yFor(Math.max(start, end));
                        const yBot = yFor(Math.min(start, end));
                        const barH = Math.max(1, yBot - yTop);
                        return (
                          <g key={si}>
                            <rect
                              x={catX + innerPad}
                              y={yTop}
                              width={usableW}
                              height={barH}
                              fill={barColor}
                              rx={1}
                            >
                              <title>{`${s.name} · ${cat}: ${formatChartTick(raw, numFmt)}`}</title>
                            </rect>
                            {hasDataLabels && barH > 14 && (
                              <text
                                x={catX + groupW / 2}
                                y={yTop + barH / 2 + 4}
                                textAnchor="middle"
                                fontSize="9.5"
                                fill="#ffffff"
                                fontWeight="600"
                              >
                                {isPercent ? `${Math.round(val)}%` : formatChartTick(raw, numFmt)}
                              </text>
                            )}
                          </g>
                        );
                      }

                      const barW = Math.max(3, usableW / series.length - 2);
                      const bx = catX + innerPad + si * (usableW / series.length) + 1;
                      const yVal = yFor(val);
                      const yTop = Math.min(zeroY, yVal);
                      const barH = Math.max(1.5, Math.abs(zeroY - yVal));
                      return (
                        <g key={si}>
                          <rect x={bx} y={yTop} width={barW} height={barH} fill={barColor} rx={1.5}>
                            <title>{`${s.name} · ${cat}: ${formatChartTick(raw, numFmt)}`}</title>
                          </rect>
                          {hasDataLabels && (
                            <text
                              x={bx + barW / 2}
                              y={val >= 0 ? yTop - 4 : yTop + barH + 11}
                              textAnchor="middle"
                              fontSize="9.5"
                              fill="#374151"
                              fontWeight="600"
                            >
                              {formatChartTick(raw, numFmt)}
                            </text>
                          )}
                        </g>
                      );
                    })}

                    <text
                      x={catX + groupW / 2}
                      y={padTop + plotH + 15}
                      textAnchor="middle"
                      fontSize="10.5"
                      fill="#4b5563"
                    >
                      {truncateLabel(cat, catCount > 8 ? 8 : 13)}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })()}

        {/* --- HORIZONTAL BAR --- */}
        {chartType === 'bar' && isHorizontalBar && (() => {
          const catCount = Math.max(1, categories.length);
          const groupH = plotH / catCount;
          const zeroX = xForVal(0);
          return (
            <g>
              {ticks.map((t, ti) => {
                const x = xForVal(t);
                return (
                  <g key={ti}>
                    <line x1={x} y1={padTop} x2={x} y2={padTop + plotH} stroke={t === 0 ? '#9ca3af' : '#e5e7eb'} strokeWidth={t === 0 ? 1.2 : 1} />
                    <text x={x} y={padTop + plotH + 15} textAnchor="middle" fontSize="10.5" fill="#6b7280">
                      {isPercent ? `${Math.round(t)}%` : formatChartTick(t, numFmt)}
                    </text>
                  </g>
                );
              })}

              {categories.map((cat, ci) => {
                const catY = padTop + ci * groupH;
                const innerPad = groupH * 0.18;
                const usableH = Math.max(6, groupH - innerPad * 2);
                let posBase = 0;
                let negBase = 0;
                const stackTotal = grouping === 'percentStacked'
                  ? series.reduce((sum, s) => sum + Math.max(0, Math.abs(Number(s.values[ci]) || 0)), 0) || 1
                  : 1;

                return (
                  <g key={ci}>
                    <text
                      x={padLeft - 8}
                      y={catY + groupH / 2 + 4}
                      textAnchor="end"
                      fontSize="10.5"
                      fill="#4b5563"
                    >
                      {truncateLabel(cat, 14)}
                    </text>
                    {series.map((s, si) => {
                      const raw = Number(s.values[ci]);
                      if (!Number.isFinite(raw)) return null;
                      const val = grouping === 'percentStacked' ? (raw / stackTotal) * 100 : raw;
                      const barColor = s.pointColors?.[ci] || s.color;
                      if (isStacked) {
                        const start = val >= 0 ? posBase : negBase;
                        const end = start + val;
                        if (val >= 0) posBase = end;
                        else negBase = end;
                        const xL = xForVal(Math.min(start, end));
                        const xR = xForVal(Math.max(start, end));
                        return (
                          <rect key={si} x={xL} y={catY + innerPad} width={Math.max(1, xR - xL)} height={usableH} fill={barColor} rx={1}>
                            <title>{`${s.name} · ${cat}: ${formatChartTick(raw, numFmt)}`}</title>
                          </rect>
                        );
                      }
                      const bh = Math.max(3, usableH / series.length - 1.5);
                      const by = catY + innerPad + si * (usableH / series.length) + 0.75;
                      const xv = xForVal(val);
                      const xL = Math.min(zeroX, xv);
                      const bw = Math.max(1.5, Math.abs(xv - zeroX));
                      return (
                        <g key={si}>
                          <rect x={xL} y={by} width={bw} height={bh} fill={barColor} rx={1.5}>
                            <title>{`${s.name} · ${cat}: ${formatChartTick(raw, numFmt)}`}</title>
                          </rect>
                          {hasDataLabels && (
                            <text x={xL + bw + 4} y={by + bh / 2 + 3.5} fontSize="9.5" fill="#374151" fontWeight="600">
                              {formatChartTick(raw, numFmt)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </g>
          );
        })()}

        {/* --- LINE / AREA --- */}
        {(chartType === 'line' || chartType === 'area') && (() => {
          const catCount = Math.max(1, categories.length);
          const xForCat = (i) => catCount === 1 ? padLeft + plotW / 2 : padLeft + (i / (catCount - 1)) * plotW;
          const zeroY = yFor(0);

          const cumulative = new Array(catCount).fill(0);
          return (
            <g>
              {ticks.map((t, ti) => {
                const y = yFor(t);
                return (
                  <g key={ti}>
                    <line x1={padLeft} y1={y} x2={padLeft + plotW} y2={y} stroke={t === 0 ? '#9ca3af' : '#e5e7eb'} strokeWidth={t === 0 ? 1.2 : 1} />
                    <text x={padLeft - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#6b7280">
                      {isPercent ? `${Math.round(t)}%` : formatChartTick(t, numFmt)}
                    </text>
                  </g>
                );
              })}

              {categories.map((cat, ci) => (
                <text
                  key={ci}
                  x={xForCat(ci)}
                  y={padTop + plotH + 15}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="#4b5563"
                >
                  {catCount > 10 && ci % 2 === 1 ? '' : truncateLabel(cat, 10)}
                </text>
              ))}

              {series.map((s, si) => {
                const pts = [];
                const basePts = [];
                for (let ci = 0; ci < catCount; ci += 1) {
                  const raw = Number(s.values[ci]);
                  if (!Number.isFinite(raw)) continue;
                  const stackTotal = grouping === 'percentStacked'
                    ? series.reduce((sum, sr) => sum + Math.max(0, Number(sr.values[ci]) || 0), 0) || 1
                    : 1;
                  const val = grouping === 'percentStacked' ? (raw / stackTotal) * 100 : raw;
                  const prev = isStacked ? cumulative[ci] : 0;
                  const next = prev + val;
                  if (isStacked) cumulative[ci] = next;
                  pts.push({ x: xForCat(ci), y: yFor(next), raw, cat: categories[ci] });
                  basePts.push({ x: xForCat(ci), y: isStacked ? yFor(prev) : zeroY });
                }
                if (pts.length === 0) return null;
                const linePath = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
                const areaPath = chartType === 'area'
                  ? `${linePath} ${[...basePts].reverse().map(p => `L ${p.x} ${p.y}`).join(' ')} Z`
                  : null;
                return (
                  <g key={si}>
                    {areaPath && <path d={areaPath} fill={s.color} fillOpacity={isStacked ? 0.8 : 0.28} />}
                    <path d={linePath} fill="none" stroke={s.color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
                    {chartType === 'line' && pts.map((p, pi) => (
                      <g key={pi}>
                        <circle cx={p.x} cy={p.y} r={3.8} fill="#ffffff" stroke={s.color} strokeWidth={2.2}>
                          <title>{`${s.name} · ${p.cat}: ${formatChartTick(p.raw, numFmt)}`}</title>
                        </circle>
                        {hasDataLabels && (
                          <text x={p.x} y={p.y - 8} textAnchor="middle" fontSize="9.5" fill="#374151" fontWeight="600">
                            {formatChartTick(p.raw, numFmt)}
                          </text>
                        )}
                      </g>
                    ))}
                  </g>
                );
              })}
            </g>
          );
        })()}

        {/* --- PIE / DOUGHNUT --- */}
        {(chartType === 'pie' || chartType === 'doughnut') && (() => {
          const vals = series[0].values.map(v => Math.max(0, Number(v) || 0));
          const total = vals.reduce((a, b) => a + b, 0) || 1;
          const cx = showLegend && legendPos === 'r' ? padLeft + plotW * 0.45 : W / 2;
          const cy = padTop + plotH / 2;
          const outerR = Math.max(40, Math.min(plotW, plotH) * 0.44);
          const innerR = chartType === 'doughnut' ? outerR * 0.54 : 0;

          let cursor = -Math.PI / 2;
          return (
            <g>
              {vals.map((val, idx) => {
                if (val <= 0) return null;
                const sliceAngle = (val / total) * Math.PI * 2;
                const start = cursor;
                const end = cursor + sliceAngle;
                cursor = end;
                const mid = (start + end) / 2;
                const color = piePalette?.[idx] || CHART_FALLBACK_PALETTE[idx % CHART_FALLBACK_PALETTE.length];
                const pct = Math.round((val / total) * 100);
                const labelR = innerR > 0 ? (outerR + innerR) / 2 : outerR * 0.64;
                const lp = polarToCartesian(cx, cy, labelR, mid);
                return (
                  <g key={idx}>
                    <path
                      d={describeArcSlice(cx, cy, outerR, innerR, start, end)}
                      fill={color}
                      stroke="#ffffff"
                      strokeWidth={1.8}
                    >
                      <title>{`${categories[idx] || idx + 1}: ${formatChartTick(val, numFmt)} (${pct}%)`}</title>
                    </path>
                    {(hasDataLabels || pct >= 8) && (
                      <text
                        x={lp.x}
                        y={lp.y + 4}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="700"
                        fill="#ffffff"
                      >
                        {`${pct}%`}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })()}

        {/* --- SCATTER (XY) --- */}
        {chartType === 'scatter' && (() => {
          const allX = series.flatMap(s => (s.xValues || s.values.map((_, i) => i + 1)).filter(Number.isFinite));
          const xMin = allX.length ? Math.min(0, ...allX) : 0;
          const xMax = allX.length ? niceMax(Math.max(...allX)) : 10;
          const xSpan = Math.max(0.0001, xMax - xMin);
          const xTicks = Array.from({ length: 6 }, (_, i) => xMin + (xSpan * i) / 5);
          const mapX = (v) => padLeft + ((v - xMin) / xSpan) * plotW;

          return (
            <g>
              {ticks.map((t, ti) => {
                const y = yFor(t);
                return (
                  <g key={`y-${ti}`}>
                    <line x1={padLeft} y1={y} x2={padLeft + plotW} y2={y} stroke="#e5e7eb" strokeWidth={1} />
                    <text x={padLeft - 8} y={y + 4} textAnchor="end" fontSize="10.5" fill="#6b7280">{formatChartTick(t, numFmt)}</text>
                  </g>
                );
              })}
              {xTicks.map((t, ti) => {
                const x = mapX(t);
                return (
                  <g key={`x-${ti}`}>
                    <line x1={x} y1={padTop} x2={x} y2={padTop + plotH} stroke="#f3f4f6" strokeWidth={1} />
                    <text x={x} y={padTop + plotH + 15} textAnchor="middle" fontSize="10.5" fill="#6b7280">{formatChartTick(t)}</text>
                  </g>
                );
              })}
              {series.map((s, si) => s.values.map((yVal, pi) => {
                const xVal = s.xValues ? s.xValues[pi] : pi + 1;
                if (!Number.isFinite(yVal) || !Number.isFinite(xVal)) return null;
                return (
                  <circle key={`${si}-${pi}`} cx={mapX(xVal)} cy={yFor(yVal)} r={4.5} fill={s.color} fillOpacity={0.85} stroke="#fff" strokeWidth={1.2}>
                    <title>{`${s.name}: (${xVal}, ${yVal})`}</title>
                  </circle>
                );
              }))}
            </g>
          );
        })()}

        {/* --- RADAR --- */}
        {chartType === 'radar' && (() => {
          const cx = W / 2;
          const cy = padTop + plotH / 2;
          const R = Math.max(40, Math.min(plotW, plotH) * 0.44);
          const count = Math.max(3, categories.length);
          const angleFor = (i) => -Math.PI / 2 + (i / count) * Math.PI * 2;
          const maxR = Math.max(0.0001, max);
          return (
            <g>
              {[0.25, 0.5, 0.75, 1].map((f, ri) => (
                <polygon
                  key={ri}
                  points={Array.from({ length: count }, (_, i) => {
                    const p = polarToCartesian(cx, cy, R * f, angleFor(i));
                    return `${p.x},${p.y}`;
                  }).join(' ')}
                  fill="none"
                  stroke="#e5e7eb"
                />
              ))}
              {categories.map((cat, i) => {
                const end = polarToCartesian(cx, cy, R, angleFor(i));
                const lp = polarToCartesian(cx, cy, R + 14, angleFor(i));
                return (
                  <g key={i}>
                    <line x1={cx} y1={cy} x2={end.x} y2={end.y} stroke="#e5e7eb" />
                    <text x={lp.x} y={lp.y + 3} textAnchor="middle" fontSize="10" fill="#4b5563">{truncateLabel(cat, 10)}</text>
                  </g>
                );
              })}
              {series.map((s, si) => {
                const poly = categories.map((_, i) => {
                  const v = Math.max(0, Number(s.values[i]) || 0);
                  const p = polarToCartesian(cx, cy, (v / maxR) * R, angleFor(i));
                  return `${p.x},${p.y}`;
                }).join(' ');
                return (
                  <polygon key={si} points={poly} fill={s.color} fillOpacity={0.22} stroke={s.color} strokeWidth={2} />
                );
              })}
            </g>
          );
        })()}

        {/* Axis Titles */}
        {xAxisTitle && (
          <text x={padLeft + plotW / 2} y={H - (showLegend && legendPos === 'b' ? 30 : 8)} textAnchor="middle" fontSize="11" fill="#4b5563" fontWeight="600">
            {truncateLabel(xAxisTitle, 38)}
          </text>
        )}
        {yAxisTitle && (
          <text
            x={16}
            y={padTop + plotH / 2}
            textAnchor="middle"
            fontSize="11"
            fill="#4b5563"
            fontWeight="600"
            transform={`rotate(-90 16 ${padTop + plotH / 2})`}
          >
            {truncateLabel(yAxisTitle, 32)}
          </text>
        )}

        {/* Legend */}
        {legendItems.length > 0 && legendPos === 'r' && (
          <g transform={`translate(${W - padRight + 14}, ${padTop + 12})`}>
            {legendItems.map((item, idx) => (
              <g key={idx} transform={`translate(0, ${idx * 20})`}>
                <rect x={0} y={-8} width={10} height={10} rx={2} fill={item.color} />
                <text x={15} y={1} fontSize="10.5" fill="#4b5563">{item.label}</text>
              </g>
            ))}
          </g>
        )}
        {legendItems.length > 0 && legendPos !== 'r' && (() => {
          const itemW = Math.min(118, (W - 40) / Math.max(1, Math.min(legendItems.length, 5)));
          const totalW = Math.min(legendItems.length, 5) * itemW;
          const startX = (W - totalW) / 2;
          const baseY = H - (legendItems.length > 5 ? 24 : 12);
          return (
            <g>
              {legendItems.map((item, idx) => {
                const row = Math.floor(idx / 5);
                const col = idx % 5;
                return (
                  <g key={idx} transform={`translate(${startX + col * itemW}, ${baseY + row * 14})`}>
                    <rect x={0} y={-8} width={9} height={9} rx={2} fill={item.color} />
                    <text x={13} y={0} fontSize="10" fill="#4b5563">{truncateLabel(item.label, 14)}</text>
                  </g>
                );
              })}
            </g>
          );
        })()}
      </svg>
    </div>
  );
}
