import {
  type ActionDispatchOptions,
  AudioPlayerApi,
  IconApi,
  ImageApi,
  VideoApi,
} from '@a2ui/web_core/v1_0'
import { useContext, useId, useMemo, useState } from 'react'
import {
  BadgeApi,
  ChartApi,
  CodeApi,
  ProgressApi,
  StatApi,
  TableApi,
} from '../../shared/catalog-schema.ts'
import { parseFileTarget } from '../file-opener.tsx'
import { useRuntimeMessages } from '../i18n.ts'
import { DshCodeBlock, DshImageLightbox, DshTag, type TagTone } from '../ui/primitives.tsx'
import css from './Catalog.module.css'
import { type ChartKind, EChartsWidget } from './EChartsWidget.tsx'
import { FileOpenChip } from './FileOpenChip.tsx'
import { renderCatalogIcon } from './icons.tsx'
import {
  buildSparklineGeometry,
  normalizeSparklinePoints,
  splitStatValueUnit,
} from './stat-file-helpers.ts'
import { type TableColumnInput, TableWidget } from './TableWidget.tsx'
import {
  defineComponent,
  InsideButtonContext,
  isSafeAvMediaUrl,
  isSafeImageUrl,
  isWritableProp,
  ModalTriggerContext,
  SurfaceChartHandoffContext,
  SurfaceReadOnlyContext,
  useSurfaceActionRunner,
  weightStyle,
} from './widget-helpers.tsx'

export const DshIconImpl = defineComponent<{
  name?: unknown
  weight?: number
}>(IconApi, function DshIconComponent({ props }) {
  const insideButton = useContext(InsideButtonContext)
  const style = insideButton
    ? { ...weightStyle(props.weight), color: 'inherit' }
    : weightStyle(props.weight)
  return renderCatalogIcon(props.name, insideButton ? 15 : 18, style)
})

const IMAGE_HEIGHTS: Record<string, number> = Object.assign(Object.create(null), {
  icon: 24,
  avatar: 44,
  smallFeature: 96,
  mediumFeature: 168,
  largeFeature: 240,
  header: 180,
})

export const DshImageImpl = defineComponent<{
  url?: unknown
  description?: unknown
  fit?: 'contain' | 'cover' | 'fill' | 'none' | 'scaleDown'
  variant?: 'icon' | 'avatar' | 'smallFeature' | 'mediumFeature' | 'largeFeature' | 'header'
  weight?: number
}>(ImageApi, function DshImage({ props }) {
  const msg = useRuntimeMessages()
  const readOnly = useContext(SurfaceReadOnlyContext)
  const insideButton = useContext(InsideButtonContext)
  const isModalTrigger = useContext(ModalTriggerContext)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [broken, setBroken] = useState(false)
  const [prevUrl, setPrevUrl] = useState<unknown>(props.url)
  if (prevUrl !== props.url) {
    setPrevUrl(props.url)
    if (broken) setBroken(false)
    if (lightboxOpen) setLightboxOpen(false)
  }
  const safeUrl = isSafeImageUrl(props.url)
  if ((readOnly || !safeUrl) && lightboxOpen) {
    setLightboxOpen(false)
  }
  if (!safeUrl) return null
  const src = String(props.url)
  const alt =
    props.description !== undefined && props.description !== null ? String(props.description) : ''
  const fit = props.fit === 'scaleDown' ? 'scale-down' : (props.fit ?? 'cover')
  const height = IMAGE_HEIGHTS[props.variant ?? 'mediumFeature'] ?? 168
  const isAvatar = props.variant === 'avatar' || props.variant === 'icon'
  const canZoom =
    props.variant !== 'icon' && !broken && !readOnly && !insideButton && !isModalTrigger

  const wrapStyle = {
    ...(isAvatar ? { flexShrink: 0, width: height } : weightStyle(props.weight, 140)),
    height,
    borderRadius: props.variant === 'avatar' ? '999px' : undefined,
    ...(canZoom
      ? { cursor: 'zoom-in', padding: 0, border: 'none', textAlign: 'left' as const }
      : {}),
  }

  return (
    <>
      {canZoom ? (
        <button
          type="button"
          className={css.imageWrap}
          data-avatar={isAvatar ? 'true' : undefined}
          style={wrapStyle}
          aria-label={alt || msg.imageZoomHint}
          title={msg.imageZoomHint}
          onClick={() => setLightboxOpen(true)}
        >
          <img
            src={src}
            alt={alt}
            className={css.image}
            style={{ objectFit: fit }}
            loading="lazy"
            onError={() => setBroken(true)}
          />
        </button>
      ) : (
        <div
          className={css.imageWrap}
          data-avatar={isAvatar ? 'true' : undefined}
          style={wrapStyle}
        >
          {broken ? (
            <div className={css.emptyCell} role="img" aria-label={alt || 'Image unavailable'}>
              {alt || '—'}
            </div>
          ) : (
            <img
              src={src}
              alt={alt}
              className={css.image}
              style={{ objectFit: fit }}
              loading="lazy"
              onError={() => setBroken(true)}
            />
          )}
        </div>
      )}
      {canZoom ? (
        <DshImageLightbox
          open={lightboxOpen && !readOnly}
          src={src}
          alt={alt || msg.imageLightboxDialog}
          dialogLabel={msg.imageLightboxDialog}
          closeLabel={msg.imageLightboxClose}
          onClose={() => setLightboxOpen(false)}
        />
      ) : null}
    </>
  )
})

