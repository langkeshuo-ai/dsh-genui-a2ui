import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { AgentToRendererMessage } from '@a2ui/agent'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  if (typeof globalThis.HTMLElement === 'undefined') {
    ;(globalThis as Record<string, unknown>).HTMLElement = class {}
  }
  if (typeof globalThis.customElements === 'undefined') {
    const reg = new Map<string, unknown>()
    ;(globalThis as Record<string, unknown>).customElements = {
      get: (name: string) => reg.get(name),
      define: (name: string, ctor: unknown) => reg.set(name, ctor),
    }
  }
})

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  Button: undefined,
  Checkbox: undefined,
  Switch: undefined,
  Input: undefined,
  Pill: undefined,
  SegmentedTabs: undefined,
  SegmentedControl: undefined,
  Tag: undefined,
  Modal: undefined,
  Menu: undefined,
  Toast: undefined,
  Tooltip: undefined,
  CodeBlock: undefined,
  JsonTree: undefined,
  DisclosureRow: undefined,
  MarkdownText: undefined,
  StateDot: undefined,
  HoverCard: undefined,
  HoverCardGroup: undefined,
  ImageLightbox: undefined,
  FileTypeIcon: undefined,
  PathLabel: undefined,
  LinkIconRegular: undefined,
  TextShimmer: undefined,
  IconAppsAddOutlineRegular: undefined,
  IconSearchOutlineRegular: undefined,
  IconChevronDownOutlineRegular: undefined,
  IconChevronUpOutlineRegular: undefined,
  IconCheckOutlineRegular: undefined,
  IconWarningOutlineRegular: undefined,
}))
import {
  discoverSpecs,
  parseTlcOutput,
  resolveJavaBinary,
  resolveTlaJar,
  runTlcForSpec,
  TLA2TOOLS_SHA256,
  validateSpecStructure,
  verifyTlaJarSha256,
} from '../scripts/verify-tla.mjs'
import {
  countMermaidDiagramCacheEntries,
  loadRuntimeChunk,
  MAX_MERMAID_CACHE_ENTRIES,
  resetMermaidDiagramCacheForTests,
  seedMermaidDiagramCacheForTests,
  subscribeMermaidDiagram,
} from '../src/client/chunk-loader.ts'
import { A2uiToolView, type ChatExternalStore } from '../src/client/shell/ToolView.tsx'
import { A2uiTurnTailView } from '../src/client/shell/TurnTailView.tsx'
import {
  A2UI_SURFACE_NODE_KIND,
  type ChatTargetSnapshot,
  isTurnClosedForCall,
  isTurnOpenInSnapshot,
} from '../src/client/shell/turn-surfaces.ts'
import { PendingAskRegistry } from '../src/host/ask-tool.ts'
import { SurfaceSessions } from '../src/host/generator.ts'
import {
  collectMessageComponents,
  collectMessageSurfaceIds,
  computeAskUiToken,
  getCreateSurfaceDataModel,
  getMessagePayloads,
  getUpdateDataModelPayload,
  isPlainRecord,
} from '../src/shared/a2ui-message.ts'

const ROOT_DIR = resolve(import.meta.dirname, '..')

