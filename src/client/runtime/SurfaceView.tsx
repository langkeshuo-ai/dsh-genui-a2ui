import type { AgentToRendererMessage } from '@a2ui/agent'
import {
  A2uiSurface,
  MarkdownComponentContext,
  type MarkdownComponentProps,
  type ReactCatalogComponent,
} from '@a2ui/react'
import {
  type ActionPayload,
  MessageProcessor,
  type ProcessableMessage,
  RELAXED_VALIDATION,
  type SurfaceModel,
} from '@a2ui/web_core/v1_0'
import {
  memo,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { collectMessageSurfaceIds } from '../../shared/a2ui-message.ts'
import { isDangerousObjectKey } from '../../shared/constants.ts'
import {
  buildTemplatePathMap,
  collectKvSecretsForDataModelUpdate,
  collectSecretsFromNode,
  isBindingExpression,
  isScrubbableNumericSecret,
  recordSecretPrimitive,
  referencesObscuredPointer,
  resolveTemplateKvPointers,
  resolveTemplateObscuredPointers,
  scrubSecretString,
} from '../../shared/redaction.ts'
import { enrichActionWithSelection, formatActionMessage } from '../action-protocol.ts'
import { DSH_CLIENT_CATALOGS } from '../catalog/index.ts'
import {
  type SurfaceActionStatus,
  SurfaceActionStatusContext,
  SurfaceChartHandoffContext,
  type SurfaceChartHandoffContextValue,
  SurfaceReadOnlyContext,
  SurfaceResetKeyContext,
  SurfaceValidationContext,
  type SurfaceValidationContextValue,
} from '../catalog/widget-helpers.tsx'
import { useStreamingHeightStabilizer, useSurfaceStoreSync } from '../dom-hooks.ts'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import { FileOpenContext, type WorkspaceFileOpener } from '../file-opener.tsx'
import { useRuntimeMessages } from '../i18n.ts'
import { notifySubscribers } from '../notify.ts'
import {
  computeMessagesFingerprint,
  draftKeyOf,
  loadSurfaceDraft,
  normalizePointerPath,
  removeSurfaceDraft,
  removeSurfaceDraftsBySurface,
  sanitizeDataModel,
  saveSurfaceDraft,
} from '../persistence.ts'
import css from '../SurfaceView.module.css'
import { useDarkTheme } from '../theme.ts'
import { DshMarkdown, DshTextShimmer } from '../ui/primitives.tsx'

const ACTION_COOLDOWN_MS = 450
const EMPTY_SURFACES: readonly SurfaceModel<ReactCatalogComponent>[] = Object.freeze([])
const EMPTY_STORE_SNAPSHOT = Object.freeze({ surfaces: EMPTY_SURFACES, generation: 0 })
const LEADING_HEADING_VARIANTS = new Set<string>(['h1', 'h2', 'h3', 'h4', 'h5'])
const LEADING_MD_HEADING_RE = /^#{1,6}\s+\S/

function extractChildRefId(ref: unknown): string | undefined {
  if (typeof ref === 'string' && ref !== '') return ref
  if (typeof ref === 'object' && ref !== null) {
    const rec = ref as Record<string, unknown>
    if (typeof rec.id === 'string' && rec.id !== '') return rec.id
    if (typeof rec.componentId === 'string' && rec.componentId !== '') return rec.componentId
  }
  return undefined
}

function isEyebrowComponent(comp: {
  readonly type?: string
  readonly properties?: Record<string, unknown>
}): boolean {
  if (comp.type === 'Badge') return true
  if (comp.type === 'Text') return comp.properties?.variant === 'caption'
  return false
}

export function surfaceHasLeadingTitle(surface: SurfaceModel<ReactCatalogComponent>): boolean {
  const model = surface?.componentsModel
  if (!model || typeof model.get !== 'function') return false
  const visited = new Set<string>()
  const inspect = (id: string | undefined, depth: number): boolean => {
    if (!id || depth > 6 || visited.has(id)) return false
    visited.add(id)
    const comp = model.get(id)
    if (!comp) return false
    const props = (comp.properties ?? {}) as Record<string, unknown>
    if (comp.type === 'EntityHeader') return true
    if (comp.type === 'Text') {
      const variant = typeof props.variant === 'string' ? props.variant : ''
      if (LEADING_HEADING_VARIANTS.has(variant)) return true
      const text = typeof props.text === 'string' ? props.text.trim() : ''
      return LEADING_MD_HEADING_RE.test(text)
    }
    if (comp.type === 'Card') {
      return inspect(extractChildRefId(props.child), depth + 1)
    }
    if (comp.type === 'Row') {
      const children = props.children
      if (!Array.isArray(children) || children.length === 0) return false
      return inspect(extractChildRefId(children[0]), depth + 1)
    }
    if (comp.type === 'Column') {
      const children = props.children
      if (!Array.isArray(children) || children.length === 0) return false
      const firstId = extractChildRefId(children[0])
      if (inspect(firstId, depth + 1)) return true
      if (firstId && children.length >= 2) {
        const firstComp = model.get(firstId)
        if (firstComp && isEyebrowComponent(firstComp)) {
          return inspect(extractChildRefId(children[1]), depth + 1)
        }
      }
      return false
    }
    return false
  }
  return inspect('root', 0)
}

const SKELETON_KPI_ROW = (
  <div className={css.skeletonKpiRow}>
    <span className={css.skeletonBlock} />
    <span className={css.skeletonBlock} />
    <span className={css.skeletonBlock} />
  </div>
)
const SKELETON_CHART = <div className={css.skeletonChart} />

const HostMarkdown = memo(function HostMarkdown({ markdown }: MarkdownComponentProps) {
  return <DshMarkdown text={markdown} variant="compact" />
})

export function collectObscuredPointers(
  surface: SurfaceModel<ReactCatalogComponent>,
  includeDynamicArrayPointers = false,
): Set<string> | null {
  const pointers = new Set<string>()
  const kvPointers = new Set<string>()
  try {
    const entries = surface?.componentsModel?.entries
    if (
      entries === undefined ||
      entries === null ||
      typeof entries[Symbol.iterator] !== 'function'
    ) {
      console.error(
        '[dsh-genui-a2ui] Failed to inspect obscured fields: surface.componentsModel.entries is unavailable',
      )
      return null
    }
    const componentRecords: Record<string, unknown>[] = []
    for (const [id, comp] of entries) {
      componentRecords.push({
        ...(typeof comp.properties === 'object' && comp.properties !== null ? comp.properties : {}),
        id,
        component: comp.type,
      })
    }
    resolveTemplateObscuredPointers(componentRecords, pointers)
    resolveTemplateKvPointers(componentRecords, kvPointers)
    if (kvPointers.size > 0) {
      const rootData = surface.dataModel.get('/')
      if (rootData !== undefined) {
        collectKvSecretsForDataModelUpdate(
          '/',
          rootData,
          kvPointers,
          pointers,
          undefined,
          undefined,
          includeDynamicArrayPointers,
        )
      }
    }
  } catch (err) {
    console.error('[dsh-genui-a2ui] Failed to inspect obscured fields:', err)
    return null
  }
  return pointers
}

function scrubSanitizedTree(
  node: unknown,
  blockedExact: ReadonlySet<string>,
  blockedSubstrings: ReadonlySet<string>,
  depth = 0,
): unknown {
  if (depth > 8 || node === null || node === undefined) return node
  if (typeof node === 'string') {
    return scrubSecretString(node, blockedExact, blockedSubstrings)
  }
  if (typeof node === 'number' && isScrubbableNumericSecret(node, blockedExact)) {
    return undefined
  }
  if (Array.isArray(node)) {
    const out: unknown[] = []
    for (const item of node) {
      const next = scrubSanitizedTree(item, blockedExact, blockedSubstrings, depth + 1)
      if (next !== undefined) out.push(next)
    }
    return out
  }
  if (typeof node === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const next = scrubSanitizedTree(v, blockedExact, blockedSubstrings, depth + 1)
      if (next !== undefined) out[k] = next
    }
    return out
  }
  return node
}

