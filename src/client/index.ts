import type { Context } from '@deepseek-ai/cordis'
import {
  ANSWER_COMMAND,
  ASK_TOOL,
  RENDER_TOOL,
  safeStringifyJson,
  TIER_COMMAND,
} from '../shared/constants.ts'
import type { AskAnswerInput } from '../shared/wire-types.ts'
import {
  A2UI_ACTION_NODE_ID,
  A2uiActionUserChip,
  a2uiActionUserTextRule,
} from './shell/ActionUserChip.tsx'
import { A2uiAskDockView, A2uiAskToolView } from './shell/AskToolView.tsx'
import { getLoadedRuntimeChunk } from './chunk-loader.ts'
import { A2uiDockView } from './shell/DockView.tsx'
import {
  fileAddressFor,
  isAbsoluteWorkspacePath,
  isPathWithinWorkspace,
  parseFileTarget,
  resolveSessionPath,
  type WorkspaceFileOpener,
} from './file-opener.tsx'
import {
  getA2uiEnabled,
  getDefaultA2uiEnabled,
  publishCommandNotice,
  setA2uiEnabled,
  setFallbackDefaultEnabled,
} from './persistence.ts'
import type { SurfaceActionCallback } from './runtime/SurfaceView.tsx'
import { mountPluginCssSheets, unmountPluginCssSheets } from './style-lifecycle.ts'
import { A2uiPluginSettings } from './shell/PluginSettings.tsx'
import { A2uiTierControl } from './shell/TierControl.tsx'
import { A2uiToolView, type ChatExternalStore } from './shell/ToolView.tsx'
import { A2uiTurnTailView } from './shell/TurnTailView.tsx'
import {
  a2uiSurfaceEventMatchers,
  a2uiSurfaceNodeDefinition,
  isA2uiStatusReadOnlyText,
  isChatTimelineActive,
  parseA2uiEnabledFromStatusText,
  resolveLatestA2uiCommandState,
} from './shell/turn-surfaces.ts'
import { ArchGraphFence } from './shell/ArchGraphFence.tsx'

export const inject = ['slots', 'sessions', 'uiConversation']

export interface ClientConfig {
  readonly defaultEnabled?: boolean
}

interface SidebarRightService {
  openResource(address: string, options?: { params?: { line?: number } }): void
  openResourceIn?(
    sessionId: string,
    address: string,
    options?: { params?: { line?: number } },
  ): void
}

interface SlotsService {
  inject(
    name: string,
    register: (() => () => void) | (() => Generator<() => void, void, unknown>),
  ): () => void
  register(options: Record<string, unknown>, component: unknown): () => void
}

interface ConversationLike {
  send(message: string): Promise<unknown>
}

interface SessionCommandResult {
  readonly ok?: boolean
  readonly value?: {
    readonly matched?: boolean
    readonly result?: { readonly kind?: string }
  }
}

interface WorkingDirectoryHostSnapshot {
  readonly id?: string | null | undefined
  readonly cwd?: string | null | undefined
}

interface SessionBindingLike {
  readonly session?: {
    command?(line: string): Promise<SessionCommandResult>
    workingDirectory?(): string | undefined
    readonly projections?: {
      faceOf?(
        name: 'workingDirectory' | 'workingDirectoryHost',
      ): { getSnapshot?(): string | WorkingDirectoryHostSnapshot | null | undefined } | undefined
    }
  }
}

interface SessionsService {
  binding?(sessionId: string): SessionBindingLike | undefined
  scope?(sessionId: string): { get?(name: string): unknown } | undefined
  readonly list?: {
    getSnapshot?():
      | {
          readonly byId?: Record<
            string,
            {
              readonly cwd?: string | undefined
              readonly projectionValues?: { readonly workingDirectory?: unknown }
            }
          >
        }
      | undefined
  }
}

interface UiConversationService {
  events: {
    register(definition: unknown): () => void
  }
  userText?: {
    register(rule: unknown): () => void
  }
  binding(sessionBinding: unknown): {
    target(name: 'chat'): ChatExternalStore
  }
}

interface ClientHostContext {
  slots: SlotsService
  sessions: SessionsService
  uiConversation: UiConversationService
}