describe('TLA+ formal state-machine specifications & TLC verification', () => {
  beforeEach(() => {
    resetMermaidDiagramCacheForTests()
  })

  it('discovers all 4 core concurrent state-machine specs with valid structure and invariants', () => {
    const specs = discoverSpecs(ROOT_DIR)
    expect(specs.map((s) => s.name)).toEqual([
      'AskLifecycle',
      'ChunkAndMermaidCache',
      'OverlayEscapeStack',
      'SurfaceTurnLifecycle',
    ])
    for (const spec of specs) {
      expect(validateSpecStructure(spec)).toEqual([])
    }
  })

  it('parses TLC summary statistics accurately including comma-formatted progress lines', () => {
    const sample = [
      'Progress(9) at 2026-11-26 11:24:46: 3,519 states generated, 579 distinct states found, 0 states left on queue.',
      'Model checking completed. No error has been found.',
      '3519 states generated, 579 distinct states found, 0 states left on queue.',
      'The depth of the complete state graph search is 9.',
    ].join('\n')
    expect(parseTlcOutput(sample)).toEqual({
      ok: true,
      statesGenerated: 3519,
      distinctStates: 579,
      diameter: 9,
    })

    const commaOnly = [
      'Model checking completed. No error has been found.',
      'Progress(10): 45,493 states generated, 11,040 distinct states found, 0 states left on queue.',
      'The depth of the complete state graph search is 10.',
    ].join('\n')
    expect(parseTlcOutput(commaOnly)).toEqual({
      ok: true,
      statesGenerated: 45493,
      distinctStates: 11040,
      diameter: 10,
    })
  })

  it('verifies tla2tools.jar SHA-256 and rejects tampered JAR files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-tla-sha-'))
    try {
      const fakeJar = join(dir, 'tla2tools.jar')
      writeFileSync(fakeJar, 'tampered-jar-bytes', 'utf8')
      expect(() => verifyTlaJarSha256(fakeJar)).toThrow(/SHA-256 mismatch/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    const jarPath = resolveTlaJar(ROOT_DIR)
    if (jarPath !== null) {
      expect(verifyTlaJarSha256(jarPath)).toBe(TLA2TOOLS_SHA256)
    }
  })

  it('runs real TLC model checking across all 4 specs when Java and tla2tools.jar are installed', () => {
    const javaBin = resolveJavaBinary()
    const jarPath = resolveTlaJar(ROOT_DIR)
    if (javaBin === null || jarPath === null) return

    const specs = discoverSpecs(ROOT_DIR)
    for (const spec of specs) {
      const result = runTlcForSpec(javaBin, jarPath, spec)
      expect(result.ok, result.output).toBe(true)
      expect(result.distinctStates).toBeGreaterThan(20)
    }
  }, 60_000)

  it('enforces ChunkAndMermaidCache BoundedIdleCache by trimming oversized idle entries on unmount', () => {
    const unsubs: Array<() => void> = []
    const totalActive = MAX_MERMAID_CACHE_ENTRIES + 5

    for (let i = 0; i < totalActive; i++) {
      const code = `graph TD\nA${i}-->B${i}`
      unsubs.push(
        subscribeMermaidDiagram(
          code,
          false,
          () => null,
          () => {},
        ),
      )
      seedMermaidDiagramCacheForTests(code, false, `<svg id="m-${i}"></svg>`)
    }

    expect(countMermaidDiagramCacheEntries()).toBe(totalActive)

    for (const unsub of unsubs) {
      unsub()
    }

    expect(countMermaidDiagramCacheEntries()).toBe(MAX_MERMAID_CACHE_ENTRIES)
  })

  it('enforces AskLifecycle IndefiniteAskNeverTimesOut and PendingWithinCapacity', async () => {
    vi.useFakeTimers()
    try {
      const asks = new PendingAskRegistry()
      const indefinitePromise = asks.wait({
        sessionId: 'sess-tla',
        callId: 'c-indef',
        defaultSurfaceId: 'main',
        timeoutSeconds: -1,
      })

      await vi.advanceTimersByTimeAsync(10_000_000)
      expect(asks.hasPending('sess-tla', 'c-indef')).toBe(true)

      const settled = asks.settle('sess-tla', {
        callId: 'c-indef',
        action: 'confirm',
        surfaceId: 'main',
      })
      expect(settled).toBe(true)
      const outcome = await indefinitePromise
      expect(outcome.status).toBe('answered')

      const fillers: Array<Promise<unknown>> = []
      for (let i = 0; i < 16; i++) {
        fillers.push(
          asks
            .wait({
              sessionId: 'sess-cap',
              callId: `c-${i}`,
              defaultSurfaceId: 'main',
              timeoutSeconds: -1,
            })
            .catch(() => null),
        )
      }
      expect(() => asks.assertCanWait('sess-cap', undefined, 'c-overflow')).toThrow(
        /Too many concurrent pending a2ui_ask requests/,
      )
      expect(() => asks.assertCanWait('sess-cap', undefined, 'c-0')).not.toThrow()
      asks.disposeAll()
      await Promise.all(fillers)
    } finally {
      vi.useRealTimers()
    }
  })

  it('enforces AskLifecycle NoStaleGenerationSettle and allowedSurfaceIds fencing on duplicate callId supersede', async () => {
    const asks = new PendingAskRegistry()
    const ui1 = 'surface("s1")\nroot = Card(Button(Text("Approve Gen 1"), action=Event("approve")))'
    const ui2 = 'surface("s2")\nroot = Card(Button(Text("Approve Gen 2"), action=Event("approve")))'
    const token1 = computeAskUiToken(ui1)
    const token2 = computeAskUiToken(ui2)

    const gen1 = asks.wait({
      sessionId: 'sess-gen',
      callId: 'dup-call',
      defaultSurfaceId: 's1',
      allowedSurfaceIds: ['s1'],
      expectedToken: token1,
      timeoutSeconds: -1,
    })
    const gen1Caught = gen1.catch((e: unknown) => e)

    const gen2 = asks.wait({
      sessionId: 'sess-gen',
      callId: 'dup-call',
      defaultSurfaceId: 's2',
      allowedSurfaceIds: ['s2'],
      expectedToken: token2,
      timeoutSeconds: -1,
    })

    const err1 = await gen1Caught
    expect(err1).toBeInstanceOf(Error)
    expect((err1 as Error).message).toContain('superseded')

    expect(
      asks.settle('sess-gen', {
        callId: 'dup-call',
        token: token1,
        action: 'approve',
        surfaceId: 's2',
      }),
    ).toBe(false)
    expect(
      asks.settle('sess-gen', {
        callId: 'dup-call',
        action: 'approve',
        surfaceId: 's2',
      }),
    ).toBe(false)
    expect(
      asks.settle('sess-gen', {
        callId: 'dup-call',
        token: token2,
        action: 'approve',
        surfaceId: 's1',
      }),
    ).toBe(false)
    expect(asks.hasPending('sess-gen', 'dup-call')).toBe(true)

    expect(
      asks.settle('sess-gen', {
        callId: 'dup-call',
        token: token2,
        action: 'approve',
        surfaceId: 's2',
      }),
    ).toBe(true)
    const res2 = await gen2
    expect(res2.status).toBe('answered')
    if (res2.status === 'answered') {
      expect(res2.surfaceId).toBe('s2')
    }
  })

  it('narrows A2UI protocol messages safely at boundaries without unsafe casts', () => {
    expect(isPlainRecord({ a: 1 })).toBe(true)
    expect(isPlainRecord([1, 2])).toBe(false)
    expect(isPlainRecord(null)).toBe(false)
    expect(isPlainRecord('str')).toBe(false)

    const messages = [
      {
        createSurface: {
          surfaceId: 's1',
          components: [{ id: 'root', component: 'Text' }, null, 'bad'],
          dataModel: { secret: 'x' },
        },
      },
      {
        updateComponents: {
          surfaceId: 's2',
          components: [{ id: 'chart', component: 'Chart', kind: 'bar' }],
        },
      },
      {
        updateDataModel: {
          surfaceId: 's1',
          path: '/items',
          value: [1, 2],
        },
      },
    ] as unknown as AgentToRendererMessage[]

    const ids = new Set<string>()
    collectMessageSurfaceIds(messages, ids)
    expect([...ids]).toEqual(['s1', 's2'])

    const comps: Record<string, unknown>[] = []
    collectMessageComponents(messages, comps)
    expect(comps).toHaveLength(2)
    expect(comps.map((c) => c.id)).toEqual(['root', 'chart'])

    expect(getMessagePayloads(messages[0]!)).toHaveLength(1)
    expect(getCreateSurfaceDataModel(messages[0]!)).toEqual({ secret: 'x' })
    expect(getCreateSurfaceDataModel(messages[1]!)).toBeUndefined()
    expect(getUpdateDataModelPayload(messages[2]!)).toEqual({ path: '/items', value: [1, 2] })
    expect(getUpdateDataModelPayload(messages[0]!)).toBeNull()
  })

  it('keeps every src/ and specs/ path referenced by formal-verify docs existing on disk', () => {
    const adrText = readFileSync(
      resolve(ROOT_DIR, 'docs/adr/ADR-0008-formal-verification-and-invariants.md'),
      'utf8',
    )
    const adrPaths = new Set<string>()
    for (const match of adrText.matchAll(
      /`((?:specs|scripts)\/[A-Za-z0-9._/-]+\.[A-Za-z0-9]+)`/g,
    )) {
      if (match[1]) adrPaths.add(match[1])
    }
    expect(adrPaths.size).toBeGreaterThanOrEqual(4)
    for (const rel of adrPaths) {
      expect(existsSync(resolve(ROOT_DIR, rel)), `stale ADR-0008 path: ${rel}`).toBe(true)
    }

    const skillPath = resolve(ROOT_DIR, '.agents/skills/formal-verify/SKILL.md')
    if (!existsSync(skillPath)) return
    const skillText = readFileSync(skillPath, 'utf8')
    const skillPaths = new Set<string>()
    for (const match of skillText.matchAll(/`((?:src|specs)\/[A-Za-z0-9._/-]+\.[A-Za-z0-9]+)`/g)) {
      if (match[1]) skillPaths.add(match[1])
    }
    expect(skillPaths.size).toBeGreaterThanOrEqual(10)
    for (const rel of skillPaths) {
      expect(existsSync(resolve(ROOT_DIR, rel)), `stale formal-verify path: ${rel}`).toBe(true)
    }
  })

  it('enforces SurfaceTurnLifecycle NoAnswerBlackoutGap and NoDualAnswerMount across StreamStart -> ToolSettleAnswer -> CloseAnswerTurn', async () => {
    await loadRuntimeChunk()
    const ui = 'surface("s1")\nroot = Card(Text("Live"))'
    const messages = new SurfaceSessions().compile('sess-tla-handoff', ui)
    const args = {
      text: (k: string) =>
        k === 'ui' ? ui : k === 'title' ? 'Live' : k === 'placement' ? 'answer' : undefined,
    }
    const meta = {
      kind: 'dsh-a2ui',
      version: 1,
      title: 'Live',
      placement: 'answer',
      surfaceIds: ['s1'],
      messages,
    }
    const makeSnap = (status: 'open' | 'closed'): ChatTargetSnapshot => ({
      nodes: new Map([
        [
          'call-1',
          {
            kind: 'tool-call',
            id: 'call-1',
            anchorSeq: 10,
            location: { turn: { turn: 1, status } },
            data: { root: { callId: 'call-1', name: 'a2ui_render', phase: 'result' } },
          },
        ],
        [
          'a2ui:call-1',
          {
            kind: A2UI_SURFACE_NODE_KIND,
            id: 'call-1',
            anchorSeq: 11,
            location: { turn: { turn: 1, status } },
            data: {
              callId: 'call-1',
              turn: 1,
              seq: 11,
              title: 'Live',
              placement: 'answer',
              surfaceIds: ['s1'],
              messages,
            },
          },
        ],
      ]),
    })

    const openSnap = makeSnap('open')
    expect(isTurnClosedForCall(openSnap, 'call-1')).toBe(false)
    expect(isTurnOpenInSnapshot(openSnap, 1)).toBe(true)
    const openStore: ChatExternalStore = {
      subscribe: () => () => {},
      getSnapshot: () => openSnap,
    }
    const toolOpenHtml = renderToStaticMarkup(
      createElement(A2uiToolView, {
        callId: 'call-1',
        toolName: 'a2ui_render',
        phase: 'result',
        sessionId: 'sess-tla-handoff',
        chatStore: openStore,
        block: { callId: 'call-1', args, isError: false, meta } as never,
      }),
    )
    const tailOpenHtml = renderToStaticMarkup(
      createElement(A2uiTurnTailView, {
        turn: { turn: 1 },
        seq: 10,
        sessionId: 'sess-tla-handoff',
        chatStore: openStore,
      }),
    )
    expect(toolOpenHtml).toContain('data-state="live-settled"')
    expect(toolOpenHtml).toContain('data-dsh-a2ui-card=""')
    expect(tailOpenHtml).toBe('')

    const closedSnap = makeSnap('closed')
    expect(isTurnClosedForCall(closedSnap, 'call-1')).toBe(true)
    expect(isTurnOpenInSnapshot(closedSnap, 1)).toBe(false)
    const closedStore: ChatExternalStore = {
      subscribe: () => () => {},
      getSnapshot: () => closedSnap,
    }
    const toolClosedHtml = renderToStaticMarkup(
      createElement(A2uiToolView, {
        callId: 'call-1',
        toolName: 'a2ui_render',
        phase: 'result',
        sessionId: 'sess-tla-handoff',
        chatStore: closedStore,
        block: { callId: 'call-1', args, isError: false, meta } as never,
      }),
    )
    const tailClosedHtml = renderToStaticMarkup(
      createElement(A2uiTurnTailView, {
        turn: { turn: 1, status: 'closed' },
        seq: 11,
        sessionId: 'sess-tla-handoff',
        chatStore: closedStore,
      }),
    )
    expect(toolClosedHtml).toContain('data-state="ok"')
    expect(toolClosedHtml).not.toContain('data-dsh-a2ui-card')
    expect(tailClosedHtml).toContain('data-a2ui-turn-tail="1"')
    expect(tailClosedHtml).toContain('data-dsh-a2ui-card=""')

    const moveToDockSnap: ChatTargetSnapshot = {
      nodes: new Map([
        ...[...openSnap.nodes.values()].map((n, idx) => [`n-${idx}`, n] as const),
        [
          'a2ui:call-2',
          {
            kind: A2UI_SURFACE_NODE_KIND,
            id: 'call-2',
            anchorSeq: 12,
            location: { turn: { turn: 1, status: 'open' } },
            data: {
              callId: 'call-2',
              turn: 1,
              seq: 12,
              title: 'Live Dock',
              placement: 'dock',
              surfaceIds: ['s1'],
              messages,
            },
          },
        ],
      ]),
    }
    const moveStore: ChatExternalStore = {
      subscribe: () => () => {},
      getSnapshot: () => moveToDockSnap,
    }
    const toolMovedHtml = renderToStaticMarkup(
      createElement(A2uiToolView, {
        callId: 'call-1',
        toolName: 'a2ui_render',
        phase: 'result',
        sessionId: 'sess-tla-handoff',
        chatStore: moveStore,
        block: { callId: 'call-1', args, isError: false, meta } as never,
      }),
    )
    expect(toolMovedHtml).toContain('data-state="ok"')
    expect(toolMovedHtml).not.toContain('data-dsh-a2ui-card')
  })
})