export const DshVideoImpl = defineComponent<{
  url?: unknown
  posterUrl?: unknown
  weight?: number
}>(VideoApi, function DshVideo({ props }) {
  if (!isSafeAvMediaUrl(props.url)) return null
  const poster = isSafeImageUrl(props.posterUrl) ? String(props.posterUrl) : undefined
  return (
    <div className={css.imageWrap} style={weightStyle(props.weight, 200)}>
      <video
        src={props.url}
        poster={poster}
        controls
        playsInline
        preload="metadata"
        style={{ display: 'block', width: '100%', maxHeight: 320 }}
      />
    </div>
  )
})

export const DshAudioPlayerImpl = defineComponent<{
  url?: unknown
  description?: unknown
  weight?: number
}>(AudioPlayerApi, function DshAudioPlayer({ props }) {
  if (!isSafeAvMediaUrl(props.url)) return null
  return (
    <div
      className={`${css.field} ${css.audioPlayerField}`}
      style={weightStyle(props.weight, 200)}
      data-a2ui-audio=""
    >
      {props.description !== undefined &&
      props.description !== null &&
      String(props.description) !== '' ? (
        <span className={css.label}>{String(props.description)}</span>
      ) : null}
      <audio src={props.url} controls preload="metadata" className={css.audioControl} />
    </div>
  )
})

export type StatTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const VALID_STAT_TONES = new Set<string>(['neutral', 'info', 'success', 'warning', 'danger'])

export function resolveStatPresentation(
  trend?: 'up' | 'down' | 'neutral',
  rawTone?: unknown,
): { readonly tagTone: TagTone; readonly sparkColor: string } {
  const explicitTone =
    typeof rawTone === 'string' && VALID_STAT_TONES.has(rawTone) ? (rawTone as StatTone) : undefined
  const tagTone: TagTone =
    explicitTone ?? (trend === 'up' ? 'success' : trend === 'down' ? 'danger' : 'neutral')
  const sparkColor =
    explicitTone === 'danger'
      ? 'var(--dsw-alias-state-error-primary, #ef4444)'
      : explicitTone === 'warning'
        ? 'var(--dsw-alias-state-warn-primary, #f59e0b)'
        : explicitTone === 'success'
          ? 'var(--dsw-alias-state-success-primary, #10b981)'
          : explicitTone === 'info' || explicitTone === 'neutral'
            ? 'var(--dsw-alias-brand-primary, #4d6bfe)'
            : trend === 'up'
              ? 'var(--dsw-alias-state-success-primary, #10b981)'
              : trend === 'down'
                ? 'var(--dsw-alias-state-error-primary, #ef4444)'
                : 'var(--dsw-alias-brand-primary, #4d6bfe)'
  return { tagTone, sparkColor }
}