function resolveChatStore(
  host: ClientHostContext,
  sessionId: string | undefined,
): ChatExternalStore | undefined {
  if (sessionId === undefined || sessionId === '') return undefined
  if (host.sessions.binding === undefined) return undefined
  try {
    const binding = host.sessions.binding(sessionId)
    if (binding === undefined) return undefined
    return host.uiConversation.binding(binding).target('chat')
  } catch {
    return undefined
  }
}

function createActionSender(
  host: ClientHostContext,
  sessionId: string | undefined,
): SurfaceActionCallback | undefined {
  if (sessionId === undefined || sessionId === '') return undefined
  return (message: string) => {
    const conversation = host.sessions.scope?.(sessionId)?.get?.('conversation') as
      | ConversationLike
      | undefined
    if (conversation === undefined) return false
    return conversation.send(message).then(
      () => true,
      (err: unknown) => {
        console.warn(
          '[dsh-genui-a2ui] failed to send action to session:',
          err instanceof Error ? err.message : String(err),
        )
        return false
      },
    )
  }
}

async function executeSessionCommand(
  host: ClientHostContext,
  sessionId: string | undefined,
  line: string,
): Promise<boolean> {
  if (sessionId === undefined || sessionId === '') return false
  const binding = host.sessions.binding?.(sessionId)
  const session = binding?.session
  if (session === undefined || typeof session.command !== 'function') return false
  const res = await session.command(line)
  if (!res || typeof res !== 'object') return false
  if (res.ok === false) return false
  if (res.value?.matched === false) return false
  if (res.value?.result?.kind === 'error') return false
  return res.ok === true || res.value?.matched === true || res.value?.result?.kind === 'success'
}

