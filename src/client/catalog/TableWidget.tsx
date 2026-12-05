import type { ActionDispatchOptions } from '@a2ui/web_core/v1_0'
import {
  columnFilteringFeature,
  createColumnHelper,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  type SortingState,
  sortFn_basic,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import {
  type CSSProperties,
  Fragment,
  memo,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
} from 'react'
import { safeStringifyJson } from '../../shared/constants.ts'
import type { RuntimeUiMessages } from '../../shared/i18n.ts'
import { useHorizontalScrollEdges, useTransientFlag } from '../dom-hooks.ts'
import { useRuntimeMessages } from '../i18n.ts'
import { DshButton, DshInput, DshSearchIcon, DshTag, type TagTone } from '../ui/primitives.tsx'
import css from './Catalog.module.css'
import { buildSparklineGeometry } from './stat-file-helpers.ts'
import {
  compareFormattedNumericCells,
  compareTableAlphanumericCells,
  computeNextCrossFilterValue,
  computeTableNumericSummary,
  detectNumericColumnKeys,
  estimateTableVisualUnits,
  filterTableRowsByField,
  formatTableExpandDetail,
  formatTableToCsv,
  formatTableToMarkdown,
  getOwnProp,
  isEmptyTableCell,
  normalizeCrossFilterTokens,
  normalizeTableRows,
  parseNumericScalarForBar,
  parseSparklineCellPoints,
  resolveTableBadgeTone,
} from './v4-helpers.ts'
import { copyTextToClipboard, weightStyle } from './widget-helpers.tsx'

type RowRecord = Record<string, unknown>

const TABLE_FEATURES = tableFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  rowSortingFeature,
  rowPaginationFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  filterFns: { includesString: filterFn_includesString },
  sortFns: {
    alphanumeric: (rowA, rowB, columnId) =>
      compareTableAlphanumericCells(rowA.getValue(columnId), rowB.getValue(columnId)),
    basic: sortFn_basic,
    formattedNumeric: (rowA, rowB, columnId) =>
      compareFormattedNumericCells(rowA.getValue(columnId), rowB.getValue(columnId)),
  },
  columnMeta: {} as {
    align: 'left' | 'center' | 'right'
    isNumeric: boolean
    wrapProse: boolean
  },
})

const columnHelper = createColumnHelper<typeof TABLE_FEATURES, RowRecord>()
const SEARCH_ICON_14 = <DshSearchIcon size={14} />

export type TableColumnFormat = 'text' | 'badge' | 'bar' | 'delta' | 'sparkline' | 'code'

export interface TableColumnInput {
  readonly key: string
  readonly label: string
  readonly align?: 'left' | 'center' | 'right' | undefined
  readonly sortable?: boolean | undefined
  readonly format?: TableColumnFormat | undefined
  readonly max?: number | undefined
  readonly lowerIsBetter?: boolean | undefined
}

export function resolveTableTrendPolarity(
  dir: 'up' | 'down' | 'neutral',
  lowerIsBetter?: boolean,
): 'good' | 'bad' | 'neutral' {
  if (dir === 'neutral') return 'neutral'
  if (lowerIsBetter) return dir === 'down' ? 'good' : 'bad'
  return dir === 'up' ? 'good' : 'bad'
}

export interface TableWidgetProps {
  readonly rows: unknown
  readonly columns?: readonly TableColumnInput[] | undefined
  readonly title?: string | undefined
  readonly searchable?: boolean | undefined
  readonly pageSize?: number | undefined
  readonly exportable?: boolean | undefined
  readonly selectable?: boolean | undefined
  readonly batchLabel?: string | undefined
  readonly showSummary?: boolean | undefined
  readonly expandKey?: string | undefined
  readonly filterField?: string | undefined
  readonly filterValue?: string | readonly string[] | undefined
  readonly onFilterValueChange?: ((next: string | string[]) => void) | undefined
  readonly stickyFirstColumn?: boolean | undefined
  readonly action?: ((options?: ActionDispatchOptions) => Promise<unknown> | unknown) | undefined
  readonly weight?: number | undefined
}

