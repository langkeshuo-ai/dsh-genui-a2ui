import { act, Profiler, type ReactElement, useMemo, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DSH_REACT_COMPONENTS } from '../src/client/catalog/BasicWidgets.tsx'
import { TableWidget } from '../src/client/catalog/TableWidget.tsx'
import { resolveDshHostElement } from '../src/client/catalog/widget-helpers.tsx'
import { DshTextFieldView } from '../src/client/catalog/widgets/FormFields.tsx'
import { DshSelectView } from '../src/client/catalog/widgets/SelectControls.tsx'
import { loadRuntimeChunk, loadStreamingChunk } from '../src/client/chunk-loader.ts'
import {
  MAX_CHART_HANDOFF_ENTRIES,
  resetChartHandoffRegistryForTests,
  useEChartsMount,
} from '../src/client/dom-hooks.ts'
import { isSafeStaticSvgImage } from '../src/client/mermaid-safe.ts'
import {
  computeMessagesFingerprint,
  loadSurfaceDraft,
  resetPersistenceForTests,
  saveSurfaceDraft,
} from '../src/client/persistence.ts'
import { SurfaceGroupView, SurfaceSessionStore } from '../src/client/runtime/SurfaceView.tsx'
import { StreamingExpressSession } from '../src/client/runtime/streaming.ts'
import { A2uiAskDockView } from '../src/client/shell/AskToolView.tsx'
import { A2uiToolView, type ChatExternalStore } from '../src/client/shell/ToolView.tsx'
import { A2uiTurnTailView } from '../src/client/shell/TurnTailView.tsx'
import {
  A2UI_SURFACE_NODE_KIND,
  type ChatTargetSnapshot,
} from '../src/client/shell/turn-surfaces.ts'
import { DshModal } from '../src/client/ui/primitives.tsx'
import { SurfaceSessions } from '../src/host/generator.ts'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface MountedRoot {
  readonly container: HTMLDivElement
  readonly rerender: (el: ReactElement) => void
  readonly unmount: () => void
}

const activeRoots: MountedRoot[] = []

function mount(el: ReactElement): MountedRoot {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)
  act(() => {
    root.render(el)
  })
  const handle: MountedRoot = {
    container,
    rerender: (nextEl) => {
      act(() => {
        root.render(nextEl)
      })
    },
    unmount: () => {
      act(() => {
        root.unmount()
      })
      container.remove()
    },
  }
  activeRoots.push(handle)
  return handle
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  proto?.set?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

afterEach(() => {
  while (activeRoots.length > 0) {
    activeRoots.pop()?.unmount()
  }
  document.body.innerHTML = ''
  resetPersistenceForTests()
  resetChartHandoffRegistryForTests()
})

