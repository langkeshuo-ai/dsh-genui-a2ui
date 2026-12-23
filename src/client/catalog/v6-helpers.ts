import { isSecretKey, safeStringifyJson } from '../../shared/constants.ts'
import { makeUniqueIdFactory } from './v3-helpers.ts'

export interface ClampedRangeState {
  readonly min: number
  readonly max: number
  readonly step: number
  readonly start: number
  readonly end: number
  readonly startPct: number
  readonly endPct: number
}

function parseOptionalFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw === 'string') {
    const t = raw.trim()
    if (t === '') return null
    const n = Number(t)
    return Number.isFinite(n) ? n : null
  }
  return null
}

export function clampRangeSliderBounds(params: {
  readonly min: unknown
  readonly max: unknown
  readonly start: unknown
  readonly end: unknown
  readonly step?: unknown
}): ClampedRangeState {
  const min = typeof params.min === 'number' && Number.isFinite(params.min) ? params.min : 0
  const rawMax = typeof params.max === 'number' && Number.isFinite(params.max) ? params.max : 100
  const candidateMax = rawMax > min ? rawMax : min + 1
  const max = candidateMax > min && Number.isFinite(candidateMax) ? candidateMax : min
  const halfSpan = max / 2 - min / 2
  const span = max - min
  const fallbackStep =
    !Number.isFinite(span) || span <= 0
      ? 1
      : span <= 1
        ? Math.max(1e-6, Number((span / 100).toPrecision(2)))
        : 1
  const step =
    typeof params.step === 'number' && Number.isFinite(params.step) && params.step > 0
      ? params.step
      : fallbackStep
  const rawStart = parseOptionalFiniteNumber(params.start)
  const rawEnd = parseOptionalFiniteNumber(params.end)
  const clampedStart = rawStart !== null ? Math.min(max, Math.max(min, rawStart)) : min
  const clampedEnd = rawEnd !== null ? Math.min(max, Math.max(min, rawEnd)) : max
  const start = Math.min(clampedStart, clampedEnd)
  const end = Math.max(clampedStart, clampedEnd)
  const toPct = (v: number): number => {
    if (halfSpan <= 0 || !Number.isFinite(halfSpan)) return v >= max ? 100 : 0
    const rawPct = Number.isFinite(span)
      ? ((v - min) / span) * 100
      : ((v / 2 - min / 2) / halfSpan) * 100
    return Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) : 0
  }
  return {
    min,
    max,
    step,
    start,
    end,
    startPct: toPct(start),
    endPct: toPct(end),
  }
}

export type SemanticWidgetTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const VALID_SEMANTIC_TONES = new Set<string>(['neutral', 'info', 'success', 'warning', 'danger'])

function normalizeSemanticTone(
  raw: unknown,
  fallback: SemanticWidgetTone = 'neutral',
): SemanticWidgetTone {
  if (typeof raw !== 'string') return fallback
  const lower = raw.trim().toLowerCase()
  return VALID_SEMANTIC_TONES.has(lower) ? (lower as SemanticWidgetTone) : fallback
}

export interface NormalizedChecklistItem {
  readonly id: string
  readonly label: string
  readonly description?: string | undefined
  readonly required: boolean
  readonly tag?: string | undefined
  readonly tone: SemanticWidgetTone
  readonly defaultChecked: boolean
}

export function normalizeChecklistItems(raw: unknown): readonly NormalizedChecklistItem[] {
  if (!Array.isArray(raw)) return []
  const out: NormalizedChecklistItem[] = []
  const nextId = makeUniqueIdFactory()
  raw.forEach((entry, idx) => {
    if (typeof entry === 'string') {
      const label = entry.trim()
      if (!label) return
      const id = nextId(`chk_${idx}`)
      out.push({
        id,
        label,
        required: false,
        tone: 'neutral',
        defaultChecked: false,
      })
      return
    }
    if (typeof entry !== 'object' || entry === null) return
    const rec = entry as Record<string, unknown>
    const label = String(rec.label ?? rec.title ?? rec.text ?? '').trim()
    if (!label) return
    const rawId = String(rec.id ?? rec.key ?? `chk_${idx}`).trim() || `chk_${idx}`
    const id = nextId(rawId)
    const desc =
      rec.description !== undefined &&
      rec.description !== null &&
      String(rec.description).trim() !== ''
        ? String(rec.description).trim()
        : undefined
    const tag =
      rec.tag !== undefined && rec.tag !== null && String(rec.tag).trim() !== ''
        ? String(rec.tag).trim()
        : undefined
    out.push({
      id,
      label,
      description: desc,
      required: Boolean(rec.required),
      tag,
      tone: normalizeSemanticTone(rec.tone, 'neutral'),
      defaultChecked: Boolean(rec.checked),
    })
  })
  return out
}

export interface ChecklistSummary {
  readonly total: number
  readonly done: number
  readonly requiredTotal: number
  readonly requiredMissing: number
  readonly pct: number
}