function formatCellValue(value: unknown, msg: RuntimeUiMessages): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'boolean') return value ? msg.boolYes : msg.boolNo
  if (typeof value === 'object') return safeStringifyJson(value, 0)
  return String(value)
}

function renderFormattedTableCell(
  value: unknown,
  format: TableColumnFormat | undefined,
  colMax: number,
  msg: RuntimeUiMessages,
  lowerIsBetter?: boolean,
) {
  if (!format || format === 'text') return formatCellValue(value, msg)
  if (format === 'badge') {
    const text = formatCellValue(value, msg)
    if (text === '—' || text === '') return '—'
    const { label, tone } = resolveTableBadgeTone(text)
    return (
      <span data-a2ui-badge-tone={tone}>
        <DshTag tone={tone as TagTone}>{label}</DshTag>
      </span>
    )
  }
  if (format === 'code') {
    const text = formatCellValue(value, msg)
    return text === '—' ? '—' : <code className={css.tableCodeChip}>{text}</code>
  }
  if (format === 'delta') {
    const text = formatCellValue(value, msg)
    const trimmed = text.trim()
    const num = parseNumericScalarForBar(value)
    const hasNegSign = trimmed.startsWith('-') || trimmed.startsWith('\u2212')
    const hasPosSign = trimmed.startsWith('+')
    const dir =
      num === 0 || trimmed === '-' || trimmed === '—' || trimmed === '' || trimmed.startsWith('±')
        ? 'neutral'
        : hasPosSign || (num !== null && num > 0 && !hasNegSign)
          ? 'up'
          : hasNegSign || (num !== null && num < 0)
            ? 'down'
            : 'neutral'
    return (
      <span
        className={css.tableDeltaCell}
        data-dir={dir}
        data-invert={lowerIsBetter ? 'true' : undefined}
      >
        {text}
      </span>
    )
  }
  if (format === 'bar') {
    const text = formatCellValue(value, msg)
    const num = parseNumericScalarForBar(value)
    if (num === null) return text
    const pct = Math.max(0, Math.min(100, colMax > 0 ? (Math.max(0, num) / colMax) * 100 : 0))
    return (
      <span className={css.tableBarCell}>
        <span className={css.tableBarTrack} aria-hidden="true">
          <span className={css.tableBarFill} style={{ width: `${pct.toFixed(1)}%` }} />
        </span>
        <span className={css.tableBarVal}>{text}</span>
      </span>
    )
  }
  if (format === 'sparkline') {
    const pts = parseSparklineCellPoints(value)
    const geom = buildSparklineGeometry(pts, 56, 18, 2)
    if (!geom) return formatCellValue(value, msg)
    const first = pts[0] ?? 0
    const last = pts[pts.length - 1] ?? 0
    const polarity = resolveTableTrendPolarity(
      last > first ? 'up' : last < first ? 'down' : 'neutral',
      lowerIsBetter,
    )
    const strokeColor =
      polarity === 'good'
        ? 'var(--dsw-alias-state-success-primary, #10b981)'
        : polarity === 'bad'
          ? 'var(--dsw-alias-state-error-primary, #ef4444)'
          : 'var(--dsw-alias-state-business-primary, #4d6bfe)'
    return (
      <svg
        viewBox="0 0 56 18"
        width="56"
        height="18"
        className={css.tableSparkSvg}
        aria-label={pts.join(', ')}
      >
        <path
          d={geom.linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  return formatCellValue(value, msg)
}

function triggerCsvDownload(csvText: string, baseTitle: string): void {
  if (
    typeof document === 'undefined' ||
    !document.body ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined'
  ) {
    copyTextToClipboard(csvText)
    return
  }
  let anchor: HTMLAnchorElement | null = null
  try {
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const rawSlug = baseTitle.trim().replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
    let sStart = 0
    while (sStart < rawSlug.length && rawSlug[sStart] === '-') sStart += 1
    let sEnd = rawSlug.length
    while (sEnd > sStart && rawSlug[sEnd - 1] === '-') sEnd -= 1
    const slug = rawSlug.slice(sStart, sEnd)
    anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${slug || 'a2ui-table'}.csv`
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch {
    copyTextToClipboard(csvText)
  } finally {
    if (anchor?.parentNode) {
      anchor.parentNode.removeChild(anchor)
    }
  }
}

export const TableWidget = memo(function TableWidget({
  rows: rawRows,
  columns: explicitCols,
  title,
  searchable = false,
  pageSize = 10,
  exportable = false,
  selectable = false,
  batchLabel,
  showSummary = false,
  expandKey,
  filterField,
  filterValue,
  onFilterValueChange,
  stickyFirstColumn = false,
  action,
  weight,
}: TableWidgetProps) {
  const msg = useRuntimeMessages()
  const normalizedData = useMemo(() => normalizeTableRows(rawRows), [rawRows])
  const activeCrossFilterTokens = useMemo(
    () => normalizeCrossFilterTokens(filterValue),
    [filterValue],
  )
  const activeCrossFilterKey = activeCrossFilterTokens.join('\0')
  const activeCrossFilterDisplay = activeCrossFilterTokens.join(' · ')
  const data = useMemo(
    () =>
      filterTableRowsByField(normalizedData, filterField, activeCrossFilterTokens) as RowRecord[],
    [normalizedData, filterField, activeCrossFilterTokens],
  )
  const [sorting, setSorting] = useState<SortingState>([])
  const [searchInput, setSearchInput] = useState('')
  const globalFilter = useDeferredValue(searchInput)
  const safePageSize =
    typeof pageSize === 'number' && Number.isFinite(pageSize) ? Math.trunc(pageSize) : 10
  const clampedPageSize = Math.max(1, Math.min(100, safePageSize))
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: clampedPageSize })
  const [selectedIndices, setSelectedIndices] = useState<ReadonlySet<number>>(() => new Set())
  const [expandedIndices, setExpandedIndices] = useState<ReadonlySet<number>>(() => new Set())
  const [compact, setCompact] = useState(false)
  const [copiedMd, markCopiedMd] = useTransientFlag(1300)
  const [prevCrossFilterKey, setPrevCrossFilterKey] = useState(activeCrossFilterKey)
  const [prevFilterField, setPrevFilterField] = useState(filterField)
  const normalizedDataSnap = useMemo(() => safeStringifyJson(normalizedData, 0), [normalizedData])
  const [prevNormalizedDataSnap, setPrevNormalizedDataSnap] = useState(normalizedDataSnap)
  const [prevPageSize, setPrevPageSize] = useState(clampedPageSize)

  if (prevPageSize !== clampedPageSize) {
    setPrevPageSize(clampedPageSize)
    setPagination((prev) => ({ pageIndex: 0, pageSize: clampedPageSize || prev.pageSize }))
  }

  if (
    prevCrossFilterKey !== activeCrossFilterKey ||
    prevFilterField !== filterField ||
    prevNormalizedDataSnap !== normalizedDataSnap
  ) {
    setPrevCrossFilterKey(activeCrossFilterKey)
    setPrevFilterField(filterField)
    setPrevNormalizedDataSnap(normalizedDataSnap)
    if (pagination.pageIndex !== 0) {
      setPagination((prev) => ({ ...prev, pageIndex: 0 }))
    }
    if (selectedIndices.size > 0) setSelectedIndices(new Set())
    if (expandedIndices.size > 0) setExpandedIndices(new Set())
  }

  const inferredCols = useMemo<readonly TableColumnInput[]>(() => {
    if (Array.isArray(explicitCols) && explicitCols.length > 0) {
      const seenKeys = new Set<string>()
      const valid: TableColumnInput[] = []
      for (const c of explicitCols) {
        if (!c || typeof c !== 'object' || typeof c.key !== 'string') continue
        const key = c.key.trim()
        if (key === '' || seenKeys.has(key)) continue
        seenKeys.add(key)
        valid.push({
          ...c,
          key,
          label: c.label !== undefined && c.label !== null ? String(c.label) : key,
        })
      }
      if (valid.length > 0) return valid
    }
    const keys = new Set<string>()
    for (const row of normalizedData.slice(0, 25)) {
      for (const k of Object.keys(row)) {
        if (expandKey && k === expandKey) continue
        keys.add(k)
      }
    }
    return [...keys].map((key) => ({ key, label: key, sortable: true }))
  }, [explicitCols, normalizedData, expandKey])

  const hasExpandColumn = useMemo(
    () =>
      Boolean(
        expandKey &&
          normalizedData.some((r) => {
            const v = getOwnProp(r, expandKey)
            return v !== undefined && v !== null && v !== ''
          }),
      ),
    [expandKey, normalizedData],
  )

  const numericKeySet = useMemo(
    () => detectNumericColumnKeys(inferredCols, normalizedData),
    [inferredCols, normalizedData],
  )

  const barMaxByCol = useMemo(() => {
    const map = new Map<string, number>()
    for (const col of inferredCols) {
      if (col.format !== 'bar') continue
      if (typeof col.max === 'number' && Number.isFinite(col.max) && col.max > 0) {
        map.set(col.key, col.max)
        continue
      }
      let maxFound = 0
      let nonEmptyCount = 0
      let allPercent = true
      for (const r of normalizedData) {
        const rawCell = getOwnProp(r, col.key)
        const n = parseNumericScalarForBar(rawCell)
        if (n !== null) {
          nonEmptyCount += 1
          if (n > maxFound) maxFound = n
          if (typeof rawCell !== 'string' || !rawCell.trim().endsWith('%')) {
            allPercent = false
          }
        }
      }
      map.set(
        col.key,
        nonEmptyCount > 0 && allPercent && maxFound <= 100 ? 100 : maxFound > 0 ? maxFound : 100,
      )
    }
    return map
  }, [inferredCols, normalizedData])

  const columns = useMemo(
    () =>
      columnHelper.columns(
        inferredCols.map((col) => {
          const isNumeric =
            col.format !== 'sparkline' &&
            col.format !== 'badge' &&
            col.format !== 'code' &&
            numericKeySet.has(col.key)
          const rawNumber =
            normalizedData.length > 0 &&
            normalizedData.some((r) => typeof getOwnProp(r, col.key) === 'number') &&
            normalizedData.every((r) => {
              const v = getOwnProp(r, col.key)
              return v === null || v === undefined || typeof v === 'number'
            })
          const wrapProse =
            !isNumeric &&
            !col.format &&
            normalizedData.slice(0, 40).some((r) => {
              const formatted = formatCellValue(getOwnProp(r, col.key), msg)
              return formatted.includes('\n') || estimateTableVisualUnits(formatted) > 14
            })
          const align = col.align ?? (isNumeric ? 'right' : 'left')
          const colMax = barMaxByCol.get(col.key) ?? 100
          return columnHelper.accessor(
            (row) => {
              const v = getOwnProp(row, col.key)
              return isEmptyTableCell(v) ? undefined : v
            },
            {
              id: col.key,
              header: String(col.label ?? col.key),
              enableSorting: col.format === 'sparkline' ? false : col.sortable !== false,
              sortUndefined: 'last',
              sortFn: rawNumber ? 'basic' : isNumeric ? 'formattedNumeric' : 'alphanumeric',
              meta: { align, isNumeric, wrapProse },
              cell: (info) =>
                renderFormattedTableCell(
                  getOwnProp(info.row.original, col.key),
                  col.format,
                  colMax,
                  msg,
                  col.lowerIsBetter,
                ),
            },
          )
        }),
      ),
    [inferredCols, numericKeySet, normalizedData, msg, barMaxByCol],
  )

  const table = useTable({
    features: TABLE_FEATURES,
    data,
    columns,
    state: { sorting, globalFilter, pagination },
    onSortingChange: setSorting,
    onGlobalFilterChange: setSearchInput,
    onPaginationChange: setPagination,
    globalFilterFn: (row, _columnId, filterValue) => {
      const q = String(filterValue ?? '')
        .trim()
        .toLowerCase()
      if (q === '') return true
      return Object.values(row.original).some((val) =>
        formatCellValue(val, msg).toLowerCase().includes(q),
      )
    },
  })

  const filteredRows = table.getFilteredRowModel().rows
  const sortedRows = table.getSortedRowModel().rows
  const pageRows = table.getRowModel().rows
  const totalFiltered = filteredRows.length
  const pageCount = table.getPageCount()
  const pageIndex = table.state.pagination.pageIndex
  if (pageCount > 0 && pageIndex >= pageCount) {
    setPagination((prev) => ({ ...prev, pageIndex: Math.max(0, pageCount - 1) }))
  }

  const summaryMap = useMemo(
    () =>
      showSummary
        ? computeTableNumericSummary(
            inferredCols,
            filteredRows.map((r) => r.original),
            numericKeySet,
            msg.tableAvgLabel,
          )
        : null,
    [showSummary, inferredCols, filteredRows, numericKeySet, msg.tableAvgLabel],
  )

  const allPageSelected =
    selectable && pageRows.length > 0 && pageRows.every((r) => selectedIndices.has(r.index))
  const somePageSelected =
    selectable && pageRows.length > 0 && pageRows.some((r) => selectedIndices.has(r.index))
  const selectedRowsList = useMemo(
    () => filteredRows.filter((r) => selectedIndices.has(r.index)).map((r) => r.original),
    [filteredRows, selectedIndices],
  )

  const toggleRowIndex = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  const toggleExpandRow = (idx: number) => {
    setExpandedIndices((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  const toggleSelectPage = () => {
    setSelectedIndices((prev) => {
      const next = new Set(prev)
      if (allPageSelected) {
        for (const r of pageRows) next.delete(r.index)
      } else {
        for (const r of pageRows) next.add(r.index)
      }
      return next
    })
  }

  const handleCopyMarkdown = () => {
    const md = formatTableToMarkdown(
      inferredCols,
      sortedRows.map((r) => r.original),
      numericKeySet,
    )
    copyTextToClipboard(md, markCopiedMd)
  }

  const handleExportCsv = () => {
    const csv = formatTableToCsv(
      inferredCols,
      sortedRows.map((r) => r.original),
    )
    triggerCsvDownload(csv, title || 'table-export')
  }

  const handleBatchDispatch = () => {
    if (!action || selectedRowsList.length === 0) return
    void action({
      metadata: {
        extensions: {
          dshSelection: {
            source: 'tableBatch',
            label: batchLabel || msg.tableBatchDefault,
            value: `${selectedRowsList.length}`,
            count: selectedRowsList.length,
            selectedRows: selectedRowsList,
          },
        },
      },
    })
  }

  const showProControls = exportable || selectable
  const showToolbar = Boolean(title || searchable || showProControls || activeCrossFilterDisplay)
  const tableScrollRef = useRef<HTMLDivElement | null>(null)
  const scrollEdges = useHorizontalScrollEdges(
    tableScrollRef,
    `${columns.length}:${pageRows.length}:${compact ? 1 : 0}:${stickyFirstColumn ? 1 : 0}`,
  )
  const colSpanTotal = Math.max(
    1,
    columns.length + (selectable ? 1 : 0) + (hasExpandColumn ? 1 : 0),
  )
  const expandStickyLeft = 0
  const checkStickyLeft = hasExpandColumn ? 30 : 0
  const firstColStickyLeft = (hasExpandColumn ? 30 : 0) + (selectable ? 34 : 0)
  const stickyVar = (px: number): CSSProperties => ({ '--sticky-left': `${px}px` }) as CSSProperties

  return (
    <div
      className={css.tableCard}
      style={weightStyle(weight, 240)}
      data-a2ui-table=""
      data-a2ui-table-filter={activeCrossFilterDisplay || undefined}
      data-density={compact ? 'compact' : 'standard'}
    >
      {showToolbar ? (
        <div className={css.tableToolbar}>
          <div className={css.proTableLeftGroup}>
            {title ? <span className={css.tableTitle}>{title}</span> : null}
            {activeCrossFilterDisplay ? (
              <span className={css.crossFilterChip} data-a2ui-table-filter-chip="">
                <span>{msg.tableFilterActive(activeCrossFilterDisplay)}</span>
                {onFilterValueChange ? (
                  <button
                    type="button"
                    className={css.crossFilterClear}
                    aria-label={msg.tableClearFilter}
                    onClick={() => onFilterValueChange(Array.isArray(filterValue) ? [] : '')}
                  >
                    ×
                  </button>
                ) : null}
              </span>
            ) : null}
            {selectable && selectedRowsList.length > 0 ? (
              <span className={css.crossFilterChip}>
                <span>{msg.tableSelectedCount(selectedRowsList.length)}</span>
                <button
                  type="button"
                  className={css.crossFilterClear}
                  aria-label={msg.multiSelectClearAll}
                  onClick={() => setSelectedIndices(new Set())}
                >
                  ×
                </button>
              </span>
            ) : null}
          </div>

          <div className={css.proTableRightGroup}>
            {selectable && selectedRowsList.length > 0 && typeof action === 'function' ? (
              <DshButton size="sm" variant="primary" onClick={handleBatchDispatch}>
                {batchLabel || msg.tableBatchDefault}
              </DshButton>
            ) : null}

            {searchable ? (
              <div className={css.tableSearch}>
                <DshInput
                  icon={SEARCH_ICON_14}
                  value={searchInput}
                  onChange={(e) => {
                    setSearchInput(e.target.value)
                    table.setPageIndex(0)
                  }}
                  placeholder={msg.tableSearchPlaceholder}
                  aria-label={msg.tableSearchAria}
                />
              </div>
            ) : null}

            {showProControls ? (
              <div className={css.proTableToolBtns}>
                <button
                  type="button"
                  className={css.diffCopyBtn}
                  onClick={() => setCompact((v) => !v)}
                >
                  {compact ? msg.tableDensityCompact : msg.tableDensityStandard}
                </button>
                {exportable ? (
                  <>
                    <button type="button" className={css.diffCopyBtn} onClick={handleCopyMarkdown}>
                      {copiedMd ? msg.copiedCheck : msg.tableCopyMarkdown}
                    </button>
                    <button type="button" className={css.diffCopyBtn} onClick={handleExportCsv}>
                      {msg.tableExportCsv}
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        ref={tableScrollRef}
        className={css.tableScroll}
        data-scroll-left={!stickyFirstColumn && scrollEdges.canScrollLeft ? 'true' : undefined}
        data-scroll-right={scrollEdges.canScrollRight ? 'true' : undefined}
      >
        <table className={compact ? `${css.table} ${css.tableCompact}` : css.table}>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hasExpandColumn ? (
                  <th
                    className={`${css.th} ${css.proExpandCell}${stickyFirstColumn ? ` ${css.tableStickyCol}` : ''}`}
                    style={stickyFirstColumn ? stickyVar(expandStickyLeft) : undefined}
                  />
                ) : null}
                {selectable ? (
                  <th
                    className={`${css.th} ${css.proCheckCell}${stickyFirstColumn ? ` ${css.tableStickyCol}` : ''}`}
                    style={stickyFirstColumn ? stickyVar(checkStickyLeft) : undefined}
                  >
                    <input
                      ref={(el) => {
                        if (el) el.indeterminate = somePageSelected && !allPageSelected
                      }}
                      type="checkbox"
                      checked={allPageSelected}
                      disabled={pageRows.length === 0}
                      onChange={toggleSelectPage}
                      aria-label={msg.tableSelectAllAria}
                      className={css.proCheckbox}
                    />
                  </th>
                ) : null}
                {hg.headers.map((header, hIdx) => {
                  const meta = header.column.columnDef.meta
                  const canSort = header.column.getCanSort()
                  const sorted = header.column.getIsSorted()
                  const isSticky = stickyFirstColumn && hIdx === 0
                  return (
                    <th
                      key={header.id}
                      className={`${css.th} ${canSort ? css.thSortable : ''} ${isSticky ? `${css.tableStickyCol} ${css.tableStickyColEdge}` : ''}`}
                      style={{
                        textAlign: meta?.align ?? 'left',
                        ...(isSticky ? stickyVar(firstColStickyLeft) : undefined),
                      }}
                      tabIndex={canSort ? 0 : undefined}
                      aria-sort={
                        sorted === 'asc'
                          ? 'ascending'
                          : sorted === 'desc'
                            ? 'descending'
                            : canSort
                              ? 'none'
                              : undefined
                      }
                      onClick={canSort ? header.column.getToggleSortingHandler() : undefined}
                      onKeyDown={
                        canSort
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                header.column.toggleSorting()
                              }
                            }
                          : undefined
                      }
                    >
                      {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                      {sorted === 'asc' ? ' ↑' : sorted === 'desc' ? ' ↓' : ''}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {pageRows.length === 0 ? (
              <tr>
                <td className={css.emptyCell} colSpan={colSpanTotal}>
                  {msg.tableEmpty}
                </td>
              </tr>
            ) : (
              pageRows.map((row) => {
                const canCrossFilterRow = Boolean(
                  filterField && onFilterValueChange && !action && !selectable,
                )
                const clickable = (typeof action === 'function' && !selectable) || canCrossFilterRow
                const rowChecked = selectable && selectedIndices.has(row.index)
                const detailText =
                  hasExpandColumn && expandKey
                    ? formatTableExpandDetail(getOwnProp(row.original, expandKey))
                    : ''
                const isExpanded = detailText !== '' && expandedIndices.has(row.index)
                const triggerRow = () => {
                  if (canCrossFilterRow && filterField && onFilterValueChange) {
                    const rawCell = getOwnProp(row.original, filterField)
                    const scalarVal =
                      rawCell === null || rawCell === undefined
                        ? ''
                        : typeof rawCell === 'string' ||
                            typeof rawCell === 'number' ||
                            typeof rawCell === 'boolean'
                          ? String(rawCell).trim()
                          : formatCellValue(rawCell, msg)
                    if (scalarVal && scalarVal !== '—') {
                      onFilterValueChange(computeNextCrossFilterValue(filterValue, scalarVal))
                    }
                    return
                  }
                  if (!action) return
                  const firstKey = inferredCols[0]?.key
                  const label =
                    firstKey !== undefined
                      ? formatCellValue(getOwnProp(row.original, firstKey), msg)
                      : msg.tableRowFallback(row.index + 1)
                  void action({
                    metadata: {
                      extensions: {
                        dshSelection: {
                          source: 'table',
                          index: row.index,
                          label,
                          row: row.original,
                        },
                      },
                    },
                  })
                }
                return (
                  <Fragment key={row.id}>
                    <tr
                      className={
                        rowChecked ? css.trSelected : clickable ? css.trInteractive : undefined
                      }
                      tabIndex={clickable ? 0 : undefined}
                      onClick={clickable ? triggerRow : undefined}
                      onKeyDown={
                        clickable
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                triggerRow()
                              }
                            }
                          : undefined
                      }
                    >
                      {hasExpandColumn ? (
                        <td
                          className={`${css.td} ${css.proExpandCell}${stickyFirstColumn ? ` ${css.tableStickyCol}` : ''}`}
                          style={stickyFirstColumn ? stickyVar(expandStickyLeft) : undefined}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          {detailText !== '' ? (
                            <button
                              type="button"
                              className={css.proExpandBtn}
                              aria-expanded={isExpanded}
                              aria-label={msg.tableExpandRowAria}
                              onClick={() => toggleExpandRow(row.index)}
                            >
                              {isExpanded ? '▾' : '▸'}
                            </button>
                          ) : null}
                        </td>
                      ) : null}
                      {selectable ? (
                        <td
                          className={`${css.td} ${css.proCheckCell}${stickyFirstColumn ? ` ${css.tableStickyCol}` : ''}`}
                          style={stickyFirstColumn ? stickyVar(checkStickyLeft) : undefined}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={rowChecked}
                            onChange={() => toggleRowIndex(row.index)}
                            aria-label={msg.tableSelectRowAria(row.index + 1)}
                            className={css.proCheckbox}
                          />
                        </td>
                      ) : null}
                      {row.getAllCells().map((cell, cIdx) => {
                        const meta = cell.column.columnDef.meta
                        const isSticky = stickyFirstColumn && cIdx === 0
                        const stickyCls = isSticky
                          ? ` ${css.tableStickyCol} ${css.tableStickyColEdge}`
                          : ''
                        const cellCls = meta?.isNumeric
                          ? `${css.td} ${css.tdNum}${stickyCls}`
                          : meta?.wrapProse
                            ? `${css.td} ${css.tdProse}${stickyCls}`
                            : `${css.td} ${css.tdNowrap}${stickyCls}`
                        return (
                          <td
                            key={cell.id}
                            className={cellCls}
                            style={{
                              textAlign: meta?.align ?? 'left',
                              ...(isSticky ? stickyVar(firstColStickyLeft) : undefined),
                            }}
                          >
                            <table.FlexRender cell={cell} />
                          </td>
                        )
                      })}
                    </tr>
                    {isExpanded ? (
                      <tr className={css.proExpandTr}>
                        <td colSpan={colSpanTotal} className={css.proExpandTd}>
                          <pre className={css.proExpandPre}>{detailText}</pre>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                )
              })
            )}
          </tbody>
          {summaryMap && filteredRows.length > 0 ? (
            <tfoot>
              <tr className={css.proSummaryRow}>
                {hasExpandColumn ? (
                  <td
                    className={`${css.td} ${css.proExpandCell}${stickyFirstColumn ? ` ${css.tableStickyCol}` : ''}`}
                    style={stickyFirstColumn ? stickyVar(expandStickyLeft) : undefined}
                  />
                ) : null}
                {selectable ? (
                  <td
                    className={`${css.td} ${css.proCheckCell}${stickyFirstColumn ? ` ${css.tableStickyCol}` : ''}`}
                    style={stickyFirstColumn ? stickyVar(checkStickyLeft) : undefined}
                  />
                ) : null}
                {inferredCols.map((col, idx) => {
                  const isSticky = stickyFirstColumn && idx === 0
                  const stickyCls = isSticky
                    ? ` ${css.tableStickyCol} ${css.tableStickyColEdge}`
                    : ''
                  const footCls = numericKeySet.has(col.key)
                    ? `${css.td} ${css.tdNum}${stickyCls}`
                    : `${css.td}${stickyCls}`
                  return (
                    <td
                      key={col.key}
                      className={footCls}
                      style={{
                        textAlign: col.align ?? (numericKeySet.has(col.key) ? 'right' : 'left'),
                        ...(isSticky ? stickyVar(firstColStickyLeft) : undefined),
                      }}
                    >
                      {idx === 0 && !getOwnProp(summaryMap, col.key)
                        ? msg.tableSummaryLabel(filteredRows.length)
                        : ((getOwnProp(summaryMap, col.key) as string | undefined) ?? '')}
                    </td>
                  )
                })}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>

      {pageCount > 1 ? (
        <div className={css.pagination}>
          <span>{msg.tablePaginationSummary(totalFiltered, pageIndex + 1, pageCount)}</span>
          <div className={css.pageButtons}>
            <DshButton
              variant="outline"
              size="sm"
              disabled={!table.getCanPreviousPage()}
              onClick={() => table.previousPage()}
            >
              {msg.tablePrevPage}
            </DshButton>
            <DshButton
              variant="outline"
              size="sm"
              disabled={!table.getCanNextPage()}
              onClick={() => table.nextPage()}
            >
              {msg.tableNextPage}
            </DshButton>
          </div>
        </div>
      ) : null}
    </div>
  )
})
