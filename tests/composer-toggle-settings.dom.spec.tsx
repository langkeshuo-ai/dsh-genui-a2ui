import { act, type ComponentType, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type HostSegmentedProps = {
  readonly id: string
  readonly value: string
  readonly options: readonly { readonly value: string; readonly label: string }[]
  readonly onChange: (next: string) => void
  readonly label: string
  readonly className?: string | undefined
}

const hostMockState = vi.hoisted(() => ({
  segmentedControl: undefined as ((props: HostSegmentedProps) => ReactElement) | undefined,
}))

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  get SegmentedControl() {
    return hostMockState.segmentedControl
  },
  Button: undefined,
  Checkbox: undefined,
  Switch: undefined,
  Input: undefined,
  Pill: undefined,
  SegmentedTabs: undefined,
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

import { apply as applyClient } from '../src/client/index.ts'
import {
  COMPOSER_TOGGLE_STORAGE_KEY,
  getA2uiEnabled,
  getCommandNotice,
  getComposerToggleDisplay,
  parseComposerToggleDisplay,
  publishCommandNotice,
  resetPersistenceForTests,
  setComposerToggleDisplay,
  subscribeComposerToggleDisplay,
} from '../src/client/persistence.ts'
import { A2uiTierControl } from '../src/client/shell/TierControl.tsx'
import type { ChatExternalStore } from '../src/client/shell/ToolView.tsx'
import type { ChatTargetSnapshot } from '../src/client/shell/turn-surfaces.ts'
import { setUiLocaleOverride } from '../src/shared/i18n.ts'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mountedRoots: Array<{ readonly container: HTMLDivElement; readonly root: Root }> = []

function mount(el: ReactElement) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(el)
  })
  mountedRoots.push({ container, root })
  return {
    container,
    rerender: (next: ReactElement) => {
      act(() => {
        root.render(next)
      })
    },
  }
}