export function readSanitizedDataModels(
  processor: MessageProcessor<ReactCatalogComponent>,
  visibleSurfaceIds?: ReadonlySet<string>,
  seedBlockedExact?: ReadonlySet<string>,
  seedBlockedSubstrings?: ReadonlySet<string>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const surface of processor.getSurfaces().values()) {
    if (visibleSurfaceIds !== undefined && !visibleSurfaceIds.has(surface.id)) continue
    if (isDangerousObjectKey(surface.id)) continue
    const obscured = collectObscuredPointers(surface, true)
    if (obscured === null) continue
    const raw = surface.dataModel.get('/')
    let cleaned = sanitizeDataModel(raw, obscured)
    const { blockedExact, blockedSubstrings, failed } = collectBlockedSecretValues(
      surface,
      obscured,
      seedBlockedExact,
      seedBlockedSubstrings,
    )
    if (failed) continue
    if (blockedExact.size > 0 || blockedSubstrings.size > 0) {
      const scrubbed = scrubSanitizedTree(cleaned, blockedExact, blockedSubstrings)
      cleaned =
        typeof scrubbed === 'object' && scrubbed !== null && !Array.isArray(scrubbed)
          ? (scrubbed as Record<string, unknown>)
          : {}
    }
    if (Object.keys(cleaned).length > 0) {
      Object.defineProperty(result, surface.id, {
        value: cleaned,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }
  return result
}

function collectBlockedSecretValues(
  surface: SurfaceModel<ReactCatalogComponent>,
  obscuredPointers: ReadonlySet<string>,
  seedExact?: ReadonlySet<string>,
  seedSubstrings?: ReadonlySet<string>,
): {
  readonly blockedExact: Set<string>
  readonly blockedSubstrings: Set<string>
  readonly failed: boolean
} {
  const blockedExact = new Set<string>(seedExact)
  const blockedSubstrings = new Set<string>(seedSubstrings)
  for (const pointer of obscuredPointers) {
    if (!pointer.trim().startsWith('/')) continue
    try {
      const secretVal = surface.dataModel.get(normalizePointerPath(pointer))
      recordSecretPrimitive(secretVal, blockedExact, blockedSubstrings, true)
    } catch {
      return { blockedExact, blockedSubstrings, failed: true }
    }
  }
  try {
    collectSecretsFromNode(
      surface.dataModel.get('/'),
      obscuredPointers,
      blockedExact,
      blockedSubstrings,
      false,
    )
  } catch {
    return { blockedExact, blockedSubstrings, failed: true }
  }
  return { blockedExact, blockedSubstrings, failed: false }
}

function stripObscuredFromContext(
  value: unknown,
  rawBinding: unknown,
  obscuredPointers: ReadonlySet<string>,
  blockedExact: ReadonlySet<string>,
  blockedSubstrings: ReadonlySet<string>,
  depth = 0,
  templatePrefixes?: ReadonlySet<string>,
): unknown {
  if (depth > 8) return undefined
  if (
    isBindingExpression(rawBinding) &&
    referencesObscuredPointer(rawBinding, obscuredPointers, 0, templatePrefixes)
  ) {
    return undefined
  }
  if (typeof value === 'string') {
    return scrubSecretString(value, blockedExact, blockedSubstrings)
  }
  if (typeof value === 'number' && isScrubbableNumericSecret(value, blockedExact)) {
    return undefined
  }
  if (Array.isArray(value)) {
    const rawArr = Array.isArray(rawBinding) ? rawBinding : undefined
    return value
      .map((item, idx) =>
        stripObscuredFromContext(
          item,
          rawArr?.[idx],
          obscuredPointers,
          blockedExact,
          blockedSubstrings,
          depth + 1,
          templatePrefixes,
        ),
      )
      .filter((item) => item !== undefined)
  }
  if (typeof value === 'object' && value !== null) {
    const rawObj =
      typeof rawBinding === 'object' && rawBinding !== null && !Array.isArray(rawBinding)
        ? (rawBinding as Record<string, unknown>)
        : undefined
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const cleaned = stripObscuredFromContext(
        v,
        rawObj !== undefined && Object.hasOwn(rawObj, k) ? rawObj[k] : undefined,
        obscuredPointers,
        blockedExact,
        blockedSubstrings,
        depth + 1,
        templatePrefixes,
      )
      if (cleaned !== undefined) out[k] = cleaned
    }
    return out
  }
  return value
}

function deepMergePlainObjects(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> {
  if (depth > 8) return { ...base }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(base)) {
    if (isDangerousObjectKey(k)) continue
    Object.defineProperty(out, k, {
      value: v,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  for (const [k, v] of Object.entries(patch)) {
    if (isDangerousObjectKey(k)) continue
    const existing = Object.hasOwn(out, k) ? out[k] : undefined
    const nextVal =
      typeof existing === 'object' &&
      existing !== null &&
      !Array.isArray(existing) &&
      typeof v === 'object' &&
      v !== null &&
      !Array.isArray(v)
        ? deepMergePlainObjects(
            existing as Record<string, unknown>,
            v as Record<string, unknown>,
            depth + 1,
          )
        : v
    Object.defineProperty(out, k, {
      value: nextVal,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return out
}

interface SurfaceRedactionState {
  readonly obscured: ReadonlySet<string>
  readonly blockedExact: ReadonlySet<string>
  readonly blockedSubstrings: ReadonlySet<string>
}

function resolveSurfaceRedactionState(
  surface: SurfaceModel<ReactCatalogComponent>,
  seedExact?: ReadonlySet<string>,
  seedSubstrings?: ReadonlySet<string>,
): SurfaceRedactionState | null {
  const obscured = collectObscuredPointers(surface, true)
  if (obscured === null) return null
  const { blockedExact, blockedSubstrings, failed } = collectBlockedSecretValues(
    surface,
    obscured,
    seedExact,
    seedSubstrings,
  )
  if (failed) return null
  return { obscured, blockedExact, blockedSubstrings }
}

function sanitizeActionContextWithState(
  surface: SurfaceModel<ReactCatalogComponent>,
  action: ActionPayload,
  state: SurfaceRedactionState,
): Record<string, unknown> {
  const rawContext = action.context ?? {}
  let rawActionCtx: Record<string, unknown> | undefined
  let templatePrefixes: ReadonlySet<string> | undefined
  try {
    const entries = surface.componentsModel.entries
    const componentRecords: Record<string, unknown>[] = []
    for (const [id, comp] of entries) {
      const props = comp.properties as Record<string, unknown> | undefined
      componentRecords.push({
        ...(typeof props === 'object' && props !== null ? props : {}),
        id,
        component: comp.type,
      })
      if (id === action.sourceComponentId && action.sourceComponentId !== '') {
        if (props) {
          let exactMatch: Record<string, unknown> | undefined
          let merged: Record<string, unknown> | undefined
          for (const key of ['action', 'approveAction', 'rejectAction']) {
            const actionProp = props[key] as
              | {
                  event?: { name?: unknown; context?: Record<string, unknown> }
                  name?: unknown
                  context?: Record<string, unknown>
                }
              | undefined
            if (!actionProp || typeof actionProp !== 'object') continue
            const candidate = actionProp.event?.context ?? actionProp.context
            if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue
            const eventName = actionProp.event?.name ?? actionProp.name
            if (typeof eventName === 'string' && eventName === action.name) {
              exactMatch = candidate
              break
            }
            merged = merged === undefined ? { ...candidate } : { ...merged, ...candidate }
          }
          rawActionCtx = exactMatch ?? merged
        }
      }
    }
    if (action.sourceComponentId !== '') {
      templatePrefixes = buildTemplatePathMap(componentRecords).get(action.sourceComponentId)
    }
  } catch (err) {
    console.error('[dsh-genui-a2ui] Failed to inspect obscured fields:', err)
    return {}
  }
  const { obscured, blockedExact, blockedSubstrings } = state
  if (obscured.size === 0 && blockedExact.size === 0 && blockedSubstrings.size === 0) {
    return sanitizeDataModel(rawContext)
  }
  const stripped = stripObscuredFromContext(
    rawContext,
    rawActionCtx,
    obscured,
    blockedExact,
    blockedSubstrings,
    0,
    templatePrefixes,
  )
  return sanitizeDataModel(
    typeof stripped === 'object' && stripped !== null && !Array.isArray(stripped) ? stripped : {},
  )
}

export function sanitizeActionContextForSurface(
  surface: SurfaceModel<ReactCatalogComponent> | undefined,
  action: ActionPayload,
): Record<string, unknown> {
  if (surface === undefined) return sanitizeDataModel(action.context ?? {})
  const state = resolveSurfaceRedactionState(surface)
  if (state === null) return {}
  return sanitizeActionContextWithState(surface, action, state)
}

export function sanitizeActionPayloadForSurface(
  surface: SurfaceModel<ReactCatalogComponent> | undefined,
  action: ActionPayload,
  seedExact?: ReadonlySet<string>,
  seedSubstrings?: ReadonlySet<string>,
): ActionPayload {
  if (surface === undefined) {
    const enriched = enrichActionWithSelection({ ...action, context: {} })
    return {
      ...enriched,
      context: {},
      ...(enriched.userMessage !== undefined ? { userMessage: undefined } : {}),
    }
  }
  const state = resolveSurfaceRedactionState(surface, seedExact, seedSubstrings)
  if (state === null) {
    const enriched = enrichActionWithSelection({ ...action, context: {} })
    return {
      ...enriched,
      context: {},
      ...(enriched.userMessage !== undefined ? { userMessage: undefined } : {}),
    }
  }
  const safeContext = sanitizeActionContextWithState(surface, action, state)
  const enriched = enrichActionWithSelection({ ...action, context: safeContext })
  const { obscured, blockedExact, blockedSubstrings } = state
  if (obscured.size === 0 && blockedExact.size === 0 && blockedSubstrings.size === 0) {
    return enriched
  }
  const safeUserMessage =
    typeof enriched.userMessage === 'string'
      ? scrubSecretString(enriched.userMessage, blockedExact, blockedSubstrings)
      : undefined
  const safeEnrichedContext = stripObscuredFromContext(
    enriched.context ?? {},
    undefined,
    obscured,
    blockedExact,
    blockedSubstrings,
  )
  return {
    ...enriched,
    ...(safeUserMessage !== undefined
      ? { userMessage: safeUserMessage }
      : { userMessage: undefined }),
    context: sanitizeDataModel(
      typeof safeEnrichedContext === 'object' &&
        safeEnrichedContext !== null &&
        !Array.isArray(safeEnrichedContext)
        ? safeEnrichedContext
        : {},
    ),
  }
}

export { formatActionMessage }

export type SurfaceActionCallback = (
  formattedMessage: string,
  raw: ActionPayload,
  dataModels: Record<string, unknown>,
) => unknown

export interface SurfaceGroupViewProps {
  readonly messages: readonly AgentToRendererMessage[]
  readonly visibleSurfaceIds?: ReadonlySet<string> | undefined
  readonly readOnlySurfaceIds?: ReadonlySet<string> | undefined
  readonly title?: string | null | undefined
  readonly surfaceTitles?: ReadonlyMap<string, string> | undefined
  readonly streaming?: boolean | undefined
  readonly sessionId?: string | undefined
  readonly readOnly?: boolean | undefined
  readonly readOnlyLabel?: string | undefined
  readonly headerRight?: ReactNode | undefined
  readonly variant?: 'card' | 'bare' | undefined
  readonly handoffRole?: 'preview' | 'settled' | undefined
  readonly onAction?: SurfaceActionCallback | undefined
  readonly openWorkspaceFile?: WorkspaceFileOpener | undefined
}

function serializeCanonicalJson(value: unknown, seen = new WeakSet<object>()): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  const t = typeof value
  if (t === 'boolean' || t === 'number' || t === 'string') return JSON.stringify(value)
  if (t !== 'object') return String(value)
  const obj = value as object
  if (seen.has(obj)) return '"[Circular]"'
  seen.add(obj)
  try {
    if (Array.isArray(value)) {
      return `[${value.map((item) => (item === undefined ? 'null' : serializeCanonicalJson(item, seen))).join(',')}]`
    }
    const rec = value as Record<string, unknown>
    const keys = Object.keys(rec).sort()
    const parts: string[] = []
    for (const k of keys) {
      const v = rec[k]
      if (v === undefined) continue
      parts.push(`${JSON.stringify(k)}:${serializeCanonicalJson(v, seen)}`)
    }
    return `{${parts.join(',')}}`
  } finally {
    seen.delete(obj)
  }
}

function serializeProcessorSurfaces(
  processor: MessageProcessor<ReactCatalogComponent>,
): Map<string, string> {
  const out = new Map<string, string>()
  const surfaces = [...processor.getSurfaces().entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )
  for (const [id, surface] of surfaces) {
    const catalogId = surface.defaultCatalog?.id ?? ''
    const components = [...surface.componentsModel.entries]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([compId, comp]) => [compId, comp.type, comp.properties, comp.metadata ?? null])
    const dataRoot = surface.dataModel.get('/')
    const surfExtras = surface as unknown as {
      readonly theme?: unknown
      readonly sendDataModel?: unknown
      readonly metadata?: unknown
    }
    out.set(
      id,
      serializeCanonicalJson({
        catalogId,
        rootId: surface.rootId,
        theme: surfExtras.theme ?? null,
        sendDataModel: surfExtras.sendDataModel ?? false,
        metadata: surfExtras.metadata ?? null,
        components,
        data: dataRoot ?? null,
      }),
    )
  }
  return out
}

function areSurfaceMapsSemanticallyEquivalent(
  current: MessageProcessor<ReactCatalogComponent>,
  incomingMessages: readonly AgentToRendererMessage[],
): boolean {
  const curSurfaces = current.getSurfaces()
  const incomingIds = new Set<string>()
  collectMessageSurfaceIds(incomingMessages, incomingIds)
  if (incomingIds.size === 0) return false
  let hasOverlap = false
  for (const id of curSurfaces.keys()) {
    if (incomingIds.has(id)) {
      hasOverlap = true
      break
    }
  }
  if (!hasOverlap) return false
  const scratch = new MessageProcessor<ReactCatalogComponent>([...DSH_CLIENT_CATALOGS], undefined, {
    version: 'v1.0',
    validationConfig: RELAXED_VALIDATION,
    reportErrorsOnly: true,
  })
  try {
    scratch.processMessagesWithErrors(incomingMessages as unknown as ProcessableMessage[])
    const nextMap = serializeProcessorSurfaces(scratch)
    const curMap = serializeProcessorSurfaces(current)
    if (nextMap.size === 0 || nextMap.size !== curMap.size) return false
    for (const [id, nextSig] of nextMap) {
      if (curMap.get(id) !== nextSig) return false
    }
    return true
  } catch {
    return false
  } finally {
    scratch.dispose()
  }
}

export class SurfaceSessionStore {
  readonly processor: MessageProcessor<ReactCatalogComponent>
  private onAction: SurfaceActionCallback | undefined = undefined
  private readOnly = false
  private readOnlySurfaceIds: ReadonlySet<string> | undefined = undefined
  private streaming = false
  private sessionId: string | undefined = undefined
  private fingerprint = ''
  private visibleSurfaceIds: ReadonlySet<string> | undefined = undefined

  private surfacesSnapshot: readonly SurfaceModel<ReactCatalogComponent>[] = []
  private storeSnapshot: {
    readonly surfaces: readonly SurfaceModel<ReactCatalogComponent>[]
    readonly generation: number
  } = { surfaces: EMPTY_SURFACES, generation: 0 }
  private appliedCount = 0
  private appliedPrefix: readonly AgentToRendererMessage[] = []
  private mutatingModel = false
  private lastActionAt = 0
  private actionInFlight = false
  private actionSeq = 0
  private lastActionOk = true
  private _generation = 0
  private mountedListeners = 0
  private readonly externalListeners = new Set<() => void>()
  private readonly restoredDraftKeys = new Set<string>()
  private readonly draftSubs = new Map<
    SurfaceModel<ReactCatalogComponent>,
    { unsubscribe(): void }
  >()
  private readonly pendingDraftWrites = new Map<
    string,
    { surfaceId: string; timer: ReturnType<typeof setTimeout>; flush: () => void }
  >()
  private readonly lastDraftWriteAt = new Map<string, number>()
  private readonly seedSecretExact = new Set<string>()
  private readonly seedSecretSubstrings = new Set<string>()
  private readonly prevLiveSecretsBySurface = new Map<
    string,
    { readonly exact: Set<string>; readonly substrings: Set<string> }
  >()

  private addBoundedSecret(target: Set<string>, value: string): void {
    if (target.size >= 256) return
    target.add(value)
  }

  private isStrictPrefixOfAny(candidate: string, currentSet: ReadonlySet<string>): boolean {
    for (const next of currentSet) {
      if (next.length > candidate.length && next.startsWith(candidate)) return true
    }
    return false
  }

  private trackLiveSurfaceSecrets(
    surface: SurfaceModel<ReactCatalogComponent>,
    seedInitial: boolean,
  ): void {
    const obscured = collectObscuredPointers(surface, true)
    if (obscured === null) return
    const { blockedExact, blockedSubstrings } = collectBlockedSecretValues(surface, obscured)
    if (seedInitial) {
      for (const s of blockedExact) this.addBoundedSecret(this.seedSecretExact, s)
      for (const s of blockedSubstrings) this.addBoundedSecret(this.seedSecretSubstrings, s)
    } else {
      const prev = this.prevLiveSecretsBySurface.get(surface.id)
      if (prev !== undefined) {
        for (const s of prev.exact) {
          if (!blockedExact.has(s) && !this.isStrictPrefixOfAny(s, blockedExact)) {
            this.addBoundedSecret(this.seedSecretExact, s)
          }
        }
        for (const s of prev.substrings) {
          if (!blockedSubstrings.has(s) && !this.isStrictPrefixOfAny(s, blockedSubstrings)) {
            this.addBoundedSecret(this.seedSecretSubstrings, s)
          }
        }
      }
    }
    this.prevLiveSecretsBySurface.set(surface.id, {
      exact: blockedExact,
      substrings: blockedSubstrings,
    })
  }

  private recordLiveSurfaceSecrets(): void {
    const activeIds = new Set<string>()
    for (const surface of this.processor.getSurfaces().values()) {
      activeIds.add(surface.id)
      this.trackLiveSurfaceSecrets(surface, true)
    }
    for (const id of [...this.prevLiveSecretsBySurface.keys()]) {
      if (!activeIds.has(id)) this.prevLiveSecretsBySurface.delete(id)
    }
  }

  constructor() {
    this.processor = new MessageProcessor<ReactCatalogComponent>(
      [...DSH_CLIENT_CATALOGS],
      async (action: ActionPayload) => {
        if (this.readOnly || this.readOnlySurfaceIds?.has(action.surfaceId)) {
          this.actionSeq += 1
          this.lastActionOk = false
          return
        }
        const handler = this.onAction
        if (handler === undefined) {
          this.actionSeq += 1
          this.lastActionOk = false
          return
        }
        const now = Date.now()
        if (this.actionInFlight || now - this.lastActionAt < ACTION_COOLDOWN_MS) {
          this.actionSeq += 1
          this.lastActionOk = false
          return
        }
        this.lastActionAt = now
        this.actionInFlight = true

        const dataModels = readSanitizedDataModels(
          this.processor,
          this.visibleSurfaceIds,
          this.seedSecretExact,
          this.seedSecretSubstrings,
        )
        const targetSurface = this.processor.getSurfaces().get(action.surfaceId)
        const cleanAction = sanitizeActionPayloadForSurface(
          targetSurface,
          action,
          this.seedSecretExact,
          this.seedSecretSubstrings,
        )
        try {
          const result = await handler(
            formatActionMessage(cleanAction, dataModels),
            cleanAction,
            dataModels,
          )
          if (result === false) {
            this.lastActionAt = 0
            this.actionSeq += 1
            this.lastActionOk = false
            return
          }
          this.actionSeq += 1
          this.lastActionOk = true
        } catch {
          this.lastActionAt = 0
          this.actionSeq += 1
          this.lastActionOk = false
        } finally {
          this.actionInFlight = false
        }
      },
      {
        version: 'v1.0',
        validationConfig: RELAXED_VALIDATION,
        reportErrorsOnly: true,
      },
    )
  }

  readonly getActionStatus = (): SurfaceActionStatus => ({
    seq: this.actionSeq,
    ok: this.lastActionOk,
  })

  get generation(): number {
    return this._generation
  }

  readonly getSnapshot = (): {
    readonly surfaces: readonly SurfaceModel<ReactCatalogComponent>[]
    readonly generation: number
  } => {
    return this.storeSnapshot
  }

  readonly getServerSnapshot = (): {
    readonly surfaces: readonly SurfaceModel<ReactCatalogComponent>[]
    readonly generation: number
  } => {
    return EMPTY_STORE_SNAPSHOT
  }

  readonly getSurfaces = (): readonly SurfaceModel<ReactCatalogComponent>[] => {
    return this.surfacesSnapshot
  }

  readonly getServerSurfaces = (): readonly SurfaceModel<ReactCatalogComponent>[] => {
    return EMPTY_SURFACES
  }

  private refreshSurfacesSnapshot(): boolean {
    const next = [...this.processor.getSurfaces().values()]
    const listSame =
      next.length === this.surfacesSnapshot.length &&
      next.every((s, idx) => s === this.surfacesSnapshot[idx])
    if (listSame && this.storeSnapshot.generation === this._generation) {
      return false
    }
    if (!listSame) {
      this.surfacesSnapshot = next
    }
    this.storeSnapshot = { surfaces: this.surfacesSnapshot, generation: this._generation }
    return true
  }

  private scheduleDraftSave(
    sid: string,
    surface: SurfaceModel<ReactCatalogComponent>,
    fp: string,
    rootVal: Record<string, unknown>,
  ): void {
    const key = draftKeyOf(sid, surface.id, fp)
    const commit = () => {
      this.pendingDraftWrites.delete(key)
      if (
        this.readOnly ||
        this.streaming ||
        this.readOnlySurfaceIds?.has(surface.id) ||
        this.sessionId !== sid ||
        this.fingerprint !== fp ||
        this.processor.getSurfaces().get(surface.id) !== surface
      ) {
        return
      }
      this.lastDraftWriteAt.set(key, Date.now())
      const obscured = collectObscuredPointers(surface, true)
      if (obscured === null) return
      saveSurfaceDraft(sid, surface.id, fp, rootVal, obscured)
    }
    const prev = this.pendingDraftWrites.get(key)
    if (prev !== undefined) clearTimeout(prev.timer)
    const now = Date.now()
    const lastAt = this.lastDraftWriteAt.get(key) ?? 0
    if (now - lastAt >= 280) {
      commit()
      return
    }
    const delay = Math.max(16, 280 - (now - lastAt))
    const timer = setTimeout(commit, delay)
    ;(timer as unknown as { unref?: () => void }).unref?.()
    this.pendingDraftWrites.set(key, { surfaceId: surface.id, timer, flush: commit })
  }

  private flushPendingDraftWrites(): void {
    const entries = [...this.pendingDraftWrites.values()]
    this.pendingDraftWrites.clear()
    for (const entry of entries) {
      clearTimeout(entry.timer)
      entry.flush()
    }
  }

  private cancelPendingDraftWrites(targetSurfaceId?: string): void {
    if (targetSurfaceId === undefined) {
      for (const entry of this.pendingDraftWrites.values()) {
        clearTimeout(entry.timer)
      }
      this.pendingDraftWrites.clear()
      return
    }
    for (const [key, entry] of this.pendingDraftWrites) {
      if (entry.surfaceId === targetSurfaceId) {
        clearTimeout(entry.timer)
        this.pendingDraftWrites.delete(key)
      }
    }
  }

  private syncDraftSubscriptions(): void {
    if (this.mountedListeners === 0) return
    const activeSet = new Set(this.processor.getSurfaces().values())
    for (const [surf, sub] of this.draftSubs) {
      if (!activeSet.has(surf)) {
        this.cancelPendingDraftWrites(surf.id)
        sub.unsubscribe()
        this.draftSubs.delete(surf)
      }
    }
    for (const surface of activeSet) {
      if (this.draftSubs.has(surface)) continue
      const sub = surface.dataModel.subscribe('/', (rootVal) => {
        if (
          this.mutatingModel ||
          this.streaming ||
          this.readOnly ||
          this.readOnlySurfaceIds?.has(surface.id)
        ) {
          return
        }
        this.trackLiveSurfaceSecrets(surface, false)
        const sid = this.sessionId
        const fp = this.fingerprint
        if (!sid || !fp || typeof rootVal !== 'object' || rootVal === null) return
        this.scheduleDraftSave(sid, surface, fp, rootVal as Record<string, unknown>)
      })
      this.draftSubs.set(surface, sub)
    }
  }

  private clearDraftSubscriptions(): void {
    if (this.readOnly || this.streaming || this.processor.getSurfaces().size === 0) {
      this.cancelPendingDraftWrites()
    } else {
      this.flushPendingDraftWrites()
    }
    for (const sub of this.draftSubs.values()) {
      sub.unsubscribe()
    }
    this.draftSubs.clear()
  }

  reconcile(
    messages: readonly AgentToRendererMessage[],
    options: {
      readonly streaming: boolean
      readonly readOnly: boolean
      readonly readOnlySurfaceIds?: ReadonlySet<string> | undefined
      readonly sessionId: string | undefined
      readonly fingerprint: string
      readonly visibleSurfaceIds: ReadonlySet<string> | undefined
      readonly onAction: SurfaceActionCallback | undefined
      readonly skipDraftIo?: boolean | undefined
      readonly notify?: boolean | undefined
    },
  ): void {
    const prev = this.appliedPrefix
    const prevCount = this.appliedCount
    const isExtension =
      messages.length >= prevCount &&
      prev.every((msg, idx) => idx >= prevCount || messages[idx] === msg)

    const switchingSession = this.sessionId !== undefined && this.sessionId !== options.sessionId
    if (
      !options.skipDraftIo &&
      !this.readOnly &&
      !this.streaming &&
      this.fingerprint !== '' &&
      (switchingSession ||
        (!options.readOnly &&
          !options.streaming &&
          isExtension &&
          this.fingerprint !== options.fingerprint))
    ) {
      this.flushPendingDraftWrites()
    }
    if (options.readOnly || options.streaming) {
      this.cancelPendingDraftWrites()
    } else if (options.readOnlySurfaceIds !== undefined) {
      for (const roId of options.readOnlySurfaceIds) {
        this.cancelPendingDraftWrites(roId)
      }
    }
    if (switchingSession) {
      this.seedSecretExact.clear()
      this.seedSecretSubstrings.clear()
    }
    this.streaming = options.streaming
    this.readOnly = options.readOnly
    this.readOnlySurfaceIds = options.readOnlySurfaceIds
    this.sessionId = options.sessionId
    this.fingerprint = options.fingerprint
    this.visibleSurfaceIds = options.visibleSurfaceIds
    this.onAction = options.onAction

    let snapshotChanged = false
    if (!isExtension || messages.length > prevCount) {
      const semanticallyPreserved =
        !isExtension &&
        !switchingSession &&
        prevCount > 0 &&
        messages.length > 0 &&
        this.processor.getSurfaces().size > 0 &&
        areSurfaceMapsSemanticallyEquivalent(this.processor, messages)

      if (semanticallyPreserved) {
        this.appliedCount = messages.length
        this.appliedPrefix = messages
        snapshotChanged = this.refreshSurfacesSnapshot()
        this.syncDraftSubscriptions()
      } else {
        this.mutatingModel = true
        try {
          if (!isExtension) {
            this.cancelPendingDraftWrites()
            for (const id of [...this.processor.getSurfaces().keys()]) {
              this.processor.processMessages({
                version: '1.0',
                deleteSurface: { surfaceId: id },
              } as unknown as ProcessableMessage)
            }
            this.appliedCount = 0
            this._generation += 1
            this.restoredDraftKeys.clear()
          }

          const slice = messages.slice(this.appliedCount)
          if (slice.length > 0) {
            const deletedInSlice = new Set<string>()
            for (const m of slice) {
              if (typeof m === 'object' && m !== null && 'deleteSurface' in m) {
                const delId = (m as { deleteSurface?: { surfaceId?: unknown } }).deleteSurface
                  ?.surfaceId
                if (typeof delId === 'string' && delId !== '') {
                  this.cancelPendingDraftWrites(delId)
                  deletedInSlice.add(delId)
                }
              }
            }
            if (isExtension && prevCount > 0) {
              this._generation += 1
            }
            this.processor.processMessagesWithErrors(slice as unknown as ProcessableMessage[])
            this.recordLiveSurfaceSecrets()
            if (
              deletedInSlice.size > 0 &&
              !options.skipDraftIo &&
              !options.streaming &&
              !options.readOnly &&
              options.sessionId
            ) {
              const liveSurfaces = this.processor.getSurfaces()
              for (const delId of deletedInSlice) {
                if (!liveSurfaces.has(delId)) {
                  removeSurfaceDraftsBySurface(options.sessionId, delId)
                }
              }
            }
            this.appliedCount = messages.length
            this.appliedPrefix = messages
          } else {
            this.appliedPrefix = messages
          }
          snapshotChanged = this.refreshSurfacesSnapshot()
        } finally {
          this.mutatingModel = false
        }
        this.syncDraftSubscriptions()
      }
    }

    if (
      !options.skipDraftIo &&
      !options.streaming &&
      !options.readOnly &&
      options.sessionId &&
      options.fingerprint
    ) {
      this.mutatingModel = true
      try {
        for (const surface of this.surfacesSnapshot) {
          if (
            (options.visibleSurfaceIds !== undefined &&
              !options.visibleSurfaceIds.has(surface.id)) ||
            options.readOnlySurfaceIds?.has(surface.id)
          ) {
            continue
          }
          const draftKey = draftKeyOf(options.sessionId, surface.id, options.fingerprint)
          if (this.restoredDraftKeys.has(draftKey)) continue
          this.restoredDraftKeys.add(draftKey)
          const draft = loadSurfaceDraft(options.sessionId, surface.id, options.fingerprint)
          if (draft !== null && typeof draft === 'object' && !Array.isArray(draft)) {
            try {
              const obscured = collectObscuredPointers(surface, false)
              if (obscured === null) continue
              const safeDraft = sanitizeDataModel(draft, obscured)
              if (Object.keys(safeDraft).length === 0) continue
              const current = surface.dataModel.get('/')
              const merged =
                typeof current === 'object' && current !== null && !Array.isArray(current)
                  ? deepMergePlainObjects(current as Record<string, unknown>, safeDraft)
                  : safeDraft
              surface.dataModel.set('/', merged)
            } catch (err) {
              console.warn('[dsh-genui-a2ui] Discarding malformed draft restoration:', err)
              removeSurfaceDraft(options.sessionId, surface.id, options.fingerprint)
            }
          }
        }
      } finally {
        this.mutatingModel = false
      }
    }

    if (options.notify && snapshotChanged) {
      notifySubscribers(this.externalListeners, 'Surface')
    }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.mountedListeners += 1
    this.externalListeners.add(listener)
    this.syncDraftSubscriptions()
    const notifyIfChanged = () => {
      this.syncDraftSubscriptions()
      if (!this.mutatingModel && this.refreshSurfacesSnapshot()) {
        listener()
      }
    }
    const subCreate = this.processor.onSurfaceCreated(notifyIfChanged)
    const subDelete = this.processor.onSurfaceDeleted(notifyIfChanged)
    return () => {
      subCreate.unsubscribe()
      subDelete.unsubscribe()
      this.externalListeners.delete(listener)
      this.mountedListeners = Math.max(0, this.mountedListeners - 1)
      if (this.mountedListeners === 0) {
        this.clearDraftSubscriptions()
      }
    }
  }
}

export const SurfaceGroupView = memo(function SurfaceGroupView({
  messages,
  visibleSurfaceIds,
  readOnlySurfaceIds,
  title,
  surfaceTitles,
  streaming = false,
  sessionId,
  readOnly = false,
  readOnlyLabel,
  headerRight,
  variant = 'card',
  handoffRole,
  onAction,
  openWorkspaceFile,
}: SurfaceGroupViewProps) {
  const dark = useDarkTheme()
  const storeRef = useRef<SurfaceSessionStore | null>(null)
  if (storeRef.current === null) {
    storeRef.current = new SurfaceSessionStore()
  }
  const store = storeRef.current

  const fingerprint = useMemo(
    () => (streaming || !sessionId ? '' : computeMessagesFingerprint(messages)),
    [messages, streaming, sessionId],
  )

  useSurfaceStoreSync(() => {
    store.reconcile(messages, {
      streaming,
      readOnly,
      readOnlySurfaceIds,
      sessionId,
      fingerprint,
      visibleSurfaceIds,
      onAction,
      notify: true,
    })
  }, [
    store,
    messages,
    streaming,
    readOnly,
    readOnlySurfaceIds,
    sessionId,
    fingerprint,
    visibleSurfaceIds,
    onAction,
  ])

  const storeSnap = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  )
  const surfaces = storeSnap.surfaces
  const storeGeneration = storeSnap.generation

  const [attemptedGeneration, setAttemptedGeneration] = useState(-1)
  const submitAttempted = attemptedGeneration === storeGeneration

  const markSubmitAttempted = useCallback(() => {
    setAttemptedGeneration(store.generation)
  }, [store])

  const validationContext = useMemo<SurfaceValidationContextValue>(
    () => ({
      submitAttempted,
      markSubmitAttempted,
    }),
    [submitAttempted, markSubmitAttempted],
  )

  const shown = useMemo(() => {
    if (visibleSurfaceIds === undefined) return surfaces
    return surfaces.filter((s) => visibleSurfaceIds.has(s.id))
  }, [surfaces, visibleSurfaceIds])

  const handoffContext = useMemo<SurfaceChartHandoffContextValue | null>(
    () => (handoffRole === undefined ? null : { role: handoffRole, sessionId: sessionId ?? '' }),
    [handoffRole, sessionId],
  )

  const stackRef = useRef<HTMLDivElement | null>(null)
  useStreamingHeightStabilizer(stackRef, Boolean(streaming))

  const msg = useRuntimeMessages()
  const themeClass = dark ? 'a2ui-dark' : 'a2ui-light'
  const cardClasses = [
    css.card,
    variant === 'bare' ? css.bare : '',
    readOnly && variant !== 'bare' ? css.cardReadOnly : '',
    'a2ui-surface',
    themeClass,
  ]
    .filter(Boolean)
    .join(' ')

  const usePerSurfaceTitles =
    shown.length > 1 &&
    surfaceTitles !== undefined &&
    shown.some((s) => {
      const subTitle = surfaceTitles.get(s.id)
      return subTitle !== undefined && subTitle !== '' && subTitle !== title
    })

  const sectionLabel =
    title ??
    (usePerSurfaceTitles
      ? shown
          .map((s) => surfaceTitles?.get(s.id))
          .filter((t): t is string => Boolean(t))
          .join(' / ') || 'A2UI'
      : 'A2UI')

  const suppressRedundantOuterTitle =
    !streaming &&
    !readOnly &&
    !headerRight &&
    !usePerSurfaceTitles &&
    shown.length === 1 &&
    shown[0] !== undefined &&
    surfaceHasLeadingTitle(shown[0])

  const showHeader = Boolean(
    (!usePerSurfaceTitles && title && !suppressRedundantOuterTitle) ||
      streaming ||
      readOnly ||
      headerRight,
  )

  return (
    <section
      className={cardClasses}
      data-dsh-a2ui-card=""
      data-streaming={streaming || undefined}
      data-readonly={readOnly ? 'true' : 'false'}
      aria-label={sectionLabel}
    >
      {showHeader ? (
        <header className={css.header}>
          <span className={css.title}>{title ?? 'A2UI'}</span>
          <span className={css.headerRight}>
            {streaming ? (
              <span className={css.badge}>
                <DshTextShimmer active={true}>{msg.generating}</DshTextShimmer>
              </span>
            ) : null}
            {!streaming && readOnly ? (
              <span className={css.badge} data-a2ui-readonly-badge="">
                {readOnlyLabel ?? msg.readOnlySnapshot}
              </span>
            ) : null}
            {headerRight}
          </span>
        </header>
      ) : null}
      <SurfaceActionStatusContext.Provider value={store.getActionStatus}>
        <SurfaceReadOnlyContext.Provider value={Boolean(readOnly)}>
          <SurfaceValidationContext.Provider value={validationContext}>
            <SurfaceChartHandoffContext.Provider value={handoffContext}>
              <FileOpenContext.Provider
                value={streaming || readOnly ? undefined : openWorkspaceFile}
              >
                <MarkdownComponentContext.Provider value={HostMarkdown}>
                  <div
                    ref={stackRef}
                    className={`${css.surfaceStack}${readOnly ? ` ${css.surfaceStackReadOnly}` : ''}`}
                  >
                    {shown.length === 0 ? (
                      streaming ? (
                        <div className={css.skeletonWrap} data-a2ui-skeleton="" aria-live="polite">
                          {SKELETON_KPI_ROW}
                          {SKELETON_CHART}
                          <span className={css.skeletonHint}>
                            <DshTextShimmer active={true}>{msg.buildingSurface}</DshTextShimmer>
                          </span>
                        </div>
                      ) : (
                        <div className={css.skeleton}>{msg.emptySurface}</div>
                      )
                    ) : (
                      shown.map((surface) => {
                        const partialReadOnly =
                          !readOnly && Boolean(readOnlySurfaceIds?.has(surface.id))
                        const effectiveReadOnly = Boolean(readOnly || partialReadOnly)
                        const effectiveOpener =
                          streaming || effectiveReadOnly ? undefined : openWorkspaceFile
                        const subTitle = usePerSurfaceTitles
                          ? (surfaceTitles?.get(surface.id) ?? null)
                          : null
                        const showSubHeader = Boolean(
                          subTitle || (usePerSurfaceTitles && !streaming && partialReadOnly),
                        )
                        const itemClasses = [
                          usePerSurfaceTitles ? css.subSurfaceItem : '',
                          partialReadOnly ? css.surfaceStackReadOnly : '',
                        ]
                          .filter(Boolean)
                          .join(' ')
                        return (
                          <SurfaceReadOnlyContext.Provider
                            key={surface.id}
                            value={effectiveReadOnly}
                          >
                            <FileOpenContext.Provider value={effectiveOpener}>
                              <div
                                className={itemClasses || undefined}
                                data-surface-id={surface.id}
                                data-surface-readonly={partialReadOnly ? 'true' : undefined}
                              >
                                {showSubHeader ? (
                                  <header
                                    className={css.subSurfaceHeader}
                                    data-a2ui-surface-title={surface.id}
                                  >
                                    {subTitle ? (
                                      <span className={css.title}>{subTitle}</span>
                                    ) : (
                                      <span />
                                    )}
                                    {!streaming && partialReadOnly ? (
                                      <span className={css.badge} data-a2ui-readonly-badge="">
                                        {readOnlyLabel ?? msg.readOnlySnapshot}
                                      </span>
                                    ) : null}
                                  </header>
                                ) : null}
                                <SurfaceResetKeyContext.Provider
                                  value={`${storeGeneration}:${streaming ? 1 : 0}`}
                                >
                                  <ErrorBoundary
                                    resetKey={`${storeGeneration}:${streaming ? 1 : 0}`}
                                    label={msg.surfaceRenderFailed(surface.id)}
                                  >
                                    <A2uiSurface surface={surface} />
                                  </ErrorBoundary>
                                </SurfaceResetKeyContext.Provider>
                              </div>
                            </FileOpenContext.Provider>
                          </SurfaceReadOnlyContext.Provider>
                        )
                      })
                    )}
                    {streaming && shown.length > 0 ? (
                      <div
                        className={css.streamingFoot}
                        data-a2ui-streaming-foot=""
                        aria-live="polite"
                      >
                        <span className={css.streamingDot} aria-hidden="true" />
                        <DshTextShimmer active={true}>{msg.streamingSyncing}</DshTextShimmer>
                      </div>
                    ) : null}
                  </div>
                </MarkdownComponentContext.Provider>
              </FileOpenContext.Provider>
            </SurfaceChartHandoffContext.Provider>
          </SurfaceValidationContext.Provider>
        </SurfaceReadOnlyContext.Provider>
      </SurfaceActionStatusContext.Provider>
    </section>
  )
})