describe('Real Interactive DOM Convergence Tests (happy-dom + React 18)', () => {
  it('commits true JS numbers from TextField(variant="number") while preserving intermediate decimal typing', () => {
    const committed: unknown[] = []
    function Harness() {
      const [val, setVal] = useState<unknown>(10)
      return (
        <DshTextFieldView
          props={{
            label: 'Quota',
            variant: 'number',
            value: val,
            setValue: (next) => {
              committed.push(next)
              setVal(next)
            },
          }}
        />
      )
    }

    const { container } = mount(<Harness />)
    const input = container.querySelector('input')!
    expect(input.type).toBe('text')
    expect(input.getAttribute('inputmode')).toBe('decimal')
    expect(input.value).toBe('10')

    act(() => {
      input.focus()
      setNativeInputValue(input, '1.')
    })
    expect(input.value).toBe('1.')
    expect(committed[committed.length - 1]).toBe(1)

    act(() => {
      setNativeInputValue(input, '1.05')
    })
    expect(committed[committed.length - 1]).toBe(1.05)
    expect(typeof committed[committed.length - 1]).toBe('number')

    act(() => {
      setNativeInputValue(input, 'abc')
    })
    expect(committed[committed.length - 1]).toBe('abc')
  })

  it('enforces LIFO Escape stack for nested Modal + Select Portal popover', () => {
    const onCloseModal = vi.fn()
    const { container } = mount(
      <DshModal open title="Deploy Config" closeLabel="Close" onClose={onCloseModal}>
        <DshSelectView
          props={{
            label: 'Cluster',
            searchable: true,
            value: 'hz',
            options: [
              { value: 'hz', label: 'Hangzhou' },
              { value: 'sh', label: 'Shanghai' },
            ],
          }}
        />
      </DshModal>,
    )

    expect(
      container.querySelector('[role="dialog"]') || document.querySelector('[role="dialog"]'),
    ).not.toBeNull()
    const trigger = document.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement
    expect(trigger).not.toBeNull()

    act(() => {
      trigger.click()
    })
    expect(document.querySelector('[role="listbox"]')).not.toBeNull()

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(onCloseModal).not.toHaveBeenCalled()

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onCloseModal).toHaveBeenCalledTimes(1)
  })

  it('keeps null/dash rows pinned last on both desc and asc clicks and supports live search in TableWidget', () => {
    const rows = [
      { id: 'gateway-hz', qps: 1200 },
      { id: 'search-neg', qps: -45 },
      { id: 'billing-core', qps: '-' },
      { id: 'audit-empty', qps: null },
    ]
    const { container } = mount(
      <TableWidget
        rows={rows}
        searchable
        columns={[
          { key: 'id', label: 'Service', sortable: true },
          { key: 'qps', label: 'QPS', sortable: true },
        ]}
      />,
    )

    const headers = Array.from(container.querySelectorAll('th'))
    const qpsTh = headers.find((th) => th.textContent?.includes('QPS'))!
    expect(qpsTh).toBeDefined()

    const readOrder = () =>
      Array.from(container.querySelectorAll('tbody tr')).map(
        (tr) => tr.querySelector('td')?.textContent?.trim() ?? '',
      )

    act(() => {
      qpsTh.click()
    })
    const firstSort = readOrder()
    expect(firstSort.slice(2)).toEqual(['billing-core', 'audit-empty'])

    act(() => {
      qpsTh.click()
    })
    const secondSort = readOrder()
    expect(secondSort.slice(2)).toEqual(['billing-core', 'audit-empty'])
    expect(secondSort[0]).not.toBe(firstSort[0])

    const search = container.querySelector('input') as HTMLInputElement
    expect(search).not.toBeNull()
    act(() => {
      setNativeInputValue(search, 'gateway')
    })
    expect(readOrder()).toEqual(['gateway-hz'])
  })

  it('preserves pending ask drafts across session switch and clears them only when the same session settles', async () => {
    await Promise.all([loadRuntimeChunk(), loadStreamingChunk()])
    const makeAskSnapshot = (callId: string, surfaceId: string): ChatTargetSnapshot => ({
      nodes: new Map([
        [
          callId,
          {
            id: callId,
            kind: 'tool-call',
            anchorSeq: 1,
            data: {
              root: {
                callId,
                name: 'a2ui_ask',
                phase: 'start',
                args: {
                  text: (k: string) =>
                    k === 'ui'
                      ? `surface("${surfaceId}")\nroot = Text("Ask")`
                      : k === 'title'
                        ? 'Confirm'
                        : undefined,
                },
              },
            },
          },
        ],
      ]),
    })

    const emptySnap: ChatTargetSnapshot = { nodes: new Map() }
    const makeStore = (initial: ChatTargetSnapshot) => {
      const listeners = new Set<() => void>()
      let current = initial
      return {
        subscribe: (l: () => void) => {
          listeners.add(l)
          return () => {
            listeners.delete(l)
          }
        },
        getSnapshot: () => current,
        set: (next: ChatTargetSnapshot) => {
          current = next
          act(() => {
            for (const l of listeners) l()
          })
        },
      }
    }
    const storeA = makeStore(makeAskSnapshot('ask-1', 'surf-a'))
    const storeB = makeStore(emptySnap)

    saveSurfaceDraft('sess-a::ask::ask-1', 'surf-a', 'fp-1', { note: 'unfinished draft' })
    const mounted = mount(
      <A2uiAskDockView sessionId="sess-a" chatStore={storeA} submitAskAnswer={async () => true} />,
    )

    mounted.rerender(
      <A2uiAskDockView sessionId="sess-b" chatStore={storeB} submitAskAnswer={async () => true} />,
    )
    expect(loadSurfaceDraft('sess-a::ask::ask-1', 'surf-a', 'fp-1')).toEqual({
      note: 'unfinished draft',
    })

    mounted.rerender(
      <A2uiAskDockView sessionId="sess-a" chatStore={storeA} submitAskAnswer={async () => true} />,
    )
    expect(loadSurfaceDraft('sess-a::ask::ask-1', 'surf-a', 'fp-1')).toEqual({
      note: 'unfinished draft',
    })

    storeA.set(emptySnap)
    expect(loadSurfaceDraft('sess-a::ask::ask-1', 'surf-a', 'fp-1')).toBeNull()
  })

  it('routes relative paths to host openFile and absolute paths to openWorkspaceFile in A2uiToolView', async () => {
    await loadRuntimeChunk()
    const openFile = vi.fn()
    const openWorkspaceFile = vi.fn()
    const sessions = new SurfaceSessions()
    const messages = sessions.compile(
      'dom-file-route',
      'surface("s-file")\nroot = Column([Code("const x = 1", filePath="src/app.ts", line=42), Code("const y = 2", filePath="/workspace/src/abs.ts", line=7)])',
    )

    const { container } = mount(
      <A2uiToolView
        callId="call-file"
        toolName="a2ui_render"
        phase="result"
        sessionId="sess-file"
        openFile={openFile}
        openWorkspaceFile={openWorkspaceFile}
        block={{
          callId: 'call-file',
          meta: {
            kind: 'dsh-a2ui',
            version: 1,
            surfaceIds: ['s-file'],
            placement: 'inline',
            messages,
          },
        }}
      />,
    )

    const buttons = Array.from(container.querySelectorAll('button'))
    const relBtn = buttons.find((b) => b.textContent?.includes('app.ts'))
    const absBtn = buttons.find((b) => b.textContent?.includes('abs.ts'))
    expect(relBtn).toBeDefined()
    expect(absBtn).toBeDefined()

    act(() => {
      relBtn!.click()
    })
    expect(openFile).toHaveBeenCalledWith('src/app.ts', { line: 42 })
    expect(openWorkspaceFile).not.toHaveBeenCalled()

    act(() => {
      absBtn!.click()
    })
    expect(openWorkspaceFile).toHaveBeenCalledWith('/workspace/src/abs.ts', 7)
  })

  it('routes relative paths to host openFile and absolute paths to openWorkspaceFile in A2uiTurnTailView', async () => {
    await loadRuntimeChunk()
    const openFile = vi.fn()
    const openWorkspaceFile = vi.fn()
    const sessions = new SurfaceSessions()
    const messages = sessions.compile(
      'dom-tail-file-route',
      'surface("s-tail-file")\nroot = Column([Code("const x = 1", filePath="src/app.ts", line=42), Code("const y = 2", filePath="/workspace/src/abs.ts", line=7)])',
    )
    const snapshot: ChatTargetSnapshot = {
      nodes: new Map([
        [
          'a2ui:call-tail-file',
          {
            kind: A2UI_SURFACE_NODE_KIND,
            id: 'call-tail-file',
            anchorSeq: 11,
            location: { turn: { turn: 1, status: 'closed' } },
            data: {
              callId: 'call-tail-file',
              turn: 1,
              seq: 11,
              title: 'Files',
              placement: 'answer',
              surfaceIds: ['s-tail-file'],
              messages,
            },
          },
        ],
      ]),
    }
    const chatStore: ChatExternalStore = {
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
    }

    const { container } = mount(
      <A2uiTurnTailView
        turn={{ turn: 1, status: 'closed' }}
        seq={10}
        sessionId="sess-tail-file"
        chatStore={chatStore}
        openFile={openFile}
        openWorkspaceFile={openWorkspaceFile}
      />,
    )

    const buttons = Array.from(container.querySelectorAll('button'))
    const relBtn = buttons.find((b) => b.textContent?.includes('app.ts'))
    const absBtn = buttons.find((b) => b.textContent?.includes('abs.ts'))
    expect(relBtn).toBeDefined()
    expect(absBtn).toBeDefined()

    act(() => {
      relBtn!.click()
    })
    expect(openFile).toHaveBeenCalledWith('src/app.ts', { line: 42 })
    expect(openWorkspaceFile).not.toHaveBeenCalled()

    act(() => {
      absBtn!.click()
    })
    expect(openWorkspaceFile).toHaveBeenCalledWith('/workspace/src/abs.ts', 7)
  })

  it('preserves user dataZoom window and legend selection across Dark/Light ECharts theme switches', () => {
    const applied: Array<{ dark: boolean | undefined; option: Record<string, unknown> }> = []
    const mockChunk = {
      initChartInstance: (_el: HTMLElement, dark?: boolean) => ({
        on: () => {},
        resize: () => {},
        dispose: () => {},
        getDataURL: () => '',
        getOption: () => ({
          dataZoom: [{ start: 20, end: 65 }],
          legend: [{ selected: { A: true, B: false } }],
        }),
        setOption: (opt: Record<string, unknown>) => {
          applied.push({ dark, option: opt })
        },
      }),
    }
    const stableData = [{ d: 'Mon', A: 1, B: 2 }]

    function ChartHarness({ dark }: { dark: boolean }) {
      const hostRef = useRef<HTMLDivElement | null>(null)
      useEChartsMount({
        hostRef,
        chunk: mockChunk as never,
        option: {
          legend: { data: ['A', 'B'] },
          dataZoom: [{ type: 'slider', start: 0, end: 100 }],
          series: [],
        },
        dark,
        chartKind: 'line',
        dataIdentity: stableData,
        onPointClick: () => {},
        onContainerWidth: () => {},
      })
      return (
        <div
          ref={(el) => {
            hostRef.current = el
            if (el) {
              Object.defineProperty(el, 'clientWidth', { configurable: true, value: 480 })
              Object.defineProperty(el, 'clientHeight', { configurable: true, value: 260 })
            }
          }}
        />
      )
    }

    const mounted = mount(<ChartHarness dark />)
    expect(applied).toHaveLength(1)
    expect(applied[0]?.dark).toBe(true)
    expect(applied[0]!.option.animation).toBeUndefined()

    mounted.rerender(<ChartHarness dark={false} />)
    expect(applied).toHaveLength(2)
    expect(applied[1]?.dark).toBe(false)
    expect(applied[1]!.option.animation).toBe(false)
    expect(
      (applied[1]!.option.dataZoom as Array<{ start?: number; end?: number }>)[0],
    ).toMatchObject({ start: 20, end: 65 })
    expect((applied[1]!.option.legend as { selected?: Record<string, boolean> }).selected).toEqual({
      A: true,
      B: false,
    })
  })

  it('enforces DOMParser strict tag/attribute allowlist for static SVG images', () => {
    expect(typeof DOMParser).toBe('function')
    expect(
      isSafeStaticSvgImage(
        '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" aria-label="Chart data: 2026 Q3, file: report.csv" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0%" stop-color="#3b82f6"/></linearGradient><filter id="f"><feComponentTransfer><feFuncA type="linear" slope="0.5"/></feComponentTransfer></filter></defs><rect width="10" height="10" fill="url(#g)" filter="url(#f)"/></svg>',
      ),
    ).toBe(true)
    expect(
      isSafeStaticSvgImage(
        '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>xss</div></foreignObject></svg>',
      ),
    ).toBe(false)
    expect(
      isSafeStaticSvgImage('<svg xmlns="http://www.w3.org/2000/svg"><cursor href="#x"/></svg>'),
    ).toBe(false)
    expect(
      isSafeStaticSvgImage(
        '<svg xmlns="http://www.w3.org/2000/svg"><audio src="https://evil.test/a.mp3"/></svg>',
      ),
    ).toBe(false)
  })

  it('assigns unique reload-safe dsh-a2ui-* custom element definitions to all catalog components', () => {
    const tags = new Set<string>()
    for (const comp of DSH_REACT_COMPONENTS) {
      const rec = comp as unknown as { tagName?: unknown; element?: unknown }
      expect(typeof rec.tagName).toBe('string')
      expect(String(rec.tagName)).toMatch(/^dsh-a2ui-[a-z0-9-]+$/)
      expect(typeof rec.element).toBe('function')
      tags.add(String(rec.tagName))
    }
    expect(tags.size).toBe(DSH_REACT_COMPONENTS.length)
  })

  it('renders weather_week surface without collision when a2ui-react-card and dsh-a2ui-card are pre-registered', () => {
    if (!customElements.get('a2ui-react-card')) {
      customElements.define('a2ui-react-card', class ForeignPluginCard extends HTMLElement {})
    }
    if (!customElements.get('dsh-a2ui-card')) {
      customElements.define(
        'dsh-a2ui-card',
        class PriorBundleCard extends HTMLElement {
          connectedCallback(): void {
            this.style.display = 'contents'
          }
        },
      )
    }
    delete (globalThis as Record<string, unknown>).__dshA2uiHostElements__

    const sessions = new SurfaceSessions()
    const messages = sessions.compile(
      'dom-weather-collision',
      [
        'surface("weather_week")',
        'root = Card(Column([Text("未来一周天气", variant="h3"), Row([Stat("今日气温", "24°C"), Badge("晴转多云", tone="info")]), Text("未来7天以晴到多云为主，昼夜温差较大。")]))',
      ].join('\n'),
    )
    expect(messages.length).toBeGreaterThan(0)

    const { container } = mount(<SurfaceGroupView messages={messages} />)
    expect(container.textContent).toContain('未来一周天气')
    expect(container.textContent).toContain('24°C')
    expect(container.textContent).toContain('晴转多云')
    expect(container.textContent).not.toContain('collision')
    expect(container.textContent).not.toContain('渲染失败')

    expect(container.querySelector('dsh-a2ui-card')).not.toBeNull()
    const colHost = container.querySelector('dsh-a2ui-column') as HTMLElement | null
    expect(colHost).not.toBeNull()
    expect(colHost?.style.display).toBe('contents')
    expect(resolveDshHostElement('dsh-a2ui-card')).toBe(customElements.get('dsh-a2ui-card'))
  })

  it('sorts boolean columns cleanly and preserves Table selection across unrelated title updates', () => {
    const rows = [
      { id: '1', name: 'Alpha', active: false },
      { id: '2', name: 'Beta', active: true },
      { id: '3', name: 'Gamma', active: false },
    ]
    const cols = [
      { key: 'name', label: 'Name' },
      { key: 'active', label: 'Active' },
    ]
    const { container, rerender } = mount(
      <TableWidget title="v1" rows={rows} columns={cols} selectable={true} />,
    )

    const rowChecks = container.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]')
    expect(rowChecks.length).toBe(3)
    act(() => {
      rowChecks[0]?.click()
    })
    expect(
      container.querySelectorAll('tbody tr.a2ui_trSelected, tbody tr[class*="trSelected"]').length,
    ).toBe(1)

    rerender(<TableWidget title="v2" rows={[...rows]} columns={cols} selectable={true} />)
    expect(container.querySelectorAll('tbody tr[class*="trSelected"]').length).toBe(1)

    const activeTh = Array.from(container.querySelectorAll('th')).find((th) =>
      th.textContent?.includes('Active'),
    )
    expect(activeTh).toBeTruthy()
    act(() => {
      activeTh?.click()
    })
    const firstOrder = Array.from(container.querySelectorAll('tbody tr')).map(
      (tr) => tr.querySelectorAll('td')[1]?.textContent,
    )
    act(() => {
      activeTh?.click()
    })
    const secondOrder = Array.from(container.querySelectorAll('tbody tr')).map(
      (tr) => tr.querySelectorAll('td')[1]?.textContent,
    )
    expect(firstOrder).not.toEqual(secondOrder)
  })

  it('skips tabindex=-1 buttons inside DshModal focus trap on Tab', () => {
    const { rerender } = mount(
      <DshModal open={true} title="Trap Test" closeLabel="Close" onClose={() => {}}>
        <button type="button" id="first-btn">
          First
        </button>
        <button type="button" id="skip-btn" tabIndex={-1}>
          Skipped
        </button>
      </DshModal>,
    )
    const firstBtn = document.getElementById('first-btn') as HTMLButtonElement | null
    const skipBtn = document.getElementById('skip-btn') as HTMLButtonElement | null
    expect(firstBtn).not.toBeNull()
    expect(skipBtn).not.toBeNull()
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement | null
    expect(dialog).not.toBeNull()
    act(() => {
      firstBtn?.focus()
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    })
    expect(document.activeElement).not.toBe(skipBtn)
    rerender(
      <DshModal open={false} title="Trap Test" closeLabel="Close" onClose={() => {}}>
        <div />
      </DshModal>,
    )
  })

  it('supports RangeSlider high-range adjustment, KvEditor reveal/duplicate warning, Rating half-step keyboard, ImageCompare fallback, CheckCard first-click, MultiSelect create option, and Table negated badges/bar scaling', () => {
    const sessions = new SurfaceSessions()
    const messages = sessions.compile(
      'dom-audit-v056',
      [
        'surface("dom_audit")',
        '$/range_s = 88',
        '$/range_e = 90',
        '$/kv = [{"key": "API_TOKEN", "value": "sk-secret-42", "secret": true}, {"key": "API_TOKEN", "value": "dup-val"}]',
        '$/rating = 3.5',
        '$/tags = ["core"]',
        '$/card_pick = []',
        'tbl = Table(title="T", selectable=true, searchable=true, columns=[{"key":"svc","label":"Svc"},{"key":"st","label":"St","format":"badge"},{"key":"cpu","label":"CPU","format":"bar"}], rows=[{"svc":"A","st":"无异常","cpu":"42%"},{"svc":"B","st":"0 failed","cpu":"80%"}])',
        'rng = RangeSlider(label="R", min=0, max=100, start=$/range_s, end=$/range_e)',
        'kv = KvEditor(title="Env", items=$/kv)',
        'rat = Rating(label="Score", max=5, allowHalf=true, value=$/rating)',
        'cmp = ImageCompare(beforeUrl="https://example.com/b.png", afterUrl="https://example.com/a.png", beforeLabel="Before", afterLabel="After")',
        'chk = CheckCard(label="Plan", options=[{"value":"pro","title":"Pro"}], value=$/card_pick)',
        'ms = MultiSelect(label="Tags", allowCreate=true, options=[{"value":"core","label":"Core"}], value=$/tags)',
        'root = Column([tbl, rng, kv, rat, cmp, chk, ms])',
      ].join('\n'),
    )
    const { container } = mount(<SurfaceGroupView messages={messages} sessionId="dom-audit-v056" />)

    const badges = Array.from(container.querySelectorAll('[data-a2ui-badge-tone]'))
    expect(badges.map((b) => b.getAttribute('data-a2ui-badge-tone'))).toEqual([
      'success',
      'success',
    ])

    const barFills = Array.from(container.querySelectorAll<HTMLElement>('[class*="tableBarFill"]'))
    expect(barFills[0]?.style.width).toBe('42.0%')
    expect(barFills[1]?.style.width).toBe('80.0%')

    const rangeInputs = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="range"][class*="rangeInput"]'),
    )
    expect(rangeInputs).toHaveLength(2)
    act(() => {
      setNativeInputValue(rangeInputs[1]!, '96')
    })
    expect(rangeInputs[1]?.value).toBe('96')

    const revealBtn = container.querySelector<HTMLButtonElement>('[class*="kvEditorRevealBtn"]')
    expect(revealBtn).not.toBeNull()
    const secretInput = revealBtn?.parentElement?.querySelector<HTMLInputElement>('input')
    expect(secretInput?.type).toBe('password')
    act(() => {
      revealBtn?.click()
    })
    expect(secretInput?.type).toBe('text')
    expect(container.textContent).toMatch(/重复键|Duplicate/i)

    const starRadio = container.querySelector<HTMLButtonElement>(
      '[role="radiogroup"] [role="radio"][aria-checked="true"]',
    )
    expect(starRadio).not.toBeNull()
    act(() => {
      starRadio?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(container.textContent).toContain('4 / 5')

    const cmpImg = container.querySelector<HTMLImageElement>('[data-a2ui-imagecompare] img')
    expect(cmpImg).not.toBeNull()
    act(() => {
      cmpImg?.dispatchEvent(new Event('error'))
    })
    expect(container.querySelector('[class*="imageCompareFallback"]')).not.toBeNull()

    const checkCardBtn = container.querySelector<HTMLButtonElement>('[class*="checkCardItem"]')
    expect(checkCardBtn).not.toBeNull()
    act(() => {
      checkCardBtn?.click()
    })
    expect(checkCardBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(checkCardBtn?.getAttribute('data-checked')).toBe('true')

    const msTrigger = container.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]')
    expect(msTrigger).not.toBeNull()
    act(() => {
      msTrigger?.click()
    })
    const searchInput = document.body.querySelector<HTMLInputElement>(
      '[class*="selectPopover"] input, [data-a2ui-select-popover] input',
    )
    expect(searchInput).not.toBeNull()
    act(() => {
      setNativeInputValue(searchInput!, 'edge-tag')
    })
    const createOpt = Array.from(document.body.querySelectorAll('[role="option"]')).find((el) =>
      (el.textContent || '').includes('edge-tag'),
    ) as HTMLElement | undefined
    expect(createOpt).toBeTruthy()
    act(() => {
      createOpt?.click()
    })
    expect(container.textContent).toContain('edge-tag')
  })

  it('flushes pending debounced drafts from an editable session when switching to a readOnly session on the same SurfaceGroupView', () => {
    const sessions = new SurfaceSessions()
    const messagesA = sessions.compile(
      'dom-flush-a',
      'surface("s-draft")\n$/note = "initial"\nroot = Card(TextField(label="Note", value=$/note))',
    )
    const messagesB = sessions.compile('dom-flush-b', 'surface("s-other")\nroot = Text("ReadOnly")')
    const fpA = computeMessagesFingerprint(messagesA)

    const mounted = mount(
      <SurfaceGroupView messages={messagesA} sessionId="sess-edit-a" readOnly={false} />,
    )
    const input = mounted.container.querySelector<HTMLInputElement>('input')
    expect(input).not.toBeNull()

    act(() => {
      setNativeInputValue(input!, 'first-sync-save')
    })
    act(() => {
      setNativeInputValue(input!, 'second-debounced-save')
    })

    mounted.rerender(
      <SurfaceGroupView messages={messagesB} sessionId="sess-ro-b" readOnly={true} />,
    )
    expect(loadSurfaceDraft('sess-edit-a', 's-draft', fpA)).toEqual({
      note: 'second-debounced-save',
    })
  })

  it('keeps loadSurfaceDraft a pure read with zero localStorage writes even on non-tail cache hits', () => {
    saveSurfaceDraft('sess-pure', 's1', 'fp1', { v: 1 })
    saveSurfaceDraft('sess-pure', 's2', 'fp1', { v: 2 })
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem')
    try {
      expect(loadSurfaceDraft('sess-pure', 's1', 'fp1')).toEqual({ v: 1 })
      expect(loadSurfaceDraft('sess-pure', 's2', 'fp1')).toEqual({ v: 2 })
      expect(setItemSpy).not.toHaveBeenCalled()
    } finally {
      setItemSpy.mockRestore()
    }
  })

  it('keeps placement="answer" charts mounted across tool/result until turn/end, handles same-turn supersede, and skips historical re-renders', async () => {
    await Promise.all([loadRuntimeChunk(), loadStreamingChunk()])
    const sessions = new SurfaceSessions()
    const ui1 = [
      'surface("dash")',
      '$/rows = [{"k":"A","v":10},{"k":"B","v":20}]',
      'root = Card(Column([Text("Metrics"), Chart("bar", $/rows, xField="k", yField="v")]))',
    ].join('\n')
    const ui2 = [
      'surface("dash", update=true)',
      '$/rows = [{"k":"A","v":15},{"k":"B","v":30}]',
    ].join('\n')
    const messages1 = sessions.compile('sess-answer-handoff', ui1)
    const messages2 = sessions.compile('sess-answer-handoff', ui2)

    const listeners = new Set<() => void>()
    let snapshot: ChatTargetSnapshot = {
      nodes: new Map([
        [
          'call-1',
          {
            kind: 'tool-call',
            id: 'call-1',
            anchorSeq: 10,
            location: { turn: { turn: 1, status: 'open' } },
            data: { root: { callId: 'call-1', name: 'a2ui_render', phase: 'start' } },
          },
        ],
      ]),
    }
    const chatStore: ChatExternalStore & { set: (next: ChatTargetSnapshot) => void } = {
      subscribe: (listener) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      getSnapshot: () => snapshot,
      set: (next) => {
        snapshot = next
        act(() => {
          for (const listener of listeners) listener()
        })
      },
    }

    const args1 = {
      text: (k: string) =>
        k === 'ui' ? ui1 : k === 'title' ? 'Metrics' : k === 'placement' ? 'answer' : undefined,
    }
    const meta1 = {
      kind: 'dsh-a2ui',
      version: 1,
      title: 'Metrics',
      placement: 'answer',
      surfaceIds: ['dash'],
      messages: messages1,
    }

    let toolRenders = 0
    const onToolRender = () => {
      toolRenders += 1
    }

    const mounted = mount(
      <div>
        <Profiler id="tool-1" onRender={onToolRender}>
          <A2uiToolView
            callId="call-1"
            toolName="a2ui_render"
            phase="start"
            sessionId="sess-answer-handoff"
            chatStore={chatStore}
            block={{ callId: 'call-1', args: args1 }}
          />
        </Profiler>
        <A2uiTurnTailView
          turn={{ turn: 1 }}
          seq={10}
          sessionId="sess-answer-handoff"
          chatStore={chatStore}
        />
      </div>,
    )

    expect(
      mounted.container.querySelector('[data-tool="a2ui_render"]')?.getAttribute('data-state'),
    ).toBe('streaming')
    expect(mounted.container.querySelectorAll('[data-a2ui-chart="bar"]')).toHaveLength(1)
    expect(mounted.container.querySelector('[data-a2ui-turn-tail]')).toBeNull()

    chatStore.set({
      nodes: new Map([
        [
          'call-1',
          {
            kind: 'tool-call',
            id: 'call-1',
            anchorSeq: 10,
            location: { turn: { turn: 1, status: 'open' } },
            data: { root: { callId: 'call-1', name: 'a2ui_render', phase: 'result' } },
          },
        ],
        [
          'a2ui:call-1',
          {
            kind: A2UI_SURFACE_NODE_KIND,
            id: 'call-1',
            anchorSeq: 11,
            location: { turn: { turn: 1, status: 'open' } },
            data: {
              callId: 'call-1',
              turn: 1,
              seq: 11,
              title: 'Metrics',
              placement: 'answer',
              surfaceIds: ['dash'],
              messages: messages1,
            },
          },
        ],
      ]),
    })

    mounted.rerender(
      <div>
        <Profiler id="tool-1" onRender={onToolRender}>
          <A2uiToolView
            callId="call-1"
            toolName="a2ui_render"
            phase="result"
            sessionId="sess-answer-handoff"
            chatStore={chatStore}
            block={{ callId: 'call-1', args: args1, isError: false, meta: meta1 }}
          />
        </Profiler>
        <A2uiTurnTailView
          turn={{ turn: 1 }}
          seq={10}
          sessionId="sess-answer-handoff"
          chatStore={chatStore}
        />
      </div>,
    )

    const toolElResultOpen = mounted.container.querySelector('[data-tool="a2ui_render"]')
    expect(toolElResultOpen?.getAttribute('data-state')).toBe('live-settled')
    expect(toolElResultOpen?.querySelector('[data-a2ui-chart="bar"]')).not.toBeNull()
    expect(mounted.container.querySelector('[data-a2ui-turn-tail]')).toBeNull()
    expect(mounted.container.querySelectorAll('[data-a2ui-chart="bar"]')).toHaveLength(1)

    const closedTurn1Nodes: Array<
      readonly [
        string,
        {
          readonly kind: string
          readonly id?: string
          readonly anchorSeq: number
          readonly location?: {
            readonly turn?: { readonly turn?: number; readonly status?: string }
          }
          readonly data: unknown
        },
      ]
    > = [
      [
        'call-1',
        {
          kind: 'tool-call',
          id: 'call-1',
          anchorSeq: 10,
          location: { turn: { turn: 1, status: 'closed' } },
          data: { root: { callId: 'call-1', name: 'a2ui_render', phase: 'result' } },
        },
      ],
      [
        'a2ui:call-1',
        {
          kind: A2UI_SURFACE_NODE_KIND,
          id: 'call-1',
          anchorSeq: 11,
          location: { turn: { turn: 1, status: 'closed' } },
          data: {
            callId: 'call-1',
            turn: 1,
            seq: 11,
            title: 'Metrics',
            placement: 'answer',
            surfaceIds: ['dash'],
            messages: messages1,
          },
        },
      ],
    ]

    chatStore.set({
      nodes: new Map(closedTurn1Nodes),
    })

    const toolElClosed = mounted.container.querySelector('[data-tool="a2ui_render"]')
    expect(toolElClosed?.getAttribute('data-state')).toBe('ok')
    expect(toolElClosed?.querySelector('[data-a2ui-chart="bar"]')).toBeNull()
    const tailEl = mounted.container.querySelector('[data-a2ui-turn-tail="1"]')
    expect(tailEl).not.toBeNull()
    expect(tailEl?.querySelector('[data-a2ui-chart="bar"]')).not.toBeNull()
    expect(mounted.container.querySelectorAll('[data-a2ui-chart="bar"]')).toHaveLength(1)

    const rendersAtClose = toolRenders
    chatStore.set({
      nodes: new Map([
        ...closedTurn1Nodes,
        [
          'call-turn2',
          {
            kind: 'tool-call',
            id: 'call-turn2',
            anchorSeq: 20,
            location: { turn: { turn: 2, status: 'open' } },
            data: { root: { callId: 'call-turn2', name: 'read_file', phase: 'start' } },
          },
        ],
      ]),
    })
    chatStore.set({
      nodes: new Map([
        ...closedTurn1Nodes,
        [
          'call-turn2',
          {
            kind: 'tool-call',
            id: 'call-turn2',
            anchorSeq: 20,
            location: { turn: { turn: 2, status: 'closed' } },
            data: { root: { callId: 'call-turn2', name: 'read_file', phase: 'result' } },
          },
        ],
      ]),
    })
    expect(toolRenders).toBe(rendersAtClose)

    const supersedeSnap: ChatTargetSnapshot = {
      nodes: new Map([
        [
          'call-s1',
          {
            kind: 'tool-call',
            id: 'call-s1',
            anchorSeq: 30,
            location: { turn: { turn: 3, status: 'open' } },
            data: { root: { callId: 'call-s1', name: 'a2ui_render', phase: 'result' } },
          },
        ],
        [
          'a2ui:call-s1',
          {
            kind: A2UI_SURFACE_NODE_KIND,
            id: 'call-s1',
            anchorSeq: 31,
            location: { turn: { turn: 3, status: 'open' } },
            data: {
              callId: 'call-s1',
              turn: 3,
              seq: 31,
              title: 'Metrics',
              placement: 'answer',
              surfaceIds: ['dash'],
              messages: messages1,
            },
          },
        ],
        [
          'call-s2',
          {
            kind: 'tool-call',
            id: 'call-s2',
            anchorSeq: 32,
            location: { turn: { turn: 3, status: 'open' } },
            data: { root: { callId: 'call-s2', name: 'a2ui_render', phase: 'result' } },
          },
        ],
        [
          'a2ui:call-s2',
          {
            kind: A2UI_SURFACE_NODE_KIND,
            id: 'call-s2',
            anchorSeq: 33,
            location: { turn: { turn: 3, status: 'open' } },
            data: {
              callId: 'call-s2',
              turn: 3,
              seq: 33,
              title: 'Metrics Updated',
              placement: 'answer',
              surfaceIds: ['dash'],
              messages: messages2,
            },
          },
        ],
      ]),
    }
    const supersedeStore: ChatExternalStore = {
      subscribe: () => () => {},
      getSnapshot: () => supersedeSnap,
    }
    const supMounted = mount(
      <div>
        <A2uiToolView
          callId="call-s1"
          toolName="a2ui_render"
          phase="result"
          sessionId="sess-answer-handoff"
          chatStore={supersedeStore}
          block={{ callId: 'call-s1', args: args1, isError: false, meta: meta1 }}
        />
        <A2uiToolView
          callId="call-s2"
          toolName="a2ui_render"
          phase="result"
          sessionId="sess-answer-handoff"
          chatStore={supersedeStore}
          block={{
            callId: 'call-s2',
            args: {
              text: (k: string) =>
                k === 'ui'
                  ? ui2
                  : k === 'title'
                    ? 'Metrics Updated'
                    : k === 'placement'
                      ? 'answer'
                      : undefined,
            },
            isError: false,
            meta: {
              kind: 'dsh-a2ui',
              version: 1,
              title: 'Metrics Updated',
              placement: 'answer',
              surfaceIds: ['dash'],
              messages: messages2,
            },
          }}
        />
      </div>,
    )
    const toolNodes = supMounted.container.querySelectorAll('[data-tool="a2ui_render"]')
    expect(toolNodes).toHaveLength(2)
    expect(toolNodes[0]?.getAttribute('data-state')).toBe('ok')
    expect(toolNodes[1]?.getAttribute('data-state')).toBe('live-settled')
    expect(supMounted.container.querySelectorAll('[data-a2ui-chart="bar"]')).toHaveLength(1)
  })

  it('preserves SurfaceModel instance and generation when SurfaceSessionStore reconciles semantically identical streamed and coalesced messages', () => {
    const program = [
      'surface("dash")',
      '$/rows = [{"k":"A","v":10},{"k":"B","v":20}]',
      'root = Card(Column([Text("T"), Chart("bar", $/rows, xField="k", yField="v")]))',
      '$/subtitle = "Ready"',
    ].join('\n')
    const streamSession = new StreamingExpressSession()
    const splitAt = program.indexOf('$/subtitle')
    streamSession.advance(program.slice(0, splitAt), false)
    const streamed = streamSession.advance(program, true)
    expect(streamed.error).toBeNull()
    expect(streamed.messages.length).toBeGreaterThan(1)

    const sessions = new SurfaceSessions()
    const coalesced = sessions.compile('sess-eq', program)
    expect(coalesced).toHaveLength(1)

    const store = new SurfaceSessionStore()
    store.reconcile(streamed.messages, {
      streaming: true,
      readOnly: true,
      sessionId: 'sess-eq',
      fingerprint: '',
      visibleSurfaceIds: undefined,
      onAction: undefined,
    })
    const surfaceBefore = store.getSurfaces()[0]
    expect(surfaceBefore).toBeDefined()
    expect(store.generation).toBe(0)

    store.reconcile(coalesced, {
      streaming: false,
      readOnly: false,
      sessionId: 'sess-eq',
      fingerprint: computeMessagesFingerprint(coalesced),
      visibleSurfaceIds: undefined,
      onAction: undefined,
    })
    const surfacesAfter = store.getSurfaces()
    expect(surfacesAfter).toHaveLength(1)
    expect(surfacesAfter[0]).toBe(surfaceBefore)
    expect(store.generation).toBe(0)

    const updatedProgram = [
      'surface("dash")',
      '$/rows = [{"k":"A","v":99},{"k":"B","v":20}]',
      'root = Card(Column([Text("T2"), Chart("bar", $/rows, xField="k", yField="v")]))',
    ].join('\n')
    const updatedMessages = new SurfaceSessions().compile('sess-eq-2', updatedProgram)
    store.reconcile(updatedMessages, {
      streaming: false,
      readOnly: false,
      sessionId: 'sess-eq',
      fingerprint: computeMessagesFingerprint(updatedMessages),
      visibleSurfaceIds: undefined,
      onAction: undefined,
    })
    expect(store.generation).toBe(1)
    expect(store.getSurfaces()[0]?.dataModel.get('/rows')).toEqual([
      { k: 'A', v: 99 },
      { k: 'B', v: 20 },
    ])
  })

  it('suppresses entrance animation and preserves interactive state across preview -> settled ECharts handoff including width sync', () => {
    const applied: Array<{ role: string; option: Record<string, unknown> }> = []
    const makeMockChunk = (role: string, interactiveOnGetOption: boolean) => ({
      initChartInstance: () => ({
        on: () => {},
        resize: () => {},
        dispose: () => {},
        getDataURL: () => '',
        getOption: () =>
          interactiveOnGetOption
            ? {
                dataZoom: [{ start: 20, end: 65 }],
                legend: [{ selected: { A: true, B: false } }],
              }
            : {},
        setOption: (opt: Record<string, unknown>) => {
          applied.push({ role, option: opt })
        },
      }),
    })

    const dataA = [{ k: 'A', v: 1 }]
    const dataB = [{ k: 'B', v: 2 }]

    function HandoffHarness({
      handoffRole,
      handoffKey,
      data,
      interactiveGetOption,
      chartKind = 'bar',
      mounted = true,
    }: {
      handoffRole: 'preview' | 'settled'
      handoffKey: string
      data: unknown
      interactiveGetOption: boolean
      chartKind?: string
      mounted?: boolean
    }) {
      const hostRef = useRef<HTMLDivElement | null>(null)
      const [width, setWidth] = useState<number | undefined>(undefined)
      const chunk = useMemo(
        () => makeMockChunk(handoffRole, interactiveGetOption),
        [handoffRole, interactiveGetOption],
      )
      const option = useMemo(
        () => ({
          legend: { data: ['A', 'B'] },
          dataZoom: [{ type: 'slider', start: 0, end: 100 }],
          series: [{ type: chartKind, data, label: { width } }],
        }),
        [chartKind, data, width],
      )
      useEChartsMount({
        hostRef,
        chunk: chunk as never,
        option,
        dark: true,
        mounted,
        chartKind,
        dataIdentity: data,
        handoffKey,
        handoffRole,
        onPointClick: () => {},
        onContainerWidth: (w) => {
          setWidth((prev) => (prev === undefined ? w : prev))
        },
      })
      return (
        <div
          ref={(el) => {
            hostRef.current = el
            if (el) {
              Object.defineProperty(el, 'clientWidth', { configurable: true, value: 480 })
              Object.defineProperty(el, 'clientHeight', { configurable: true, value: 260 })
            }
          }}
        />
      )
    }

    const preview = mount(
      <HandoffHarness
        handoffRole="preview"
        handoffKey="sess::s1::root"
        data={dataA}
        interactiveGetOption={true}
      />,
    )
    const previewInit = applied.filter((item) => item.role === 'preview')
    expect(previewInit.length).toBeGreaterThanOrEqual(1)
    expect(previewInit[0]?.option.animation).toBeUndefined()

    preview.unmount()

    const settled = mount(
      <HandoffHarness
        handoffRole="settled"
        handoffKey="sess::s1::root"
        data={dataA}
        interactiveGetOption={false}
      />,
    )
    const settledInitialCalls = applied.filter((item) => item.role === 'settled')
    expect(settledInitialCalls).toHaveLength(2)
    for (const call of settledInitialCalls) {
      expect(call.option.animation).toBe(false)
      expect((call.option.dataZoom as Array<{ start?: number; end?: number }>)[0]).toMatchObject({
        start: 20,
        end: 65,
      })
      expect((call.option.legend as { selected?: Record<string, boolean> }).selected).toEqual({
        A: true,
        B: false,
      })
    }

    settled.rerender(
      <HandoffHarness
        handoffRole="settled"
        handoffKey="sess::s1::root"
        data={dataB}
        interactiveGetOption={false}
      />,
    )
    const settledAfterDataChange = applied.filter((item) => item.role === 'settled')
    expect(settledAfterDataChange).toHaveLength(3)
    expect(settledAfterDataChange[2]?.option.animation).toBeUndefined()

    mount(
      <HandoffHarness
        handoffRole="settled"
        handoffKey="sess::unrelated::root"
        data={dataA}
        interactiveGetOption={false}
      />,
    )
    const unrelatedCalls = applied.slice(settledAfterDataChange.length + previewInit.length)
    expect(unrelatedCalls.length).toBeGreaterThanOrEqual(1)
    expect(unrelatedCalls[0]?.option.animation).toBeUndefined()

    resetChartHandoffRegistryForTests()
    for (let i = 0; i < MAX_CHART_HANDOFF_ENTRIES + 3; i++) {
      const p = mount(
        <HandoffHarness
          handoffRole="preview"
          handoffKey={`sess::evict::${i}`}
          data={dataA}
          interactiveGetOption={false}
        />,
      )
      p.unmount()
    }
    const beforeEvictLen = applied.length
    mount(
      <HandoffHarness
        handoffRole="settled"
        handoffKey="sess::evict::0"
        data={dataA}
        interactiveGetOption={false}
      />,
    )
    expect(applied[beforeEvictLen]?.option.animation).toBeUndefined()
    const beforeLatestLen = applied.length
    mount(
      <HandoffHarness
        handoffRole="settled"
        handoffKey={`sess::evict::${MAX_CHART_HANDOFF_ENTRIES + 2}`}
        data={dataA}
        interactiveGetOption={false}
      />,
    )
    expect(applied[beforeLatestLen]?.option.animation).toBe(false)

    resetChartHandoffRegistryForTests()
    const barPrev = mount(
      <HandoffHarness
        handoffRole="preview"
        handoffKey="sess::kind-swap::root"
        data={dataA}
        chartKind="bar"
        interactiveGetOption={true}
      />,
    )
    barPrev.unmount()
    const beforeKindMismatchLen = applied.length
    mount(
      <HandoffHarness
        handoffRole="settled"
        handoffKey="sess::kind-swap::root"
        data={dataB}
        chartKind="line"
        interactiveGetOption={false}
      />,
    )
    expect(applied[beforeKindMismatchLen]?.option.animation).toBeUndefined()
    expect(
      (applied[beforeKindMismatchLen]?.option.legend as { selected?: unknown } | undefined)
        ?.selected,
    ).toBeUndefined()

    resetChartHandoffRegistryForTests()
    const remountPrev = mount(
      <HandoffHarness
        handoffRole="preview"
        handoffKey="sess::remount::root"
        data={dataA}
        interactiveGetOption={true}
      />,
    )
    remountPrev.unmount()
    const settledToggle = mount(
      <HandoffHarness
        handoffRole="settled"
        handoffKey="sess::remount::root"
        data={dataA}
        interactiveGetOption={false}
        mounted={true}
      />,
    )
    settledToggle.rerender(
      <HandoffHarness
        handoffRole="settled"
        handoffKey="sess::remount::root"
        data={dataB}
        interactiveGetOption={false}
        mounted={false}
      />,
    )
    const beforeRemountLen = applied.length
    settledToggle.rerender(
      <HandoffHarness
        handoffRole="settled"
        handoffKey="sess::remount::root"
        data={dataB}
        interactiveGetOption={false}
        mounted={true}
      />,
    )
    expect(applied[beforeRemountLen]?.option.animation).toBeUndefined()
    expect(
      (applied[beforeRemountLen]?.option.legend as { selected?: unknown } | undefined)?.selected,
    ).toBeUndefined()
  })

  it('collapses placement="answer" ToolView immediately when updating a previously docked surface', async () => {
    await loadRuntimeChunk()
    const sessions = new SurfaceSessions()
    const dockMsgs = sessions.compile(
      'dom-dock-upd',
      'surface("panel")\nroot = Card(Text("Docked v1"))',
    )
    const updateMsgs = sessions.compile(
      'dom-dock-upd',
      'surface("panel", update=true)\nroot = Card(Text("Docked v2"))',
    )
    const snap: ChatTargetSnapshot = {
      nodes: new Map([
        [
          'a2ui:call-dock-1',
          {
            kind: 'a2ui-surface',
            id: 'call-dock-1',
            anchorSeq: 10,
            location: { turn: { turn: 1, status: 'closed' } },
            data: {
              callId: 'call-dock-1',
              turn: 1,
              seq: 10,
              title: 'Panel',
              placement: 'dock',
              surfaceIds: ['panel'],
              messages: dockMsgs,
            },
          },
        ],
        [
          'a2ui:call-upd-2',
          {
            kind: 'a2ui-surface',
            id: 'call-upd-2',
            anchorSeq: 20,
            location: { turn: { turn: 2, status: 'open' } },
            data: {
              callId: 'call-upd-2',
              turn: 2,
              seq: 20,
              title: 'Panel',
              placement: 'answer',
              surfaceIds: ['panel'],
              messages: updateMsgs,
            },
          },
        ],
      ]),
    }
    const store: ChatExternalStore = {
      subscribe: () => () => {},
      getSnapshot: () => snap,
    }
    const { container } = mount(
      <A2uiToolView
        callId="call-upd-2"
        toolName="a2ui_render"
        phase="result"
        sessionId="sess-dock-upd"
        chatStore={store}
        block={{
          callId: 'call-upd-2',
          meta: {
            kind: 'dsh-a2ui',
            version: 1,
            title: 'Panel',
            placement: 'answer',
            surfaceIds: ['panel'],
            messages: updateMsgs,
          },
        }}
      />,
    )
    expect(container.querySelector('[data-tool="a2ui_render"]')?.getAttribute('data-state')).toBe(
      'ok',
    )
    expect(container.querySelector('[data-dsh-a2ui-card]')).toBeNull()
  })
})