function createFakeChatStore(initial: ChatTargetSnapshot | undefined) {
  let current = initial
  const listeners = new Set<() => void>()
  const store: ChatExternalStore = {
    getSnapshot: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return {
    store,
    push(next: ChatTargetSnapshot | undefined) {
      current = next
      act(() => {
        for (const fn of [...listeners]) fn()
      })
    },
  }
}

function registerClientSlots(chatStoreBySession: ReadonlyMap<string, ChatExternalStore>) {
  const cleanups: (() => void)[] = []
  const commandListeners: Array<
    (sessionId: string, commandName: string, result: { kind: string; text?: string }) => void
  > = []
  let settingsReg:
    | {
        readonly options: Record<string, unknown>
        readonly component: ComponentType<Record<string, unknown>>
      }
    | undefined
  let tierReg:
    | {
        readonly inject: (sessionId: string) => Record<string, unknown>
        readonly component: ComponentType<Record<string, unknown>>
      }
    | undefined

  const fakeCtx = {
    slots: {
      inject(_name: string, register: () => (() => void) | Generator<() => void, void, unknown>) {
        const out = register()
        if (typeof out === 'object' && out !== null && 'next' in out) {
          let step = out.next()
          while (!step.done) step = out.next()
        }
        return () => {}
      },
      register(options: Record<string, unknown>, component: unknown) {
        if (options.name === 'plugins.bundle.config') {
          settingsReg = {
            options,
            component: component as ComponentType<Record<string, unknown>>,
          }
        }
        if (options.name === 'conversation.input.left' && options.id === 'dsh-genui-a2ui.tier') {
          tierReg = {
            inject: options.inject as (sessionId: string) => Record<string, unknown>,
            component: component as ComponentType<Record<string, unknown>>,
          }
        }
        return () => {}
      },
    },
    sessions: {
      binding: (sid: string) => (chatStoreBySession.has(sid) ? { sid } : undefined),
    },
    uiConversation: {
      events: { register: () => () => {} },
      userText: { register: () => () => {} },
      binding: (b: { sid: string }) => ({
        target: () =>
          chatStoreBySession.get(b.sid) ?? {
            subscribe: () => () => {},
            getSnapshot: () => undefined,
          },
      }),
    },
    effect(setup: () => () => void) {
      const dispose = setup()
      cleanups.push(dispose)
      return dispose
    },
    on(
      event: string,
      listener: (
        sessionId: string,
        commandName: string,
        result: { kind: string; text?: string },
      ) => void,
    ) {
      if (event === 'command/executed') commandListeners.push(listener)
      return () => {}
    },
  }

  applyClient(fakeCtx as never)

  return {
    settingsReg,
    tierReg,
    emitCommandExecuted(sid: string, cmd: string, res: { kind: string; text?: string }) {
      act(() => {
        for (const fn of commandListeners) fn(sid, cmd, res)
      })
    },
    dispose() {
      while (cleanups.length > 0) cleanups.pop()!()
    },
  }
}

beforeEach(() => {
  hostMockState.segmentedControl = undefined
  setUiLocaleOverride(null)
  resetPersistenceForTests()
})

afterEach(() => {
  while (mountedRoots.length > 0) {
    const item = mountedRoots.pop()!
    act(() => {
      item.root.unmount()
    })
    item.container.remove()
  }
  hostMockState.segmentedControl = undefined
  setUiLocaleOverride(null)
  resetPersistenceForTests()
})

describe('Composer toggle display mode persistence and native plugin settings', () => {
  it('persists valid modes, evicts corrupt storage cleanly, notifies subscribers, and resets for tests', () => {
    expect(COMPOSER_TOGGLE_STORAGE_KEY).toBe('dsh-a2ui:composer-toggle:v1')
    expect(getComposerToggleDisplay()).toBe('full')
    expect(parseComposerToggleDisplay('full')).toBe('full')
    expect(parseComposerToggleDisplay('icon')).toBe('icon')
    expect(parseComposerToggleDisplay('hidden')).toBe('hidden')
    expect(parseComposerToggleDisplay('compact')).toBeUndefined()
    expect(parseComposerToggleDisplay('')).toBeUndefined()
    expect(parseComposerToggleDisplay(null)).toBeUndefined()
    expect(parseComposerToggleDisplay(42)).toBeUndefined()

    const notifications: string[] = []
    const unsubscribe = subscribeComposerToggleDisplay(() => {
      notifications.push(getComposerToggleDisplay())
    })

    setComposerToggleDisplay('icon')
    expect(getComposerToggleDisplay()).toBe('icon')
    expect(window.localStorage.getItem(COMPOSER_TOGGLE_STORAGE_KEY)).toBe('icon')
    expect(notifications).toEqual(['icon'])

    setComposerToggleDisplay('icon')
    expect(notifications).toEqual(['icon'])

    setComposerToggleDisplay('hidden')
    expect(getComposerToggleDisplay()).toBe('hidden')
    expect(window.localStorage.getItem(COMPOSER_TOGGLE_STORAGE_KEY)).toBe('hidden')
    expect(notifications).toEqual(['icon', 'hidden'])

    setComposerToggleDisplay('bogus' as never)
    expect(getComposerToggleDisplay()).toBe('hidden')
    expect(notifications).toEqual(['icon', 'hidden'])

    setComposerToggleDisplay('full')
    expect(getComposerToggleDisplay()).toBe('full')
    expect(window.localStorage.getItem(COMPOSER_TOGGLE_STORAGE_KEY)).toBe('full')
    expect(notifications).toEqual(['icon', 'hidden', 'full'])

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      window.localStorage.setItem(COMPOSER_TOGGLE_STORAGE_KEY, '{corrupt-value')
      expect(getComposerToggleDisplay()).toBe('full')
      expect(window.localStorage.getItem(COMPOSER_TOGGLE_STORAGE_KEY)).toBeNull()
    } finally {
      warnSpy.mockRestore()
    }

    setComposerToggleDisplay('icon')
    expect(getComposerToggleDisplay()).toBe('icon')
    const countBeforeReset = notifications.length
    resetPersistenceForTests()
    expect(getComposerToggleDisplay()).toBe('full')
    expect(window.localStorage.getItem(COMPOSER_TOGGLE_STORAGE_KEY)).toBeNull()
    expect(notifications.length).toBe(countBeforeReset + 1)
    expect(notifications.at(-1)).toBe('full')

    unsubscribe()
    setComposerToggleDisplay('hidden')
    expect(notifications.length).toBe(countBeforeReset + 1)
  })

  it('renders A2uiTierControl across full, icon, and hidden while keeping chat reconciliation and command toasts active', () => {
    setUiLocaleOverride('en')
    const chat = createFakeChatStore(undefined)
    const view = mount(<A2uiTierControl sessionId="sess-1" chatStore={chat.store} />)

    const fullBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-a2ui-toggle][data-display="full"]',
    )
    expect(fullBtn).not.toBeNull()
    expect(fullBtn?.textContent?.trim()).toBe('')
    expect(fullBtn?.querySelector('svg')).not.toBeNull()
    expect(fullBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(fullBtn?.getAttribute('aria-label')).toContain('A2UI')

    act(() => {
      setComposerToggleDisplay('icon')
    })
    const iconBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-a2ui-toggle][data-display="icon"]',
    )
    expect(iconBtn).not.toBeNull()
    expect(iconBtn?.textContent?.trim()).toBe('')
    expect(iconBtn?.querySelector('svg')).not.toBeNull()
    expect(iconBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(iconBtn?.getAttribute('aria-label')).toBe('A2UI Generative UI: On (click to turn off)')

    act(() => {
      iconBtn!.click()
    })
    expect(iconBtn?.getAttribute('aria-pressed')).toBe('false')
    expect(iconBtn?.getAttribute('aria-label')).toBe('A2UI Generative UI: Off (click to turn on)')

    act(() => {
      iconBtn!.click()
    })
    expect(getA2uiEnabled('sess-1')).toBe(true)

    act(() => {
      setComposerToggleDisplay('hidden')
    })
    expect(view.container.querySelector('[data-a2ui-toggle]')).toBeNull()
    expect(view.container.innerHTML).toBe('')

    chat.push({
      order: ['cmd-off'],
      nodes: new Map([
        [
          'cmd-off',
          {
            kind: 'command',
            anchorSeq: 1,
            data: {
              name: 'a2ui',
              seq: 1,
              outcome: { kind: 'success', text: 'A2UI generative UI disabled' },
            },
          },
        ],
      ]),
    })
    expect(getA2uiEnabled('sess-1')).toBe(false)
    expect(view.container.querySelector('[data-a2ui-toggle]')).toBeNull()

    act(() => {
      publishCommandNotice('sess-1', 'success', 'A2UI generative UI disabled')
    })
    const toast = document.body.querySelector('[data-a2ui-toast="success"]')
    expect(toast).not.toBeNull()
    expect(toast?.textContent).toContain('A2UI generative UI disabled')
    expect(view.container.querySelector('[data-a2ui-toggle]')).toBeNull()

    chat.push({
      order: ['user-1'],
      nodes: new Map([['user-1', { kind: 'user', anchorSeq: 2, data: {} }]]),
    })
    expect(getCommandNotice('sess-1')).toBeNull()
    expect(document.body.querySelector('[data-a2ui-toast]')).toBeNull()
  })

  it('registers plugins.bundle.config in applyClient, localizes zh/en copy, and updates A2uiTierControl live on clicks', () => {
    const chat = createFakeChatStore(undefined)
    const harness = registerClientSlots(new Map([['sess-live', chat.store]]))

    try {
      expect(harness.settingsReg).toBeDefined()
      expect(harness.settingsReg?.options).toMatchObject({
        name: 'plugins.bundle.config',
        key: 'dsh-genui-a2ui',
      })
      expect(harness.tierReg).toBeDefined()

      const SettingsComp = harness.settingsReg!.component
      const TierComp = harness.tierReg!.component

      setUiLocaleOverride('zh')
      const settingsView = mount(createElement(SettingsComp, { view: 'page' }))
      const tierView = mount(createElement(TierComp, harness.tierReg!.inject('sess-live')))

      expect(settingsView.container.textContent).toContain('输入框开关按钮')
      expect(settingsView.container.textContent).toContain('/a2ui')
      const zhRadios = [
        ...settingsView.container.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
      ]
      expect(zhRadios.map((el) => el.textContent)).toEqual(['完整按钮', '仅图标', '隐藏'])
      expect(zhRadios[0]?.getAttribute('aria-checked')).toBe('true')

      act(() => {
        setUiLocaleOverride('en')
      })
      expect(settingsView.container.textContent).toContain('Composer toggle button')
      expect(settingsView.container.textContent).toContain('/a2ui')
      const enRadios = [
        ...settingsView.container.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
      ]
      expect(enRadios.map((el) => el.textContent)).toEqual(['Full', 'Icon only', 'Hidden'])

      act(() => {
        enRadios[1]!.click()
      })
      expect(getComposerToggleDisplay()).toBe('icon')
      expect(enRadios[1]?.getAttribute('aria-checked')).toBe('true')
      expect(
        tierView.container.querySelector('[data-a2ui-toggle][data-display="icon"]'),
      ).not.toBeNull()
      expect(tierView.container.textContent).not.toContain('A2UI')

      act(() => {
        enRadios[2]!.click()
      })
      expect(getComposerToggleDisplay()).toBe('hidden')
      expect(enRadios[2]?.getAttribute('aria-checked')).toBe('true')
      expect(tierView.container.querySelector('[data-a2ui-toggle]')).toBeNull()
      expect(tierView.container.innerHTML).toBe('')

      harness.emitCommandExecuted('sess-live', 'a2ui', {
        kind: 'success',
        text: 'Status: A2UI generative UI enabled',
      })
      expect(document.body.querySelector('[data-a2ui-toast="success"]')?.textContent).toContain(
        'Status: A2UI generative UI enabled',
      )

      act(() => {
        enRadios[0]!.click()
      })
      expect(getComposerToggleDisplay()).toBe('full')
      expect(enRadios[0]?.getAttribute('aria-checked')).toBe('true')
      const restored = tierView.container.querySelector('[data-a2ui-toggle][data-display="full"]')
      expect(restored).not.toBeNull()
      expect(restored?.textContent?.trim()).toBe('')
      expect(restored?.querySelector('svg')).not.toBeNull()
    } finally {
      harness.dispose()
    }
  })

  it('delegates to native HostPrimitives.SegmentedControl when available and updates live', () => {
    hostMockState.segmentedControl = function FakeHostSegmentedControl(props: HostSegmentedProps) {
      return createElement(
        'div',
        { role: 'tablist', 'aria-label': props.label, 'data-host-segmented': '' },
        props.options.map((opt) =>
          createElement(
            'button',
            {
              key: opt.value,
              type: 'button',
              role: 'tab',
              'aria-selected': opt.value === props.value,
              onClick: () => props.onChange(opt.value),
            },
            opt.label,
          ),
        ),
      )
    }

    const chat = createFakeChatStore(undefined)
    const harness = registerClientSlots(new Map([['sess-host', chat.store]]))
    try {
      setUiLocaleOverride('en')
      const SettingsComp = harness.settingsReg!.component
      const TierComp = harness.tierReg!.component
      const settingsView = mount(createElement(SettingsComp, { view: 'page' }))
      const tierView = mount(createElement(TierComp, harness.tierReg!.inject('sess-host')))

      expect(settingsView.container.querySelector('[data-host-segmented]')).not.toBeNull()
      const tabs = [...settingsView.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      expect(tabs.map((el) => el.textContent)).toEqual(['Full', 'Icon only', 'Hidden'])

      act(() => {
        tabs[1]!.click()
      })
      expect(getComposerToggleDisplay()).toBe('icon')
      expect(
        tierView.container.querySelector('[data-a2ui-toggle][data-display="icon"]'),
      ).not.toBeNull()

      act(() => {
        tabs[2]!.click()
      })
      expect(getComposerToggleDisplay()).toBe('hidden')
      expect(tierView.container.querySelector('[data-a2ui-toggle]')).toBeNull()
    } finally {
      harness.dispose()
    }
  })
})