export function computeChecklistSummary(
  items: readonly NormalizedChecklistItem[],
  checkedIds: ReadonlySet<string>,
): ChecklistSummary {
  let done = 0
  let requiredTotal = 0
  let requiredMissing = 0
  for (const it of items) {
    const isChecked = checkedIds.has(it.id)
    if (isChecked) done += 1
    if (it.required) {
      requiredTotal += 1
      if (!isChecked) requiredMissing += 1
    }
  }
  const total = items.length
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  return { total, done, requiredTotal, requiredMissing, pct }
}

const CHECKLIST_TAG_EDGE_RE = /^[★☆✦✧✓✔•·*!\s]+|[★☆✦✧✓✔•·*!\s]+$/g

const REDUNDANT_CHECKLIST_REQUIRED_TAGS = new Set<string>([
  '必选',
  '必须',
  '必填',
  '必需',
  '必做',
  '必勾',
  'required',
  'mandatory',
  'must',
  'req',
])

export function isRedundantChecklistRequiredTag(tag: string | undefined): boolean {
  if (!tag) return false
  const cleaned = tag.trim().toLowerCase().replace(CHECKLIST_TAG_EDGE_RE, '')
  return cleaned !== '' && REDUNDANT_CHECKLIST_REQUIRED_TAGS.has(cleaned)
}

export interface NormalizedSortableItem {
  readonly id: string
  readonly title: string
  readonly subtitle?: string | undefined
  readonly badge?: string | undefined
  readonly tone: SemanticWidgetTone
  readonly raw: unknown
}

function nonEmptyTrimmed(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined
  const s = String(raw).trim()
  return s === '' ? undefined : s
}

export function normalizeSortableItems(raw: unknown): readonly NormalizedSortableItem[] {
  if (!Array.isArray(raw)) return []
  const out: NormalizedSortableItem[] = []
  const nextStableId = makeUniqueIdFactory('__')
  raw.forEach((entry, idx) => {
    if (typeof entry === 'string' || typeof entry === 'number') {
      const title = String(entry).trim()
      if (!title) return
      out.push({ id: nextStableId(`sort_${title}`), title, tone: 'neutral', raw: entry })
      return
    }
    if (typeof entry !== 'object' || entry === null) return
    const rec = entry as Record<string, unknown>
    const title = String(rec.title ?? rec.label ?? rec.name ?? `#${idx + 1}`).trim()
    const explicitId = nonEmptyTrimmed(rec.id) ?? nonEmptyTrimmed(rec.key) ?? `sort_${title}`
    out.push({
      id: nextStableId(explicitId),
      title,
      subtitle: nonEmptyTrimmed(rec.subtitle) ?? nonEmptyTrimmed(rec.description),
      badge: nonEmptyTrimmed(rec.badge),
      tone: normalizeSemanticTone(rec.tone, 'neutral'),
      raw: entry,
    })
  })
  return out
}

export function reorderListItems<T>(list: readonly T[], fromIdx: number, toIdx: number): T[] {
  if (
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= list.length ||
    toIdx >= list.length ||
    fromIdx === toIdx
  ) {
    return [...list]
  }
  const next = [...list]
  const [moved] = next.splice(fromIdx, 1)
  if (moved !== undefined) {
    next.splice(toIdx, 0, moved)
  }
  return next
}

export interface NormalizedKvEditorRow {
  readonly key: string
  readonly value: string
  readonly sensitive: boolean
  readonly explicitSensitive?: boolean | undefined
}

export function normalizeKvEditorRows(raw: unknown): readonly NormalizedKvEditorRow[] {
  if (Array.isArray(raw)) {
    const out: NormalizedKvEditorRow[] = []
    for (const entry of raw) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
      const rec = entry as Record<string, unknown>
      const key = String(rec.key ?? rec.name ?? rec.k ?? rec.label ?? '')
      const rawVal = rec.value ?? rec.val ?? rec.v ?? ''
      const value =
        typeof rawVal === 'object' && rawVal !== null
          ? safeStringifyJson(rawVal, 0)
          : String(rawVal)
      const explicitSensitive = rec.sensitive === true || rec.masked === true
      out.push({
        key,
        value,
        sensitive: explicitSensitive || isSecretKey(key),
        ...(explicitSensitive ? { explicitSensitive: true } : {}),
      })
    }
    return out
  }
  if (typeof raw === 'object' && raw !== null) {
    return Object.entries(raw as Record<string, unknown>).map(([k, v]) => ({
      key: k,
      value: typeof v === 'object' && v !== null ? safeStringifyJson(v, 0) : String(v ?? ''),
      sensitive: isSecretKey(k),
    }))
  }
  return []
}

export function isKvKeySensitive(key: string): boolean {
  return isSecretKey(key)
}

export function clampRatingScore(rawValue: unknown, rawMax: unknown, allowHalf: boolean): number {
  const max =
    typeof rawMax === 'number' && Number.isFinite(rawMax)
      ? Math.max(3, Math.min(10, Math.trunc(rawMax)))
      : 5
  const n = parseOptionalFiniteNumber(rawValue)
  if (n === null || n <= 0) return 0
  const clamped = Math.min(max, Math.max(0, n))
  return allowHalf ? Math.round(clamped * 2) / 2 : Math.round(clamped)
}