export function DshStatView({
  props,
}: {
  props: {
    label?: unknown
    value?: unknown
    delta?: unknown
    trend?: 'up' | 'down' | 'neutral'
    tone?: StatTone
    caption?: unknown
    spark?: unknown
    weight?: number
  }
}) {
  const gradId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const { tagTone: tone, sparkColor } = resolveStatPresentation(props.trend, props.tone)
  const deltaText =
    props.delta !== undefined && props.delta !== null && String(props.delta) !== ''
      ? String(props.delta)
      : ''
  const { main, unit } = useMemo(() => splitStatValueUnit(props.value), [props.value])
  const sparkGeom = useMemo(
    () => buildSparklineGeometry(normalizeSparklinePoints(props.spark), 88, 26, 3),
    [props.spark],
  )

  return (
    <div
      className={css.statCard}
      style={weightStyle(props.weight, 130)}
      data-a2ui-stat=""
      data-a2ui-weight={props.weight !== undefined ? String(props.weight) : undefined}
    >
      <span className={css.statLabel}>{String(props.label ?? '')}</span>
      <div className={css.statValueRow}>
        <span className={css.statValue}>
          {main}
          {unit ? <span className={css.statUnit}>{unit}</span> : null}
        </span>
        {deltaText ? <DshTag tone={tone}>{deltaText}</DshTag> : null}
      </div>
      {sparkGeom ? (
        <div className={css.statSparkWrap} data-a2ui-stat-spark="" aria-hidden="true">
          <svg
            viewBox="0 0 88 26"
            width="100%"
            height="26"
            preserveAspectRatio="none"
            className={css.statSparkSvg}
          >
            <defs>
              <linearGradient id={`a2ui-spk-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={sparkColor} stopOpacity="0.24" />
                <stop offset="100%" stopColor={sparkColor} stopOpacity="0.01" />
              </linearGradient>
            </defs>
            <path d={sparkGeom.areaPath} fill={`url(#a2ui-spk-${gradId})`} />
            <path
              d={sparkGeom.linePath}
              fill="none"
              stroke={sparkColor}
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>
      ) : null}
      {props.caption ? <span className={css.statCaption}>{String(props.caption)}</span> : null}
    </div>
  )
}

export const DshStatImpl = defineComponent<{
  label?: unknown
  value?: unknown
  delta?: unknown
  trend?: 'up' | 'down' | 'neutral'
  tone?: StatTone
  caption?: unknown
  spark?: unknown
  weight?: number
}>(StatApi, DshStatView)

function formatProgressPct(rawPct: number): string {
  if (rawPct >= 100) return '100'
  if (rawPct <= 0) return '0'
  if (rawPct > 99 && rawPct < 100) {
    const s = String(Number(rawPct.toFixed(4)))
    return s === '100' ? '99.9999' : s
  }
  if (rawPct > 0 && rawPct < 1) return String(Number(rawPct.toFixed(2)))
  return String(Math.round(rawPct))
}

export const DshProgressImpl = defineComponent<{
  value?: unknown
  max?: number
  label?: unknown
  tone?: 'brand' | 'success' | 'warning' | 'danger'
  weight?: number
}>(ProgressApi, function DshProgress({ props }) {
  const msg = useRuntimeMessages()
  const max =
    typeof props.max === 'number' && Number.isFinite(props.max) && props.max > 0 ? props.max : 100
  const raw = Number(props.value ?? 0)
  const val = Number.isFinite(raw) ? Math.min(max, Math.max(0, raw)) : 0
  const rawPct = (val / max) * 100
  const displayPct = formatProgressPct(rawPct)
  const fillWidthPct = `${Math.max(0, Math.min(100, rawPct)).toFixed(3)}%`
  const label = props.label ? String(props.label) : ''

  return (
    <div className={css.field} style={weightStyle(props.weight, 140)} data-a2ui-progress="">
      <div
        role="progressbar"
        className={css.progress}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={val}
        aria-valuetext={`${displayPct}%`}
        aria-label={label || msg.progressAria}
      >
        <div className={css.progressHeader}>
          <span>{label}</span>
          <span className={css.progressValue}>{displayPct}%</span>
        </div>
        <div className={css.progressTrack}>
          <div
            className={css.progressFill}
            data-tone={props.tone ?? 'brand'}
            style={{ width: fillWidthPct }}
          />
        </div>
      </div>
    </div>
  )
})

export const DshBadgeImpl = defineComponent<{
  label?: unknown
  tone?: TagTone
  weight?: number
}>(BadgeApi, function DshBadge({ props }) {
  const text = String(props.label ?? '')
  const tone = props.tone ?? 'neutral'
  return (
    <span className={css.badgeWrap} style={weightStyle(props.weight)} data-a2ui-badge="">
      {text.length > 18 || text.includes('\n') ? (
        <span className={css.multilineTag} data-tone={tone}>
          {text}
        </span>
      ) : (
        <DshTag tone={tone}>{text}</DshTag>
      )}
    </span>
  )
})

export const DshCodeImpl = defineComponent<{
  code?: unknown
  language?: string
  lineNumbers?: boolean
  title?: unknown
  filePath?: unknown
  line?: unknown
  weight?: number
}>(CodeApi, function DshCode({ props }) {
  const titleText =
    props.title !== undefined && props.title !== null && String(props.title).trim() !== ''
      ? String(props.title).trim()
      : ''
  const hasFileLink = parseFileTarget(props.filePath, props.line) !== null

  if (titleText || hasFileLink) {
    return (
      <div className={css.codeWrap} style={weightStyle(props.weight, 220)} data-a2ui-code="">
        <div className={css.codeHeader}>
          {titleText ? <span className={css.codeHeaderTitle}>{titleText}</span> : null}
          <FileOpenChip filePath={props.filePath} line={props.line} />
        </div>
        <DshCodeBlock
          code={String(props.code ?? '')}
          lang={props.language}
          lineNumbers={props.lineNumbers}
        />
      </div>
    )
  }

  return (
    <div className={css.codeWrap} style={weightStyle(props.weight, 220)} data-a2ui-code="">
      <DshCodeBlock
        code={String(props.code ?? '')}
        lang={props.language}
        lineNumbers={props.lineNumbers}
      />
    </div>
  )
})

function normalizeBoundSelectionProp(raw: unknown): string | readonly string[] | undefined {
  if (Array.isArray(raw)) {
    return raw.every((item) => typeof item === 'string')
      ? (raw as readonly string[])
      : raw.map(String)
  }
  if (raw !== undefined && raw !== null) return String(raw)
  return undefined
}

export const DshChartImpl = defineComponent<{
  kind: ChartKind
  data: unknown
  title?: unknown
  xField?: string
  yField?: string | string[]
  y2Field?: string | string[]
  seriesField?: string
  sizeField?: string
  referenceLine?: unknown
  referenceLabel?: unknown
  stacked?: boolean
  horizontal?: boolean
  zoom?: boolean
  height?: number
  selected?: unknown
  setSelected?: (next: string | string[]) => void
  exportable?: boolean
  step?: boolean
  yScale?: 'linear' | 'log'
  stackMode?: 'value' | 'percent'
  markArea?: unknown
  referenceX?: unknown
  referenceXLabel?: unknown
  bins?: number
  action?: ((options?: ActionDispatchOptions) => Promise<void>) | undefined
  weight?: number
}>(ChartApi, function DshChart({ props, context }) {
  const readOnly = useContext(SurfaceReadOnlyContext)
  const handoff = useContext(SurfaceChartHandoffContext)
  const surfaceId = context?.dataContext?.surface?.id ?? ''
  const componentId = context?.componentModel?.id ?? ''
  const dataPath = context?.dataContext?.path ?? ''
  const pathSuffix = dataPath !== '' && dataPath !== '/' ? `\0${dataPath}` : ''
  const handoffKey =
    handoff !== null && surfaceId !== '' && componentId !== ''
      ? `${handoff.sessionId}\0${surfaceId}\0${componentId}${pathSuffix}`
      : undefined
  const handoffRole = handoff !== null && handoffKey !== undefined ? handoff.role : undefined
  const runAction = useSurfaceActionRunner(context, props.action)
  const canCrossFilter = !readOnly && isWritableProp(context, 'selected', props.setSelected)
  const parseOptionalNum = (raw: unknown): number | undefined =>
    typeof raw === 'number' && Number.isFinite(raw)
      ? raw
      : typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))
        ? Number(raw)
        : undefined
  const parsedRefLine = parseOptionalNum(props.referenceLine)
  const parsedRefX = parseOptionalNum(props.referenceX)
  const selectedProp = useMemo(() => normalizeBoundSelectionProp(props.selected), [props.selected])
  return (
    <EChartsWidget
      kind={props.kind}
      data={props.data}
      title={props.title ? String(props.title) : undefined}
      xField={props.xField}
      yField={props.yField}
      y2Field={props.y2Field}
      seriesField={props.seriesField}
      sizeField={props.sizeField}
      referenceLine={parsedRefLine}
      referenceLabel={
        props.referenceLabel !== undefined && props.referenceLabel !== null
          ? String(props.referenceLabel)
          : undefined
      }
      stacked={props.stacked}
      horizontal={props.horizontal}
      zoom={props.zoom}
      height={props.height}
      selected={selectedProp}
      onSelectChange={canCrossFilter ? props.setSelected : undefined}
      exportable={props.exportable}
      step={props.step}
      yScale={props.yScale}
      stackMode={props.stackMode}
      markArea={props.markArea}
      referenceX={parsedRefX}
      referenceXLabel={
        props.referenceXLabel !== undefined && props.referenceXLabel !== null
          ? String(props.referenceXLabel)
          : undefined
      }
      bins={props.bins}
      handoffKey={handoffKey}
      handoffRole={handoffRole}
      action={readOnly ? undefined : runAction}
      weight={props.weight}
    />
  )
})

