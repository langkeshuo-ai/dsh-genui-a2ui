import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  computeArrayAvg,
  computeArrayMax,
  computeArrayMin,
  computeArraySum,
} from '../src/client/catalog/functions.ts'
import { computeMetricRingGeometry } from '../src/client/catalog/v3-helpers.ts'
import {
  buildEndpointCurl,
  computeTableNumericSummary,
  detectNumericColumnKeys,
  parseBarScalarWithUnit,
  resolveBarColumnScale,
} from '../src/client/catalog/v4-helpers.ts'
import { clampAndStepNumber } from '../src/client/catalog/v5-helpers.ts'
import { formatCompactTickNum } from '../src/client/chunks/echarts/scale-helpers.ts'
import { normalizeIsoDate } from '../src/client/chunks/echarts/shared.ts'
import { buildChartOption } from '../src/client/chunks/echarts-chunk.ts'
import { scopeMermaidStyleRules } from '../src/client/chunks/mermaid-chunk.ts'
import { isImeComposingEvent } from '../src/client/dom-hooks.ts'
import {
  isA2uiStatusReadOnlyText,
  resolveLatestA2uiCommandState,
} from '../src/client/shell/turn-surfaces.ts'
import {
  collectObscuredContextPointersFromMessages,
  collectObscuredPointersFromMessages,
  PendingAskRegistry,
} from '../src/host/ask-tool.ts'
import { createGenerator, SurfaceSessions } from '../src/host/generator.ts'
import { isSecretKey } from '../src/shared/constants.ts'
import { HOST_MESSAGES } from '../src/shared/i18n.ts'
import { escapeCurrencyDollarsForMarkdown } from '../src/shared/markdown-currency.ts'
import {
  formatHighPrecisionBelowHundred,
  normalizeFiniteNumber,
  parseHumanNumber,
} from '../src/shared/number-parse.ts'
import { sanitizeStructuredObject } from '../src/shared/redaction.ts'

