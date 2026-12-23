import { useState } from 'react';
import { colIndexToLetter } from '../utils/ooxmlCommon.js';
import OoxmlChartView from './OoxmlChartView.jsx';

/**
 * Faithful Excel (.xlsx / .csv) sheet viewer preserving colors, borders, fonts,
 * alignments, merged cells, column widths, row heights, sheet tabs, formulas (fx bar), images, and charts.
 */
export default function XlsxPreview({ sheets, activeSheet, setActiveSheet }) {
  const [selected, setSelected] = useState(null);
  const currentSheet = sheets[activeSheet] || null;

  if (!currentSheet) {
    return (
      <div className="flex-1 flex items-center justify-center p-10 text-sm text-on-surface-variant">
        Foglio vuoto.
      </div>
    );
  }

  // Support both upgraded rich cells ({ value, style, isNumeric }) and plain CSV string rows
  const isRich = Boolean(
    currentSheet.rows?.length &&
    currentSheet.rows[0]?.length &&
    typeof currentSheet.rows[0][0] === 'object' &&
    currentSheet.rows[0][0] !== null
  );

  const rowCount = currentSheet.rows?.length || 0;
  const colCount = rowCount > 0 ? Math.max(...currentSheet.rows.map(r => r.length), 0) : 0;
  const hiddenSet = new Set(currentSheet.hiddenCells || []);
  const merges = currentSheet.merges || {};
  const charts = currentSheet.charts || [];
  const images = currentSheet.images || [];
  const hasGrid = rowCount > 0 && colCount > 0;

  const selectedRef = selected && selected.sheet === activeSheet
    ? `${colIndexToLetter(selected.c)}${selected.r + 1}`
    : null;
  const selectedCellRaw = selected && selected.sheet === activeSheet
    ? currentSheet.rows?.[selected.r]?.[selected.c]
    : null;
  const selectedCellObj = selectedCellRaw && typeof selectedCellRaw === 'object'
    ? selectedCellRaw
    : selectedCellRaw !== undefined && selectedCellRaw !== null
      ? { value: selectedCellRaw, formula: null }
      : null;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#f3f4f6] dark:bg-[#1b1e24]" data-testid="preview-sheet-wrap">
      {/* Excel-style formula bar */}
      {isRich && hasGrid && (
        <div
          data-testid="xlsx-formula-bar"
          className="flex items-center gap-2 px-3 py-1.5 border-b border-outline-variant bg-surface-container shrink-0 text-xs"
        >
          <span className="font-mono font-semibold text-on-surface-variant min-w-[44px] text-center px-1.5 py-0.5 rounded bg-surface-container-highest tabular-nums">
            {selectedRef || 'A1'}
          </span>
          <span className="font-serif italic font-bold text-[#16a34a] select-none px-1">fx</span>
          <div className="flex-1 min-w-0 font-mono text-[11.5px] text-on-surface truncate px-2 py-0.5 rounded bg-surface-container-lowest border border-outline-variant/60">
            {selectedCellObj?.formula
              ? selectedCellObj.formula
              : selectedCellObj?.value !== undefined && selectedCellObj?.value !== ''
                ? String(selectedCellObj.value)
                : 'Seleziona una cella per vedere la formula'}
          </div>
        </div>
      )}

      {/* Main sheet scroll area */}
      <div className="flex-1 overflow-auto p-2.5 sm:p-4 space-y-4">
        {hasGrid && (
          <div className="inline-block min-w-full bg-white text-[#1f2328] border border-[#cbd5e1] shadow-sm">
            <table
              className="border-collapse text-[12px] sm:text-[12.5px]"
              style={{ fontFamily: 'Calibri, system-ui, sans-serif', tableLayout: isRich ? 'fixed' : 'auto' }}
            >
              {isRich && currentSheet.colWidths?.length > 0 && (
                <colgroup>
                  <col style={{ width: '40px' }} />
                  {Array.from({ length: colCount }, (_, cIdx) => (
                    <col key={cIdx} style={{ width: `${currentSheet.colWidths[cIdx] || 104}px` }} />
                  ))}
                </colgroup>
              )}
              <thead>
                <tr>
                  <th
                    className="sticky top-0 left-0 z-30 bg-[#e5e7eb] border-r border-b border-[#cbd5e1] w-10 h-6"
                    aria-label="Angolo foglio"
                  />
                  {Array.from({ length: colCount }, (_, cIdx) => (
                    <th
                      key={cIdx}
                      className="sticky top-0 z-20 bg-[#f1f5f9] border-r border-b border-[#cbd5e1] px-2 py-0.5 text-center font-mono text-[10.5px] font-semibold text-[#475569] select-none h-6"
                    >
                      {colIndexToLetter(cIdx)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {currentSheet.rows.map((row, rIdx) => {
                  const rowH = currentSheet.rowHeights?.[rIdx];
                  return (
                    <tr key={rIdx} style={rowH ? { height: `${rowH}px` } : undefined}>
                      <td className="sticky left-0 z-10 bg-[#f1f5f9] border-r border-b border-[#cbd5e1] font-mono text-[10px] text-[#475569] select-none text-center tabular-nums px-1 py-0.5">
                        {rIdx + 1}
                      </td>
                      {Array.from({ length: colCount }, (_, cIdx) => {
                        const key = `${rIdx}:${cIdx}`;
                        if (hiddenSet.has(key)) return null;
                        const merge = merges[key];
                        const rawCell = row[cIdx];
                        const cellObj = isRich
                          ? (rawCell || { value: '', style: null, isNumeric: false })
                          : { value: rawCell ?? '', style: rIdx === 0 ? { backgroundColor: '#e2e8f0', fontWeight: 700 } : null, isNumeric: false };

                        const isSelected = Boolean(selected && selected.sheet === activeSheet && selected.r === rIdx && selected.c === cIdx);
                        const style = {
                          borderRight: '1px solid #e2e8f0',
                          borderBottom: '1px solid #e2e8f0',
                          padding: '3px 7px',
                          verticalAlign: 'bottom',
                          textAlign: cellObj.isNumeric ? 'right' : 'left',
                          overflow: 'hidden',
                          wordBreak: 'break-word',
                          cursor: isRich ? 'pointer' : undefined,
                          ...(cellObj.style || {}),
                          ...(cellObj.isError ? { color: '#b91c1c', fontWeight: 600 } : {}),
                        };

                        const tooltip = cellObj.formula
                          ? `${cellObj.formula}${cellObj.value ? `  →  ${cellObj.value}` : ''}`
                          : cellObj.value ? String(cellObj.value) : undefined;

                        return (
                          <td
                            key={cIdx}
                            colSpan={merge?.colSpan > 1 ? merge.colSpan : undefined}
                            rowSpan={merge?.rowSpan > 1 ? merge.rowSpan : undefined}
                            style={style}
                            onClick={isRich ? () => setSelected({ sheet: activeSheet, r: rIdx, c: cIdx }) : undefined}
                            className={isSelected ? 'ring-2 ring-inset ring-[#16a34a]' : undefined}
                            title={tooltip}
                          >
                            {cellObj.value}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {currentSheet.truncated && (
          <div className="text-center text-xs text-on-surface-variant">
            Anteprima limitata alle prime 300 righe. Scarica il file per vedere tutto.
          </div>
        )}

        {/* Embedded Excel Charts */}
        {charts.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1" data-testid="xlsx-charts-grid">
            {charts.map((chart, idx) => (
              <div key={idx} className="h-[300px] sm:h-[340px] shadow-sm rounded-lg overflow-hidden">
                <OoxmlChartView chart={chart} />
              </div>
            ))}
          </div>
        )}

        {/* Embedded Excel Images */}
        {images.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {images.map((img, idx) => (
              <div key={idx} className="rounded-lg bg-white border border-gray-200 p-2 shadow-sm">
                <img src={img.url} alt={img.alt} className="w-full max-h-72 object-contain block" />
              </div>
            ))}
          </div>
        )}

        {!hasGrid && charts.length === 0 && images.length === 0 && (
          <div className="flex items-center justify-center p-12 text-sm text-on-surface-variant">
            Foglio vuoto.
          </div>
        )}
      </div>

      {/* Excel-style bottom sheet tabs */}
      {sheets.length > 0 && (
        <div className="flex items-center gap-1 px-3 py-1.5 border-t border-outline-variant bg-surface-container overflow-x-auto shrink-0">
          {sheets.map((sh, i) => {
            const hasCharts = (sh.charts?.length || 0) > 0;
            const active = activeSheet === i;
            return (
              <button
                key={`${sh.name}-${i}`}
                type="button"
                onClick={() => setActiveSheet(i)}
                className={`px-3 py-1 rounded-t-md text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1 border-b-2 ${
                  active
                    ? 'bg-white text-[#15803d] border-[#16a34a] shadow-xs'
                    : 'bg-surface-container-high/70 text-on-surface-variant border-transparent hover:text-on-surface'
                }`}
              >
                <span>{sh.name}</span>
                {hasCharts && <span className="icon text-[13px]" aria-hidden="true">bar_chart</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