export const DshTableImpl = defineComponent<{
  rows: unknown
  columns?: readonly TableColumnInput[]
  title?: unknown
  searchable?: boolean
  pageSize?: number
  exportable?: boolean
  selectable?: boolean
  batchLabel?: unknown
  showSummary?: boolean
  expandKey?: string
  filterField?: string
  filterValue?: unknown
  setFilterValue?: (next: string | string[]) => void
  stickyFirstColumn?: boolean
  action?: ((options?: ActionDispatchOptions) => Promise<void>) | undefined
  weight?: number
}>(TableApi, function DshTable({ props, context }) {
  const readOnly = useContext(SurfaceReadOnlyContext)
  const runAction = useSurfaceActionRunner(context, props.action)
  const canFilterWrite = !readOnly && isWritableProp(context, 'filterValue', props.setFilterValue)
  const filterValueProp = useMemo(
    () => normalizeBoundSelectionProp(props.filterValue),
    [props.filterValue],
  )
  return (
    <TableWidget
      rows={props.rows}
      columns={props.columns}
      title={props.title ? String(props.title) : undefined}
      searchable={props.searchable}
      pageSize={props.pageSize}
      exportable={props.exportable}
      selectable={readOnly ? false : props.selectable}
      batchLabel={props.batchLabel ? String(props.batchLabel) : undefined}
      showSummary={props.showSummary}
      expandKey={props.expandKey}
      filterField={props.filterField}
      filterValue={filterValueProp}
      onFilterValueChange={canFilterWrite ? props.setFilterValue : undefined}
      stickyFirstColumn={props.stickyFirstColumn}
      action={readOnly ? undefined : runAction}
      weight={props.weight}
    />
  )
})