export function normalizeRatingLabels(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return []
  return raw.map((item) => (item === null || item === undefined ? '' : String(item).trim()))
}

export function clampImageComparePosition(raw: unknown): number {
  const n = parseOptionalFiniteNumber(raw)
  if (n === null) return 50
  return Math.max(0, Math.min(100, Math.round(n)))
}

export interface NormalizedTextAnnotation {
  readonly start: number
  readonly end: number
  readonly text: string
  readonly label: string
  readonly note?: string | undefined
  readonly tone: SemanticWidgetTone
  readonly sourceId?: string | undefined
}

export type AnnotatedTextSegment =
  | { readonly kind: 'plain'; readonly text: string }
  | { readonly kind: 'mark'; readonly annotation: NormalizedTextAnnotation }

export interface AnnotationLegendEntry {
  readonly label: string
  readonly tone: SemanticWidgetTone
  readonly count: number
}

export function buildAnnotatedTextSegments(
  sourceText: string,
  rawAnnotations: unknown,
): {
  readonly segments: readonly AnnotatedTextSegment[]
  readonly legend: readonly AnnotationLegendEntry[]
} {
  if (sourceText === '') {
    return { segments: [], legend: [] }
  }
  if (!Array.isArray(rawAnnotations) || rawAnnotations.length === 0) {
    return { segments: [{ kind: 'plain', text: sourceText }], legend: [] }
  }

  const candidates: NormalizedTextAnnotation[] = []
  const occupied: Array<readonly [number, number]> = []
  const overlapsOccupied = (s: number, e: number): boolean =>
    occupied.some(([os, oe]) => s < oe && e > os)
  const buildAnnotation = (
    rec: Record<string, unknown>,
    start: number,
    end: number,
  ): NormalizedTextAnnotation => {
    const label = String(rec.label ?? rec.tag ?? rec.category ?? '').trim()
    const note =
      rec.note !== undefined && rec.note !== null && String(rec.note).trim() !== ''
        ? String(rec.note).trim()
        : rec.reason !== undefined && rec.reason !== null && String(rec.reason).trim() !== ''
          ? String(rec.reason).trim()
          : undefined
    const sourceId =
      rec.sourceId !== undefined && rec.sourceId !== null && String(rec.sourceId).trim() !== ''
        ? String(rec.sourceId).trim()
        : undefined
    return {
      start,
      end,
      text: sourceText.slice(start, end),
      label,
      note,
      tone: normalizeSemanticTone(rec.tone, 'info'),
      sourceId,
    }
  }

  const pendingMatches: Array<Record<string, unknown>> = []
  for (const item of rawAnnotations) {
    if (typeof item !== 'object' || item === null) continue
    const rec = item as Record<string, unknown>
    const rawStart = parseOptionalFiniteNumber(rec.start)
    const rawEnd = parseOptionalFiniteNumber(rec.end)
    if (
      rawStart !== null &&
      rawEnd !== null &&
      rawStart >= 0 &&
      rawEnd > rawStart &&
      rawStart < sourceText.length
    ) {
      const start = Math.trunc(rawStart)
      const end = Math.min(sourceText.length, Math.trunc(rawEnd))
      if (end > start && !overlapsOccupied(start, end)) {
        occupied.push([start, end])
        candidates.push(buildAnnotation(rec, start, end))
      }
    } else {
      const needle =
        typeof rec.match === 'string' && rec.match !== ''
          ? rec.match
          : typeof rec.text === 'string' && rec.text !== ''
            ? rec.text
            : ''
      if (needle !== '') {
        pendingMatches.push({ ...rec, match: needle })
      }
    }
  }

  for (const rec of pendingMatches) {
    const needle = rec.match as string
    let pos = 0
    while (pos <= sourceText.length - needle.length) {
      const foundIdx = sourceText.indexOf(needle, pos)
      if (foundIdx < 0) break
      const end = foundIdx + needle.length
      if (!overlapsOccupied(foundIdx, end)) {
        occupied.push([foundIdx, end])
        candidates.push(buildAnnotation(rec, foundIdx, end))
        break
      }
      pos = foundIdx + 1
    }
  }

  candidates.sort((a, b) => a.start - b.start || b.end - a.end)

  const segments: AnnotatedTextSegment[] = []
  const legendMap = new Map<string, { label: string; tone: SemanticWidgetTone; count: number }>()
  let cursor = 0
  for (const ann of candidates) {
    if (ann.start < cursor) continue
    if (ann.start > cursor) {
      segments.push({ kind: 'plain', text: sourceText.slice(cursor, ann.start) })
    }
    segments.push({ kind: 'mark', annotation: ann })
    if (ann.label) {
      const key = `${ann.tone}\0${ann.label}`
      const prev = legendMap.get(key)
      if (prev) {
        prev.count += 1
      } else {
        legendMap.set(key, { label: ann.label, tone: ann.tone, count: 1 })
      }
    }
    cursor = ann.end
  }
  if (cursor < sourceText.length) {
    segments.push({ kind: 'plain', text: sourceText.slice(cursor) })
  }

  return { segments, legend: [...legendMap.values()] }
}