function nonEmptyDir(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function isUncWorkspacePath(value: string): boolean {
  return value.replace(/\\/g, '/').startsWith('//')
}

type ParsedExecHost =
  | { readonly kind: 'local' }
  | { readonly kind: 'remote'; readonly id: string; readonly cwd: string }
  | { readonly kind: 'invalid' }

function readExecHostSnapshot(raw: unknown): ParsedExecHost {
  if (raw === null || raw === undefined) return { kind: 'local' }
  if (typeof raw !== 'object') return { kind: 'invalid' }
  const rec = raw as { readonly id?: unknown; readonly cwd?: unknown }
  const id = typeof rec.id === 'string' ? rec.id : ''
  const cwd = nonEmptyDir(rec.cwd)
  if (
    id.length === 0 ||
    id.trim() === '' ||
    /[\u0000-\u001f\u007f]/.test(id) ||
    cwd === undefined ||
    isUncWorkspacePath(cwd) ||
    !isAbsoluteWorkspacePath(cwd)
  ) {
    return { kind: 'invalid' }
  }
  return { kind: 'remote', id, cwd }
}

function createFileOpener(
  host: ClientHostContext,
  getSidebarRight: () => SidebarRightService | undefined,
  sessionId: string | undefined,
): WorkspaceFileOpener | undefined {
  if (sessionId === undefined || sessionId === '') return undefined
  return (rawPath: string, explicitLine?: number) => {
    const target = parseFileTarget(rawPath, explicitLine)
    if (target === null) return
    const sr = getSidebarRight()
    if (sr === undefined) return
    const listEntry = host.sessions.list?.getSnapshot?.()?.byId?.[sessionId]
    const listCwd = nonEmptyDir(listEntry?.cwd)
    const listProjectedDir = nonEmptyDir(listEntry?.projectionValues?.workingDirectory)
    const session = host.sessions.binding?.(sessionId)?.session
    const execHost = readExecHostSnapshot(
      session?.projections?.faceOf?.('workingDirectoryHost')?.getSnapshot?.(),
    )
    if (execHost.kind === 'invalid') return
    const projectedWorkingDir = nonEmptyDir(
      session?.projections?.faceOf?.('workingDirectory')?.getSnapshot?.(),
    )
    const sessionWorkingDir = nonEmptyDir(session?.workingDirectory?.())
    const workingDir =
      execHost.kind === 'remote'
        ? execHost.cwd
        : (projectedWorkingDir ?? sessionWorkingDir ?? listProjectedDir ?? listCwd)
    const workspaceRoot = execHost.kind === 'remote' ? execHost.cwd : (listCwd ?? workingDir)
    if (
      (workingDir !== undefined && isUncWorkspacePath(workingDir)) ||
      (workspaceRoot !== undefined && isUncWorkspacePath(workspaceRoot))
    ) {
      return
    }
    const resolvedPath = resolveSessionPath(workingDir, target.path)
    if (
      !isAbsoluteWorkspacePath(resolvedPath) ||
      !isPathWithinWorkspace(resolvedPath, workspaceRoot)
    ) {
      return
    }
    const hostId = execHost.kind === 'remote' ? execHost.id : undefined
    const address = fileAddressFor(sessionId, workspaceRoot, resolvedPath, hostId)
    const opts = target.line !== undefined ? { params: { line: target.line } } : undefined
    const tryFallback = () => {
      try {
        const res = sr.openResourceIn?.(sessionId, address, opts) as unknown
        if (res && typeof (res as Promise<unknown>).catch === 'function') {
          void (res as Promise<unknown>).catch(() => {})
        }
      } catch {}
    }
    try {
      const res = sr.openResource(address, opts) as unknown
      if (res && typeof (res as Promise<unknown>).catch === 'function') {
        void (res as Promise<unknown>).catch(() => tryFallback())
      }
    } catch {
      tryFallback()
    }
  }
}

export function apply(ctx: Context, config: ClientConfig = {}): void {
  if (typeof config?.defaultEnabled === 'boolean') {
    setFallbackDefaultEnabled(config.defaultEnabled)
  }

  const host = ctx as unknown as ClientHostContext
  const { slots, uiConversation } = host

  let sidebarRightSvc: SidebarRightService | undefined
  if (typeof (ctx as { inject?: unknown }).inject === 'function') {
    ctx.inject(['sidebarRight'], (srCtx) => {
      sidebarRightSvc = (srCtx as unknown as { sidebarRight?: SidebarRightService }).sidebarRight
      srCtx.effect(
        () => () => {
          sidebarRightSvc = undefined
        },
        'dsh-genui-a2ui: sidebarRight ref',
      )
    })
  }
  const getSidebarRight = () => sidebarRightSvc

  ctx.effect(() => {
    mountPluginCssSheets('dsh-genui-a2ui')
    getLoadedRuntimeChunk()?.ensureA2uiRuntimeStyles()
    return () => {
      getLoadedRuntimeChunk()?.cleanupA2uiRuntimeStyles()
      unmountPluginCssSheets('dsh-genui-a2ui')
    }
  }, 'dsh-genui-a2ui: styles')

  ctx.effect(
    () =>
      uiConversation.events.register({
        ...a2uiSurfaceNodeDefinition,
        match: a2uiSurfaceEventMatchers,
      }),
    'dsh-genui-a2ui: conversation projection',
  )

  if (uiConversation.userText !== undefined) {
    ctx.effect(
      () => uiConversation.userText!.register(a2uiActionUserTextRule),
      'dsh-genui-a2ui: [a2ui-action] userText rule',
    )
  }

  ctx.effect(
    () =>
      slots.inject('conversation.user.text.node', function* () {
        yield slots.register(
          {
            name: 'conversation.user.text.node',
            key: A2UI_ACTION_NODE_ID,
            priority: 100,
          },
          A2uiActionUserChip,
        )
      }),
    'dsh-genui-a2ui: [a2ui-action] userText node',
  )

  ctx.effect(
    () =>
      slots.inject('tool.call.toolview', function* () {
        yield slots.register(
          {
            name: 'tool.call.toolview',
            key: RENDER_TOOL,
            inject: (sessionId: string) => ({
              sessionId,
              chatStore: resolveChatStore(host, sessionId),
              sendAction: createActionSender(host, sessionId),
              openWorkspaceFile: createFileOpener(host, getSidebarRight, sessionId),
            }),
          },
          A2uiToolView,
        )
        yield slots.register(
          {
            name: 'tool.call.toolview',
            key: ASK_TOOL,
            inject: (sessionId: string) => ({
              sessionId,
              chatStore: resolveChatStore(host, sessionId),
            }),
          },
          A2uiAskToolView,
        )
      }),
    'dsh-genui-a2ui: toolviews (render + ask)',
  )

  ctx.effect(
    () =>
      slots.inject('conversation.chat.turnTail', () =>
        slots.register(
          {
            name: 'conversation.chat.turnTail',
            id: 'dsh-genui-a2ui',
            order: 20,
            inject: (sessionId: string) => ({
              sessionId,
              chatStore: resolveChatStore(host, sessionId),
              sendAction: createActionSender(host, sessionId),
              openWorkspaceFile: createFileOpener(host, getSidebarRight, sessionId),
            }),
          },
          A2uiTurnTailView,
        ),
      ),
    'dsh-genui-a2ui: turnTail',
  )

  ctx.effect(
    () =>
      slots.inject('conversation.input.dock', function* () {
        yield slots.register(
          {
            name: 'conversation.input.dock',
            id: 'dsh-genui-a2ui.ask',
            order: 5,
            inject: (sessionId: string) => ({
              sessionId,
              chatStore: resolveChatStore(host, sessionId),
              openWorkspaceFile: createFileOpener(host, getSidebarRight, sessionId),
              submitAskAnswer: (payload: AskAnswerInput) =>
                executeSessionCommand(
                  host,
                  sessionId,
                  `/${ANSWER_COMMAND} ${safeStringifyJson(payload, 0)}`,
                ),
            }),
          },
          A2uiAskDockView,
        )
        yield slots.register(
          {
            name: 'conversation.input.dock',
            id: 'dsh-genui-a2ui.dock',
            order: 15,
            inject: (sessionId: string) => ({
              sessionId,
              chatStore: resolveChatStore(host, sessionId),
              sendAction: createActionSender(host, sessionId),
              openWorkspaceFile: createFileOpener(host, getSidebarRight, sessionId),
            }),
          },
          A2uiDockView,
        )
      }),
    'dsh-genui-a2ui: dock (ask + workspace)',
  )

  if (typeof (ctx as { on?: unknown }).on === 'function') {
    ctx.on(
      'command/executed' as never,
      ((
        sessionId: string,
        commandName: string,
        result: { readonly kind?: string; readonly text?: string } | undefined,
      ) => {
        if (commandName !== TIER_COMMAND) return
        const text = typeof result?.text === 'string' ? result.text.trim() : ''
        if (text === '') return
        const snapshot = resolveChatStore(host, sessionId)?.getSnapshot()
        if (result?.kind === 'success' && !isA2uiStatusReadOnlyText(text)) {
          const parsedEnabled = parseA2uiEnabledFromStatusText(text)
          if (parsedEnabled !== null) {
            const latestSeq = resolveLatestA2uiCommandState(snapshot)?.seq
            const changed =
              parsedEnabled !== getA2uiEnabled(sessionId) ||
              parsedEnabled !== getDefaultA2uiEnabled()
            setA2uiEnabled(sessionId, parsedEnabled, latestSeq, changed)
          }
        }
        if (isChatTimelineActive(snapshot)) return
        publishCommandNotice(sessionId, result?.kind === 'error' ? 'error' : 'success', text)
      }) as never,
    )
  }

  ctx.effect(
    () =>
      slots.inject('conversation.chat.markdown.fence', () =>
        slots.register(
          {
            name: 'conversation.chat.markdown.fence',
            id: 'arch-graph',
            key: 'arch-graph',
            order: 0,
          },
          ArchGraphFence,
        ),
      ),
    'dsh-genui-a2ui: arch-graph fence',
  )

  ctx.effect(
    () =>
      slots.inject('conversation.input.left', () =>
        slots.register(
          {
            name: 'conversation.input.left',
            id: 'dsh-genui-a2ui.tier',
            order: 50,
            inject: (sessionId: string) => ({
              sessionId,
              chatStore: resolveChatStore(host, sessionId),
              syncHostEnabled: (enabled: boolean) =>
                executeSessionCommand(
                  host,
                  sessionId,
                  `/${TIER_COMMAND} ${enabled ? 'on' : 'off'}`,
                ),
            }),
          },
          A2uiTierControl,
        ),
      ),
    'dsh-genui-a2ui: tier control',
  )

  ctx.effect(
    () =>
      slots.inject('plugins.bundle.config', () =>
        slots.register(
          { name: 'plugins.bundle.config', key: 'dsh-genui-a2ui' },
          A2uiPluginSettings,
        ),
      ),
    'dsh-genui-a2ui: plugin settings',
  )
}
