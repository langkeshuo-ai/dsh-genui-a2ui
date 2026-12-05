import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import {
  computeSegmentedLayout,
  isRedundantRecommendedBadge,
} from '../src/client/catalog/v3-helpers.ts'
import { isRedundantChecklistRequiredTag } from '../src/client/catalog/v6-helpers.ts'
import { SurfaceGroupView } from '../src/client/runtime/SurfaceView.tsx'
import { SurfaceSessions } from '../src/host/generator.ts'
import { A2UI_SYSTEM_GUIDANCE } from '../src/index.ts'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const activeRoots: Array<{ readonly container: HTMLDivElement; readonly root: Root }> = []

function mount(el: ReactElement) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(el)
  })
  activeRoots.push({ container, root })
  return {
    container,
    rerender: (next: ReactElement) => {
      act(() => {
        root.render(next)
      })
    },
  }
}

afterEach(() => {
  while (activeRoots.length > 0) {
    const item = activeRoots.pop()
    if (item) {
      act(() => {
        item.root.unmount()
      })
      item.container.remove()
    }
  }
})

describe('UX polish fixes: badge dedup, Segmented layout, Modal trigger, outer header dedup, prompt discipline', () => {
  it('detects semantically redundant required/recommended badges while preserving distinct domain tags', () => {
    expect(isRedundantChecklistRequiredTag('必须')).toBe(true)
    expect(isRedundantChecklistRequiredTag('必选')).toBe(true)
    expect(isRedundantChecklistRequiredTag('必填')).toBe(true)
    expect(isRedundantChecklistRequiredTag('Required')).toBe(true)
    expect(isRedundantChecklistRequiredTag('★ Mandatory ')).toBe(true)
    expect(isRedundantChecklistRequiredTag('法务')).toBe(false)
    expect(isRedundantChecklistRequiredTag('P0')).toBe(false)
    expect(isRedundantChecklistRequiredTag(undefined)).toBe(false)

    expect(isRedundantRecommendedBadge('推荐')).toBe(true)
    expect(isRedundantRecommendedBadge('★ 推荐')).toBe(true)
    expect(isRedundantRecommendedBadge('首选推荐')).toBe(true)
    expect(isRedundantRecommendedBadge('Recommended')).toBe(true)
    expect(isRedundantRecommendedBadge('深度推理')).toBe(false)
    expect(isRedundantRecommendedBadge('性价比')).toBe(false)
    expect(isRedundantRecommendedBadge(undefined)).toBe(false)
  })

  it('suppresses duplicate required/recommended badges in Checklist, Comparison, and CheckCard DOM', () => {
    const sessions = new SurfaceSessions()
    const checklistMsgs = sessions.compile(
      'ux-chk',
      [
        'surface("chk")',
        'root = Checklist([',
        '  { id: "a", label: "双人复核", required: true, tag: "必须", tone: "danger" },',
        '  { id: "b", label: "安全扫描", required: true, tag: "安全", tone: "info" }',
        '])',
      ].join('\n'),
    )
    const chkView = mount(<SurfaceGroupView messages={checklistMsgs} />)
    const chkRows = [...chkView.container.querySelectorAll('li')]
    expect(chkRows).toHaveLength(2)
    expect(chkRows[0]?.textContent).not.toContain('必须')
    expect(chkRows[1]?.textContent).toContain('安全')

    const cmpMsgs = sessions.compile(
      'ux-cmp',
      [
        'surface("cmp")',
        'root = Comparison([',
        '  { key: "v3", title: "DeepSeek-V3", badge: "推荐", recommended: true },',
        '  { key: "r1", title: "DeepSeek-R1", badge: "深度推理", recommended: true }',
        '], [{ label: "延迟", values: { v3: "120ms", r1: "420ms" } }])',
      ].join('\n'),
    )
    const cmpView = mount(<SurfaceGroupView messages={cmpMsgs} />)
    const ths = [...cmpView.container.querySelectorAll('thead th')]
    const v3Head = ths[1]?.textContent ?? ''
    const r1Head = ths[2]?.textContent ?? ''
    expect(v3Head.match(/推荐|Recommended/g)?.length).toBe(1)
    expect(r1Head).toContain('深度推理')

    const ccMsgs = sessions.compile(
      'ux-cc',
      [
        'surface("cc")',
        '$/pick = []',
        'root = CheckCard(options=[',
        '  { value: "a", title: "方案 A", badge: "推荐", recommended: true },',
        '  { value: "b", title: "方案 B", badge: "低成本", recommended: true }',
        '], value=$/pick)',
      ].join('\n'),
    )
    const ccView = mount(<SurfaceGroupView messages={ccMsgs} />)
    const ccButtons = [...ccView.container.querySelectorAll('button')]
    expect((ccButtons[0]?.textContent ?? '').match(/推荐|Recommended/g)?.length).toBe(1)
    expect(ccButtons[1]?.textContent).toContain('低成本')
  })

  it('keeps short/medium Segmented controls on a single horizontal row while wrapping long 4+ option lists', () => {
    const regions = computeSegmentedLayout(['全部区域', '华东', '华南', '华北', '西南', '华中'])
    expect(regions.useWrapGrid).toBe(false)

    const envs = computeSegmentedLayout(['生产 PROD', '预发 PRE', '灰度 GRAY'])
    expect(envs.useWrapGrid).toBe(false)

    const percentiles = computeSegmentedLayout(['p50', 'p95', 'p99', 'max'])
    expect(percentiles.useWrapGrid).toBe(false)

    const longFour = computeSegmentedLayout([
      'DeepSeek-V3 主力',
      'DeepSeek-R1 深度',
      '混合智能路由',
      '降级容灾模式',
    ])
    expect(longFour.useWrapGrid).toBe(true)

    const sessions = new SurfaceSessions()
    const singleRowMsgs = sessions.compile(
      'ux-seg-1',
      [
        'surface("seg1")',
        '$/r = "华东"',
        'root = Segmented("区域", ["全部区域", "华东", "华南", "华北", "西南", "华中"], value=$/r)',
      ].join('\n'),
    )
    const singleView = mount(<SurfaceGroupView messages={singleRowMsgs} />)
    expect(
      singleView.container
        .querySelector('[data-a2ui-segmented]')
        ?.getAttribute('data-segmented-layout'),
    ).toBe('row')

    const wrapMsgs = sessions.compile(
      'ux-seg-2',
      [
        'surface("seg2")',
        '$/m = "DeepSeek-V3 主力"',
        'root = Segmented("模型", ["DeepSeek-V3 主力", "DeepSeek-R1 深度", "混合智能路由", "降级容灾模式"], value=$/m)',
      ].join('\n'),
    )
    const wrapView = mount(<SurfaceGroupView messages={wrapMsgs} />)
    expect(
      wrapView.container
        .querySelector('[data-a2ui-segmented]')
        ?.getAttribute('data-segmented-layout'),
    ).toBe('wrap')
    expect(wrapView.container.querySelectorAll('[role="radio"]')).toHaveLength(4)
  })

  it('marks button-triggered Modal roots with data-button-trigger so Row does not split EntityHeader 50/50', () => {
    const sessions = new SurfaceSessions()
    const btnModalMsgs = sessions.compile(
      'ux-modal-btn',
      [
        'surface("m1")',
        'btn = Button(Text("查看慢查询详情"), variant="primary", action=Event("inspect"))',
        'root = Row([EntityHeader("api-gateway-prod", "CN-East", weight=1), Modal(btn, Text("详情"))])',
      ].join('\n'),
    )
    const btnView = mount(<SurfaceGroupView messages={btnModalMsgs} />)
    const btnModalRoot = btnView.container.querySelector('[data-a2ui-modal-root]')
    expect(btnModalRoot?.getAttribute('data-button-trigger')).toBe('true')

    const cardModalMsgs = sessions.compile(
      'ux-modal-card',
      ['surface("m2")', 'root = Row([Modal(Card(Text("点击展开")), Text("详情"))])'].join('\n'),
    )
    const cardView = mount(<SurfaceGroupView messages={cardModalMsgs} />)
    const cardModalRoot = cardView.container.querySelector('[data-a2ui-modal-root]')
    expect(cardModalRoot?.getAttribute('data-button-trigger')).toBeNull()
  })

  it('suppresses duplicate outer SurfaceGroupView header when a single live surface starts with its own title', () => {
    const sessions = new SurfaceSessions()
    const headingMsgs = sessions.compile(
      'ux-hdr-1',
      'surface("s1")\nroot = Card(Column([Text("季度增长诊断", "h2"), Text("明细说明")]))',
    )
    const v1 = mount(<SurfaceGroupView messages={headingMsgs} title="季度增长诊断看板" />)
    expect(v1.container.querySelector('header')).toBeNull()
    expect(v1.container.querySelector('section')?.getAttribute('aria-label')).toBe(
      '季度增长诊断看板',
    )

    v1.rerender(
      <SurfaceGroupView messages={headingMsgs} title="季度增长诊断看板" streaming={true} />,
    )
    expect(v1.container.querySelector('header')).not.toBeNull()

    v1.rerender(
      <SurfaceGroupView messages={headingMsgs} title="季度增长诊断看板" readOnly={true} />,
    )
    expect(v1.container.querySelector('header')).not.toBeNull()

    const entityRowMsgs = sessions.compile(
      'ux-hdr-2',
      [
        'surface("s2")',
        'btn = Button(Text("详情"), action=Event("open"))',
        'root = Card(Column([Row([EntityHeader("网关告警", "P1"), Modal(btn, Text("正文"))])]))',
      ].join('\n'),
    )
    const v2 = mount(<SurfaceGroupView messages={entityRowMsgs} title="网关告警排查" />)
    expect(v2.container.querySelector('header')).toBeNull()

    const eyebrowMsgs = sessions.compile(
      'ux-hdr-3',
      'surface("s3")\nroot = Column([Card(Row([Column([Text("BRAND", "caption"), Text("今日看板", "h2")])]))])',
    )
    const v3 = mount(<SurfaceGroupView messages={eyebrowMsgs} title="品牌今日看板" />)
    expect(v3.container.querySelector('header')).toBeNull()

    const bodyOnlyMsgs = sessions.compile(
      'ux-hdr-4',
      'surface("s4")\nroot = Card(Column([Stat("营收", "¥120万"), Text("普通正文")]))',
    )
    const v4 = mount(<SurfaceGroupView messages={bodyOnlyMsgs} title="经营概览" />)
    expect(v4.container.querySelector('header')?.textContent).toContain('经营概览')
  })

  it('encodes comprehension-gain routing and layout discipline in A2UI_SYSTEM_GUIDANCE', () => {
    expect(A2UI_SYSTEM_GUIDANCE).toContain('comprehension gain')
    expect(A2UI_SYSTEM_GUIDANCE).toContain('Density & layout discipline')
    expect(A2UI_SYSTEM_GUIDANCE).toContain('EntityHeader(..., actionLabel, action)')
    expect(A2UI_SYSTEM_GUIDANCE.length).toBeLessThan(8500)
  })
})
