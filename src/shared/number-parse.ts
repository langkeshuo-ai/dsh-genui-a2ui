const CURRENCY_PREFIX_STRIP_RE = /^(?:(?:US|CA|AU|HK|NT|SG|NZ|MX|CN)\s*)?[¥$€£₹₩]\s*/i
const PLAIN_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const GROUPED_NUMBER_RE =
  /^(\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+|\d{1,3}(?:_\d{3})+)(\.\d*)?(?:[eE][+-]?\d+)?$/

export function parseHumanNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  let text = value.trim().replace(/\u2212/g, '-')
  if (text === '') return null
  let sign = ''
  if (text[0] === '+' || text[0] === '-') {
    sign = text[0]!
    text = text.slice(1).trim()
  }
  text = text.replace(CURRENCY_PREFIX_STRIP_RE, '')
  if (text.endsWith('%')) {
    text = text.slice(0, -1).trim()
  }
  if (text === '') return null
  let compact = text
  if (!PLAIN_NUMBER_RE.test(text)) {
    if (!GROUPED_NUMBER_RE.test(text)) return null
    compact = text.replace(/[, _]/g, '')
  }
  const num = Number(`${sign}${compact}`)
  return Number.isFinite(num) ? (num === 0 ? 0 : num) : null
}

export function normalizeFiniteNumber(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0
  if (Number.isSafeInteger(value)) return value
  const rounded = Number(value.toPrecision(14))
  return rounded === 0 ? 0 : rounded
}

export function formatHighPrecisionBelowHundred(value: number): string {
  const abs = Math.abs(value)
  if (!(abs > 99.9 && abs < 100)) {
    return String(normalizeFiniteNumber(value))
  }
  for (const digits of [4, 5, 6]) {
    const cand = Number(value.toFixed(digits))
    if (Math.abs(cand) < 100) return String(cand)
  }
  return String(Math.trunc(value * 1e6) / 1e6)
}
