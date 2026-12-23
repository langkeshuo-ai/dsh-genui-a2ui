import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { useEscapeKey } from '../src/client/dom-hooks.ts'
import { apply as applyClient } from '../src/client/index.ts'
import {
  getA2uiEnabled,
  getCommandNotice,
  getDefaultA2uiEnabled,
  resetPersistenceForTests,
  setA2uiEnabled,
} from '../src/client/persistence.ts'
import { SurfaceGroupView } from '../src/client/runtime/SurfaceView.tsx'
import { createGenerator, SurfaceSessions } from '../src/host/generator.ts'
import { HOST_MESSAGES } from '../src/shared/i18n.ts'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mountedRoots: Array<{ root: ReturnType<typeof createRoot>; el: HTMLElement }> = []

function mountNode(node: React.ReactElement): HTMLElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  act(() => {
    root.render(node)
  })
  mountedRoots.push({ root, el })
  return el
}

afterEach(() => {
  while (mountedRoots.length > 0) {
    const item = mountedRoots.pop()!
    act(() => {
      item.root.unmount()
    })
    item.el.remove()
  }
})

describe('Generalization DOM & Unmocked Bundle Suite (v0.5.20)', () => {
  it('A11Y-H1: ignores Escape during IME composition (isComposing / keyCode 229) and closes on normal Escape', () => {
    let closed = 0
    function Harness() {
      useEscapeKey(true, () => {
        closed += 1
      })
      return createElement('div', null, 'overlay')
    }
    mountNode(createElement(Harness))

    const composingEv = new KeyboardEvent('keydown', {
      key: 'Escape',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(composingEv)
    expect(closed).toBe(0)

    const keyCode229Ev = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(keyCode229Ev, 'keyCode', { value: 229 })
    window.dispatchEvent(keyCode229Ev)
    expect(closed).toBe(0)

    const normalEv = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(normalEv)
    expect(closed).toBe(1)
  })

  it('RT-F03: mounts read-only SurfaceGroupView without inert so text remains searchable and selectable', () => {
    const msgs = new SurfaceSessions(createGenerator()).compile(
      'dom-ro-1',
      [
        'surface("s_hist")',
        't1 = Text(text="HISTORY_COPY_TOKEN_1")',
        'i1 = TextField(label="Old", value="v1")',
        'root = Column(children=[t1, i1])',
      ].join('\n'),
    )
    const container = mountNode(
      createElement(SurfaceGroupView, {
        messages: msgs,
        readOnly: true,
      }),
    )

    const inertNodes = [...container.querySelectorAll('*')].filter(
      (n) => (n as HTMLElement & { inert?: boolean }).inert === true,
    )
    expect(inertNodes).toHaveLength(0)
    expect(container.textContent).toContain('HISTORY_COPY_TOKEN_1')
    const input = container.querySelector('input')
    expect(input?.disabled).toBe(true)
  })

  it('CAT-H3: prevents duplicate key rename from overwriting existing key value in object-backed KvEditor', () => {
    const submitted: unknown[] = []
    const msgs = new SurfaceSessions(createGenerator()).compile(
      'dom-kv-obj-1',
      [
        'surface("s_kv_obj")',
        '$/cfg = { HOST: "primary.example.com", PORT: "8080" }',
        'kv = KvEditor(items=$/cfg, title="Config")',
        'btn = Button(child=Text(text="Save"), action={ event: { name: "save" } })',
        'root = Column(children=[kv, btn])',
      ].join('\n'),
    )
    const container = mountNode(
      createElement(SurfaceGroupView, {
        messages: msgs,
        onAction: (msg: string) => {
          submitted.push(msg)
          return true
        },
      }),
    )

    const inputs = [...container.querySelectorAll<HTMLInputElement>('[data-a2ui-kveditor] input')]
    expect(inputs.length).toBeGreaterThanOrEqual(4)
    const secondKeyInput = inputs[2]!
    expect(secondKeyInput.value).toBe('PORT')

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(secondKeyInput, 'HOST')
      secondKeyInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const saveBtn = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Save')
    expect(saveBtn).toBeDefined()
    act(() => {
      saveBtn!.click()
    })
    expect(submitted.length).toBeGreaterThan(0)
    expect(String(submitted[0])).toContain('primary.example.com')
    expect(String(submitted[0])).not.toContain('"HOST":"8080"')
  })

  it('HOST-H1 DOM: masks explicit sensitive:true KV rows across edits, scrubs deleted secrets on a2ui_render actions, and disables read-only KvEditor reveal & Table sort', () => {
    const submitted: string[] = []
    const msgs = new SurfaceSessions(createGenerator()).compile(
      'dom-kv-sens-1',
      [
        'surface("s_sens")',
        '$/env = [{ key: "API_KEY", value: "sk-live-secret-999" }, { key: "CUSTOM", value: "old-secret-111", sensitive: true }]',
        '$/note = "copied sk-live-secret-999"',
        'kv = KvEditor(items=$/env, title="Env")',
        'btn = Button(child=Text(text="Send"), action=Event("go", { note: $/note }))',
        'root = Column(children=[kv, btn])',
      ].join('\n'),
    )
    const container = mountNode(
      createElement(SurfaceGroupView, {
        messages: msgs,
        onAction: (msg: string) => {
          submitted.push(msg)
          return true
        },
      }),
    )

    const inputs = [...container.querySelectorAll<HTMLInputElement>('[data-a2ui-kveditor] input')]
    expect(inputs[3]?.type).toBe('password')
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(inputs[3], 'new-custom-secret-999')
      inputs[3]!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const delBtns = [...container.querySelectorAll('button')].filter((b) => b.textContent === '×')
    act(() => {
      delBtns[0]!.click()
    })
    const sendBtn = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Send')
    act(() => {
      sendBtn!.click()
    })
    expect(submitted.length).toBeGreaterThan(0)
    expect(submitted[0]).not.toContain('new-custom-secret-999')
    expect(submitted[0]).not.toContain('sk-live-secret-999')

    const roMsgs = new SurfaceSessions(createGenerator()).compile(
      'dom-ro-controls',
      [
        'surface("s_ro_ctrl")',
        '$/env = [{ key: "API_KEY", value: "sk-ro-123" }]',
        '$/rows = [{ name: "Beta" }, { name: "Alpha" }]',
        'kv = KvEditor(items=$/env, title="RO Env")',
        'tbl = Table(columns=[{ key: "name", label: "Name" }], rows=$/rows, searchable=true)',
        'root = Column(children=[kv, tbl])',
      ].join('\n'),
    )
    const roEl = mountNode(createElement(SurfaceGroupView, { messages: roMsgs, readOnly: true }))
    expect(roEl.querySelectorAll('[aria-label*="显示"], [aria-label*="Reveal"]').length).toBe(0)
    const searchInput = roEl.querySelector<HTMLInputElement>('input[placeholder]')
    expect(searchInput?.disabled).toBe(true)
    const th = roEl.querySelector('th')
    expect(th?.getAttribute('tabindex')).toBeNull()
  })

  it('SHELL-M4: keeps /a2ui status strictly read-only without mutating defaultEnabled or bySession in persistence', () => {
    resetPersistenceForTests()
    setA2uiEnabled(undefined, false, undefined, true)
    expect(getDefaultA2uiEnabled()).toBe(false)

    const listeners: Array<
      (sessionId: string, commandName: string, result: { kind: string; text?: string }) => void
    > = []
    applyClient({
      slots: {
        inject: () => () => {},
        register: () => () => {},
      },
      sessions: { binding: () => undefined },
      uiConversation: {
        events: { register: () => () => {} },
        userText: { register: () => () => {} },
        binding: () => ({
          target: () => ({ subscribe: () => () => {}, getSnapshot: () => undefined }),
        }),
      },
      effect: () => () => {},
      on(
        event: string,
        fn: (
          sessionId: string,
          commandName: string,
          result: { kind: string; text?: string },
        ) => void,
      ) {
        if (event === 'command/executed') listeners.push(fn)
        return () => {}
      },
    } as never)

    for (const fn of listeners) {
      fn('sess-ro-status', 'a2ui', { kind: 'success', text: HOST_MESSAGES.zh.statusEnabled })
    }
    expect(getDefaultA2uiEnabled()).toBe(false)
    expect(getA2uiEnabled('sess-ro-status')).toBe(false)
    expect(getCommandNotice('sess-ro-status')?.text).toBe(HOST_MESSAGES.zh.statusEnabled)
    resetPersistenceForTests()
  })

  it('HOST-H1 live client KV redaction: scrubs live 3-char KV PINs and typed-then-deleted KV secrets from dataModels without corrupting prefix fields', async () => {
    const sessions = new SurfaceSessions()
    const program = [
      'surface("kv_live")',
      '$/env = [{ key: "API_PIN", value: "" }, { key: "HOST", value: "example.com" }]',
      '$/note = "042"',
      '$/leak = "sk-fresh-typed-999"',
      '$/tier = "0"',
      'kv = KvEditor(items=$/env, title="Vars")',
      'btn = Button(child=Text(text="Go"), action=Event("go", { n: $/note, l: $/leak }))',
      'root = Column([kv, btn])',
    ].join('\n')
    const setInputValue = (el: HTMLInputElement, val: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      act(() => {
        setter?.call(el, val)
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      })
    }

    const msgs1 = sessions.compile('s_kv_live_dom_1', program)
    const received1: Array<{
      context: Record<string, unknown>
      dataModels: Record<string, unknown>
    }> = []
    const c1 = mountNode(
      createElement(SurfaceGroupView, {
        messages: msgs1,
        onAction: (_f, raw, dm) => {
          received1.push({ context: raw.context, dataModels: dm })
          return true
        },
      }),
    )
    const pin1 = c1.querySelectorAll('input')[1] as HTMLInputElement
    setInputValue(pin1, '0')
    setInputValue(pin1, '04')
    setInputValue(pin1, '042')
    const go1 = Array.from(c1.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Go'),
    )
    await act(async () => {
      go1!.click()
      await Promise.resolve()
    })
    expect(received1.length).toBe(1)
    const firstDm = received1[0]!.dataModels.kv_live as Record<string, unknown>
    expect(firstDm.note).toBeUndefined()
    expect(firstDm.tier).toBe('0')
    expect(received1[0]!.context.n).toBeUndefined()

    const msgs2 = sessions.compile('s_kv_live_dom_2', program)
    const received2: Array<{
      context: Record<string, unknown>
      dataModels: Record<string, unknown>
    }> = []
    const c2 = mountNode(
      createElement(SurfaceGroupView, {
        messages: msgs2,
        onAction: (_f, raw, dm) => {
          received2.push({ context: raw.context, dataModels: dm })
          return true
        },
      }),
    )
    const pin2 = c2.querySelectorAll('input')[1] as HTMLInputElement
    setInputValue(pin2, 'sk-fresh-typed-999')
    const delBtns = Array.from(c2.querySelectorAll('button')).filter((b) =>
      /删除|remove|×|✕/i.test((b.getAttribute('aria-label') ?? '') + (b.textContent ?? '')),
    )
    act(() => {
      delBtns[0]!.click()
    })
    const go2 = Array.from(c2.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Go'),
    )
    await act(async () => {
      go2!.click()
      await Promise.resolve()
    })
    expect(received2.length).toBe(1)
    const secondDm = received2[0]!.dataModels.kv_live as Record<string, unknown>
    expect(secondDm.env).toEqual([{ key: 'HOST', value: 'example.com' }])
    expect(secondDm.leak).toBeUndefined()
    expect(received2[0]!.context.l).toBeUndefined()
    expect(secondDm.tier).toBe('0')
  })
})