describe('Generalization & Live-Repro Remediation Suite (v0.5.20)', () => {
  it('HOST-H1 & HOST-M4: preserves innocent KV rows after row deletion, scrubs deleted secret values, honors explicit sensitive metadata, and classifies pass/code/service_account_key', async () => {
    const sessions = new SurfaceSessions(createGenerator())
    const sid = 'sess-kv-delete-preserve'
    const ui = [
      'surface("repro_kv")',
      '$/env = [{ key: "API_KEY", value: "sk-live-secret-999" }, { key: "HOST", value: "example.com" }]',
      'kv = KvEditor(items=$/env, title="Env")',
      'btn = Button(child=Text(text="Submit"), action={ event: { name: "submit_env" } })',
      'root = Column(children=[kv, btn])',
    ].join('\n')
    const msgs = sessions.compile(sid, ui)
    expect(msgs.length).toBeGreaterThan(0)

    const redaction = sessions.getSessionRedactionState(sid, ['repro_kv'])
    expect(redaction.obscuredPointers.has('/env/0/value')).toBe(false)
    expect(redaction.secretExact.has('sk-live-secret-999')).toBe(true)

    const asks = new PendingAskRegistry()
    const pending = asks.wait({
      sessionId: sid,
      callId: 'call-kv-1',
      defaultSurfaceId: 'repro_kv',
      allowedSurfaceIds: ['repro_kv'],
      timeoutSeconds: 10,
      obscuredPointers: redaction.obscuredPointers,
      obscuredPointersBySurface: sessions.getSessionObscuredPointersBySurface(sid),
      seedBlockedExact: redaction.secretExact,
      seedBlockedSubstrings: redaction.secretSubstrings,
    })

    const settled = asks.settle(sid, {
      callId: 'call-kv-1',
      action: 'submit_env',
      surfaceId: 'repro_kv',
      dataModels: {
        repro_kv: {
          env: [
            { key: 'HOST', value: 'example.com' },
            { key: 'NOTES', value: 'leaked sk-live-secret-999 here' },
            { key: 'CUSTOM', value: 'explicit-secret-42', sensitive: true },
            { key: 'NEW_DB_PASS', value: 'pg-secret-88' },
          ],
        },
      },
    })
    expect(settled).toBe(true)
    const answer = await pending
    expect(answer.status).toBe('answered')
    if (answer.status === 'answered') {
      const env = (answer.dataModels.repro_kv as { env: Array<Record<string, unknown>> }).env
      expect(env[0]).toEqual({ key: 'HOST', value: 'example.com' })
      expect(env[1]).toEqual({ key: 'NOTES', value: 'leaked [REDACTED] here' })
      expect(env[2]).toEqual({ key: 'CUSTOM', sensitive: true })
      expect(env[3]).toEqual({ key: 'NEW_DB_PASS' })
    }

    for (const secret of [
      'service_account_key',
      'serviceAccountKey',
      'db_pass',
      'smtp_pass',
      'pass_code',
      'passCode',
      'verification_code',
      'verificationCode',
      'recovery_code',
      'auth_code',
      'access_code',
    ]) {
      expect(isSecretKey(secret), `${secret} must classify as secret`).toBe(true)
    }
    for (const benign of [
      'pass_rate',
      'passed',
      'test_pass',
      'pass_count',
      'status_code',
      'error_code',
      'exit_code',
      'http_code',
      'country_code',
      'zip_code',
      'source_code',
      'primary_key_name',
      'service_pass_rate',
      'client_pass_rate',
      'app_pass_rate',
      'server_pass_rate',
      'user_pass_rate',
      'client_pass_count',
      'app_test_pass',
      'proxy_pass',
    ]) {
      expect(isSecretKey(benign), `${benign} must remain benign`).toBe(false)
    }

    const maskedDirect = sanitizeStructuredObject({
      rows: [
        { key: 'FIELD_A', value: 'hidden-val', masked: true },
        { key: 'FIELD_B', value: 'visible-val' },
      ],
    })
    expect(maskedDirect).toEqual({
      rows: [
        { key: 'FIELD_A', masked: true },
        { key: 'FIELD_B', value: 'visible-val' },
      ],
    })

    const ctxSessions = new SurfaceSessions(createGenerator())
    const ctxSid = 'sess-kv-derived-ctx'
    const ctxMsgs = ctxSessions.compile(
      ctxSid,
      [
        'surface("s_ctx")',
        '$/env = [{ key: "API_PIN", value: "" }, { key: "NUM_PIN", value: 0 }]',
        'kv = KvEditor(items=$/env, title="Env")',
        'btn = Button(child=Text(text="Go"), action=Event("go", { copied: $/env/0/value, copiedNum: $/env/1/value, derived: calc("p + 1", { p: $/env/0/value }) }))',
        'root = Column(children=[kv, btn])',
      ].join('\n'),
    )
    const ctxRedaction = ctxSessions.getSessionRedactionState(ctxSid, ['s_ctx'])
    const ctxObscured = collectObscuredPointersFromMessages(ctxMsgs, ctxRedaction.kvPointers)
    const ctxObscuredCtx = collectObscuredContextPointersFromMessages(
      ctxMsgs,
      ctxObscured,
      ctxRedaction.components,
    )
    const ctxAsks = new PendingAskRegistry()
    const ctxPending = ctxAsks.wait({
      sessionId: ctxSid,
      callId: 'call-ctx-1',
      defaultSurfaceId: 's_ctx',
      allowedSurfaceIds: ['s_ctx'],
      timeoutSeconds: 10,
      obscuredPointers: ctxObscured,
      obscuredContextPointers: ctxObscuredCtx,
      kvPointers: ctxRedaction.kvPointers,
      components: ctxRedaction.components,
    })
    ctxAsks.settle(ctxSid, {
      callId: 'call-ctx-1',
      action: 'go',
      surfaceId: 's_ctx',
      userMessage: 'Entered 042 and 123456',
      context: { copied: '042', copiedNum: 1234, derived: 43, safe: 'ok' },
      dataModels: {
        s_ctx: {
          env: [
            { key: 'API_PIN', value: '042' },
            { key: 'NUM_PIN', value: 1234 },
            { key: 'LONG_PIN', value: 123456 },
          ],
        },
      },
    })
    const ctxAns = await ctxPending
    expect(ctxAns.status).toBe('answered')
    if (ctxAns.status === 'answered') {
      expect(ctxAns.context).toEqual({ safe: 'ok' })
      expect(ctxAns.userMessage).not.toContain('123456')
    }
  })

  it('HOST-M3 & MERMAID-H1: preserves CommonMark indented code blocks verbatim and enforces strict safe CSS property allowlist', () => {
    expect(escapeCurrencyDollarsForMarkdown('Code:\n\n    echo $100 $200\n    echo $300')).toBe(
      'Code:\n\n    echo $100 $200\n    echo $300',
    )
    expect(escapeCurrencyDollarsForMarkdown('\techo $100 $200')).toBe('\techo $100 $200')
    expect(escapeCurrencyDollarsForMarkdown('- parent\n    - item costs $100 and $200')).toBe(
      '- parent\n    - item costs \\$100 and \\$200',
    )
    expect(escapeCurrencyDollarsForMarkdown('- Option A\n\n    Cost is $100 to $200.')).toBe(
      '- Option A\n\n    Cost is \\$100 to \\$200.',
    )
    expect(escapeCurrencyDollarsForMarkdown('- Parent\n\n    - Child costs $100 and $200')).toBe(
      '- Parent\n\n    - Child costs \\$100 and \\$200',
    )
    expect(escapeCurrencyDollarsForMarkdown('# Code\n    echo $100 $200')).toBe(
      '# Code\n    echo $100 $200',
    )
    expect(escapeCurrencyDollarsForMarkdown('  \techo $100 $200')).toBe('  \techo $100 $200')

    const attackSvg = [
      '<svg id="m1">',
      '<style>#m1 .bad { \\70 osition: fixed; \\69 nset: 0; \\7a -index: 99999; content: "x"; animation: spin 1s; } #m1 .ok { fill: #ef4444; color: #fff; marker-end: url(#arrow); }</style>',
      '<rect style="\\70 osition:fixed !important; &#x70;osition:fixed; \\69 nset:0 !important; \\7a -index:99999 !important; fill:#ef4444 !important; stroke-width:2px"></rect>',
      '</svg>',
    ].join('')
    const cleaned = scopeMermaidStyleRules(attackSvg, 'm1')
    expect(cleaned).not.toMatch(/\\70|\\69|\\7a|&#x70;|position|inset|z-index|content|animation/i)
    expect(cleaned).toContain('fill: #ef4444')
    expect(cleaned).toContain('fill:#ef4444 !important')
    expect(cleaned).toContain('stroke-width:2px')
    expect(cleaned).toContain('marker-end: url(#arrow)')

    const builtMermaidPath = resolve(process.cwd(), 'lib/client.mermaid.js')
    expect(existsSync(builtMermaidPath)).toBe(true)
    const builtMermaidCode = readFileSync(builtMermaidPath, 'utf8')
    expect(builtMermaidCode).toContain('alignment-baseline')
    expect(builtMermaidCode).not.toContain('position|z-index|inset')
  })

  it('CAT-H1/H4/M6/M7/M8/M11: unifies numeric parsing, safe-integer fidelity, URL query merging, column unit-family bars, summary -0 guard, and MetricRing geometry', () => {
    expect(parseHumanNumber('1,000')).toBe(1000)
    expect(parseHumanNumber('$100')).toBe(100)
    expect(parseHumanNumber('¥1,234.50')).toBe(1234.5)
    expect(parseHumanNumber('99.995%')).toBe(99.995)
    expect(parseHumanNumber('100KB')).toBeNull()
    expect(parseHumanNumber('2026 04 12')).toBeNull()
    expect(parseHumanNumber('1,2')).toBeNull()
    expect(parseHumanNumber('1.2,3')).toBeNull()
    expect(normalizeFiniteNumber(-0)).toBe(0)
    expect(Object.is(normalizeFiniteNumber(-0), 0)).toBe(true)
    expect(formatHighPrecisionBelowHundred(99.995)).toBe('99.995')
    expect(formatHighPrecisionBelowHundred(99.9885)).toBe('99.9885')

    expect(computeArraySum([123456789012345])).toBe(123456789012345)
    expect(computeArrayAvg([123456789012345])).toBe(123456789012345)
    expect(computeArrayMin([123456789012345])).toBe(123456789012345)
    expect(computeArrayMax([123456789012345])).toBe(123456789012345)
    expect(computeArraySum([0.1, 0.2])).toBe(0.3)

    expect(clampAndStepNumber({ current: '1,000', delta: 1, step: 1 })).toBe(1001)
    expect(clampAndStepNumber({ current: '1,000', delta: -1, step: 1 })).toBe(999)

    const ringUsd = computeMetricRingGeometry({ value: '$100', max: 200, size: 64 })
    expect(ringUsd.numericValue).toBe(100)
    expect(ringUsd.displayNumber).toBe('100')
    expect(ringUsd.clampedRatio).toBe(0.5)

    const ringCompact = computeMetricRingGeometry({ value: 123456789, max: 200000000, size: 64 })
    expect(ringCompact.displayNumber).toBe('123.5M')
    const ringLarge = computeMetricRingGeometry({ value: 123456789, max: 200000000, size: 140 })
    expect(ringLarge.displayNumber).toBe('123456789')

    const bytesScale = resolveBarColumnScale(['100KB', '2MB'])
    expect(bytesScale).toEqual({ max: 2_000_000, family: 'bytes' })
    expect(parseBarScalarWithUnit('100KB')!.value / bytesScale.max).toBeCloseTo(0.05, 4)

    const durationScale = resolveBarColumnScale(['500ms', '1.2s'])
    expect(durationScale).toEqual({ max: 1200, family: 'duration' })
    expect(parseBarScalarWithUnit('500ms')!.value / durationScale.max).toBeCloseTo(500 / 1200, 4)

    const mixedScale = resolveBarColumnScale(['500ms', '2MB'])
    expect(mixedScale).toEqual({ max: 0, family: 'mixed' })
    expect(resolveBarColumnScale(['500ms', '2MB'], 100)).toEqual({ max: 0, family: 'mixed' })
    expect(resolveBarColumnScale(['80%', '45%', 0])).toEqual({ max: 100, family: 'percent' })
    expect(resolveBarColumnScale(['120ms', '45ms', 0])).toEqual({ max: 120, family: 'duration' })
    expect(resolveBarColumnScale(['2MB', '500KB', '0'])).toEqual({
      max: 2_000_000,
      family: 'bytes',
    })
    expect(resolveBarColumnScale(['$500k', '$1.5m'])).toEqual({
      max: 1_500_000,
      family: 'magnitude',
    })
    expect(resolveBarColumnScale(['500M', '1.2B'])).toEqual({
      max: 1_200_000_000,
      family: 'magnitude',
    })
    expect(resolveBarColumnScale(['20KB', '50KB', '80KB'], 100)).toEqual({
      max: 100_000,
      family: 'bytes',
    })
    expect(resolveBarColumnScale(['100ms', '400ms', '800ms'], 500)).toEqual({
      max: 500,
      family: 'duration',
    })
    expect(resolveBarColumnScale(['100B', '400B', '800B'], 500)).toEqual({
      max: 500,
      family: 'bytes',
    })
    expect(parseBarScalarWithUnit('US$500M')?.value).toBe(500_000_000)
    expect(parseBarScalarWithUnit('$1.5T')?.value).toBe(1_500_000_000_000)

    const sumCols = [{ key: 'delta' }, { key: 'tiny' }]
    const sumRows = [
      { delta: -0.0001, tiny: -0.000001 },
      { delta: 0, tiny: 0 },
    ]
    const numKeys = detectNumericColumnKeys(sumCols, sumRows)
    const summary = computeTableNumericSummary(sumCols, sumRows, numKeys)
    expect(summary.delta).toBe('-0.0001')
    expect(summary.tiny).toBe('0')

    const curl = buildEndpointCurl({
      method: 'GET',
      path: '/users/{id}?active=true#section',
      params: [
        { name: 'page', in: 'query', example: '2' },
        { name: 'active', in: 'query', example: 'false' },
      ],
    })
    expect(curl).toContain('/users/{id}?active=true&page=2#section')
    expect(curl).not.toContain('active=false')
  })

  it('VIZ-H1/M3/H2/H3/H4: verifies bullet priority & range monotonicity, SLA 99.995 precision, histogram off-scale indicator, and calendar TZ/outlier anchoring at 276px and 240px', () => {
    for (const width of [276, 240]) {
      for (const dark of [true, false]) {
        const bulletOpt = buildChartOption(
          {
            kind: 'bullet',
            data: [{ label: 'Revenue', target: 100, actual: 80, ranges: [40, 100] }],
          },
          dark,
          width,
        ) as { series: Array<{ data: unknown[]; name?: string }> }
        const actualSeries = bulletOpt.series.find(
          (s) =>
            Array.isArray(s.data) &&
            (s.data[0] === 80 || (s.data[0] as { value?: unknown })?.value === 80),
        )
        expect(actualSeries).toBeDefined()
        const bandValues = bulletOpt.series.slice(0, 3).map((s) => Number(s.data[0]))
        expect(bandValues[0]).toBeGreaterThanOrEqual(bandValues[1]!)
        expect(bandValues[1]).toBeGreaterThanOrEqual(bandValues[2]!)

        const gaugeOpt = buildChartOption(
          { kind: 'gauge', data: [{ name: 'SLA', value: 99.995 }] },
          dark,
          width,
        ) as { series: Array<{ detail: { formatter: (v: number) => string } }> }
        expect(gaugeOpt.series[0]!.detail.formatter(99.995)).toBe('99.995')
        expect(formatCompactTickNum(99.995, 100)).toBe('99.995')

        const histOff = buildChartOption(
          {
            kind: 'histogram',
            data: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
            referenceLine: 500,
            referenceLabel: 'SLO 500',
          },
          dark,
          width,
        ) as {
          series: Array<{
            markLine?: {
              lineStyle?: { color?: string; opacity?: number }
              label?: { formatter?: () => string }
            }
          }>
        }
        expect(histOff.series[0]!.markLine?.lineStyle?.color).toBe('rgba(0,0,0,0)')
        expect(histOff.series[0]!.markLine?.lineStyle?.opacity).toBe(1)
        expect(typeof histOff.series[0]!.markLine?.label?.formatter).toBe('function')
        const offLbl = histOff.series[0]!.markLine?.label?.formatter?.() ?? ''
        expect(offLbl).toContain('SLO 500')
        expect(offLbl).toContain('>100')

        const calOpt = buildChartOption(
          {
            kind: 'calendar',
            data: [
              { date: '2026-01-05T23:30:00-05:00', value: 42 },
              { date: 63072000000, value: 88 },
            ],
          },
          dark,
          width,
        ) as { calendar: { range: [string, string] }; series: Array<{ data: [string, number][] }> }
        expect(calOpt.calendar.range[0].startsWith('2026-')).toBe(true)
        expect(calOpt.series[0]!.data).toEqual([['2026-01-06', 42]])
      }
    }

    expect(normalizeIsoDate('2026-01-05T23:30:00-05:00')).toBe('2026-01-06')
    expect(normalizeIsoDate('2026-1-5T23:30:00-05:00')).toBe('2026-01-06')
    expect(normalizeIsoDate('2026-01-05')).toBe('2026-01-05')
    expect(normalizeIsoDate(63072000000)).toBe('1972-01-01')
    expect(normalizeIsoDate('2026-02-31T00:00:00Z')).toBeNull()
    expect(() =>
      buildChartOption(
        {
          kind: 'calendar',
          data: [
            { date: '1000-01-01', value: 1 },
            { date: '1001-01-01', value: 2 },
            { date: '1005-01-01', value: 1 },
          ],
        },
        true,
        276,
      ),
    ).not.toThrow()
  })

  it('A11Y-H1 & SHELL-M4: guards IME composition helper and recognizes read-only /a2ui status text', () => {
    expect(isImeComposingEvent({ isComposing: true })).toBe(true)
    expect(isImeComposingEvent({ keyCode: 229 })).toBe(true)
    expect(isImeComposingEvent({ nativeEvent: { isComposing: true } })).toBe(true)
    expect(isImeComposingEvent({ nativeEvent: { keyCode: 229 } })).toBe(true)
    expect(isImeComposingEvent({ isComposing: false, keyCode: 13 })).toBe(false)

    expect(isA2uiStatusReadOnlyText(HOST_MESSAGES.zh.statusEnabled)).toBe(true)
    expect(isA2uiStatusReadOnlyText(HOST_MESSAGES.en.statusDisabled)).toBe(true)
    expect(isA2uiStatusReadOnlyText(HOST_MESSAGES.zh.enabledStatus)).toBe(false)
    expect(isA2uiStatusReadOnlyText(HOST_MESSAGES.en.disabledStatus)).toBe(false)

    const snapWithStatusOnly = {
      order: ['c1'],
      nodes: new Map([
        [
          'c1',
          {
            kind: 'command',
            anchorSeq: 1,
            data: {
              name: 'a2ui',
              seq: 1,
              outcome: { kind: 'success', text: HOST_MESSAGES.zh.statusEnabled },
            },
          },
        ],
      ]),
    }
    expect(resolveLatestA2uiCommandState(snapWithStatusOnly)).toBeNull()
  })
})
