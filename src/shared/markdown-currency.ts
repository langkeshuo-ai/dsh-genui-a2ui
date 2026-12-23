const CURRENCY_PREFIX_RE = /(?:^|[^A-Za-z0-9_])(?:US|CA|AU|HK|NT|SG|NZ|MX|[RCAS])$/

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function isWsCode(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13
}

function isCurrencyMagnitudeSuffix(text: string, idx: number): boolean {
  const ch = text[idx]
  if (
    ch !== 'k' &&
    ch !== 'K' &&
    ch !== 'm' &&
    ch !== 'M' &&
    ch !== 'b' &&
    ch !== 'B' &&
    ch !== 't' &&
    ch !== 'T' &&
    ch !== 'w' &&
    ch !== 'W'
  ) {
    return false
  }
  const next = text.charCodeAt(idx + 1)
  return Number.isNaN(next) || !isAsciiAlpha(next)
}

function hasCjk(text: string, start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) {
    const c = text.charCodeAt(i)
    if (c >= 0x3400 && c <= 0x9fff) return true
  }
  return false
}

function findClosingCodeSpan(text: string, from: number, ticks: number): number {
  let idx = from
  while (idx < text.length) {
    if (text[idx] === '`') {
      let run = 1
      while (idx + run < text.length && text[idx + run] === '`') run += 1
      if (run === ticks) return idx
      idx += run
      continue
    }
    idx += 1
  }
  return -1
}

function findInlineClosingDollar(text: string, start: number): number {
  let i = start
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\n') return -1
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`') {
      let ticks = 1
      while (text[i + ticks] === '`') ticks += 1
      const close = findClosingCodeSpan(text, i + ticks, ticks)
      if (close === -1) return -1
      i = close + ticks
      continue
    }
    if (ch === '$') {
      if (text[i + 1] === '$') return -1
      return i
    }
    i += 1
  }
  return -1
}

function looksLikeInlineMathFromDigit(text: string, dollarIdx: number): boolean {
  const prefixSlice = text.slice(Math.max(0, dollarIdx - 4), dollarIdx)
  if (CURRENCY_PREFIX_RE.test(prefixSlice)) return false

  const closeIdx = findInlineClosingDollar(text, dollarIdx + 1)
  if (closeIdx === -1) return false
  if (closeIdx > dollarIdx + 1 && isWsCode(text.charCodeAt(closeIdx - 1))) return false
  if (closeIdx + 1 < text.length && isAsciiDigit(text.charCodeAt(closeIdx + 1))) return false
  if (hasCjk(text, dollarIdx + 1, closeIdx)) return false

  let j = dollarIdx + 1
  while (j < closeIdx && (isAsciiDigit(text.charCodeAt(j)) || text[j] === ',' || text[j] === '.')) {
    j += 1
  }
  if (j >= closeIdx) {
    const rawNum = text.slice(dollarIdx + 1, closeIdx)
    return /^\d+(?:\.\d+)?$/.test(rawNum)
  }

  const afterNum = text[j]!
  if (afterNum === '^' || afterNum === '_' || afterNum === '\\') return true
  if (isAsciiAlpha(text.charCodeAt(j))) {
    if (isCurrencyMagnitudeSuffix(text, j)) {
      const rest = text.slice(j + 1, closeIdx).trim()
      if (rest === '' || !/^[=<>^_\\+\-*/]/.test(rest)) return false
    }
    return true
  }
  const tail = text.slice(j, closeIdx)
  return /[=<>^_\\]/.test(tail) || /^\s*[+\-*/]\s*[A-Za-z0-9(\\]/.test(tail)
}

function leadingIndentColumns(line: string): number {
  let cols = 0
  for (let idx = 0; idx < line.length; idx += 1) {
    const c = line[idx]
    if (c === ' ') {
      cols += 1
    } else if (c === '\t') {
      cols += 4 - (cols % 4)
    } else {
      break
    }
  }
  return cols
}

const LIST_MARKER_LINE_RE = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)/
const LEAF_BLOCK_LINE_RE = /^\s{0,3}(?:#{1,6}(?:\s|$)|(?:[-*_]\s*){3,}$)/

export function escapeCurrencyDollarsForMarkdown(text: string): string {
  if (!text.includes('$')) return text

  let out = ''
  let i = 0
  const len = text.length
  let prevLineAllowsIndentedCode = true
  let inListBlock = false

  while (i < len) {
    const ch = text[i]!

    if (i === 0 || text[i - 1] === '\n') {
      const nl = text.indexOf('\n', i)
      const lineEnd = nl === -1 ? len : nl
      const lineNext = nl === -1 ? len : nl + 1
      const lineSlice = text.slice(i, lineEnd)
      if (lineSlice.trim() === '') {
        out += text.slice(i, lineNext)
        i = lineNext
        prevLineAllowsIndentedCode = !inListBlock
        continue
      }
      const indentCols = leadingIndentColumns(lineSlice)
      if (prevLineAllowsIndentedCode && !inListBlock && indentCols >= 4) {
        out += text.slice(i, lineNext)
        i = lineNext
        prevLineAllowsIndentedCode = true
        continue
      }
      if (LIST_MARKER_LINE_RE.test(lineSlice)) {
        inListBlock = true
        prevLineAllowsIndentedCode = false
      } else if (inListBlock && indentCols >= 2) {
        prevLineAllowsIndentedCode = false
      } else {
        inListBlock = false
        prevLineAllowsIndentedCode = LEAF_BLOCK_LINE_RE.test(lineSlice)
      }
      let indent = 0
      while (indent < 3 && i + indent < len && text[i + indent] === ' ') indent += 1
      const fenceStart = i + indent
      const fenceChar = text[fenceStart]
      if (
        (fenceChar === '`' || fenceChar === '~') &&
        text[fenceStart + 1] === fenceChar &&
        text[fenceStart + 2] === fenceChar
      ) {
        let fenceLen = 3
        while (fenceStart + fenceLen < len && text[fenceStart + fenceLen] === fenceChar) {
          fenceLen += 1
        }
        const firstNl = text.indexOf('\n', fenceStart + fenceLen)
        const infoString =
          firstNl === -1
            ? text.slice(fenceStart + fenceLen)
            : text.slice(fenceStart + fenceLen, firstNl)
        const isValidFence = fenceChar === '~' || !infoString.includes('`')
        if (isValidFence) {
          const fence = fenceChar.repeat(fenceLen)
          if (firstNl === -1) {
            out += text.slice(i)
            break
          }
          let search = firstNl + 1
          let closeEnd = len
          while (search < len) {
            const innerNl = text.indexOf('\n', search)
            const innerLineEnd = innerNl === -1 ? len : innerNl
            const trimmed = text.slice(search, innerLineEnd).trim()
            if (trimmed.startsWith(fence) && trimmed.replaceAll(fenceChar, '') === '') {
              closeEnd = innerNl === -1 ? len : innerNl + 1
              break
            }
            if (innerNl === -1) break
            search = innerNl + 1
          }
          out += text.slice(i, closeEnd)
          i = closeEnd
          prevLineAllowsIndentedCode = true
          continue
        }
      }
    }

    if (ch === '`') {
      let ticks = 1
      while (i + ticks < len && text[i + ticks] === '`') ticks += 1
      const close = findClosingCodeSpan(text, i + ticks, ticks)
      if (close !== -1) {
        out += text.slice(i, close + ticks)
        i = close + ticks
        continue
      }
      out += '`'.repeat(ticks)
      i += ticks
      continue
    }

    if (ch === '\\' && i + 1 < len) {
      out += text.slice(i, i + 2)
      i += 2
      continue
    }

    if (ch === '$' && text[i + 1] === '$') {
      const close = text.indexOf('$$', i + 2)
      if (close !== -1) {
        out += text.slice(i, close + 2)
        i = close + 2
        continue
      }
      out += '$$'
      i += 2
      continue
    }

    if (ch === '$' && i + 1 < len && isAsciiDigit(text.charCodeAt(i + 1))) {
      if (!looksLikeInlineMathFromDigit(text, i)) {
        out += '\\$'
        i += 1
        continue
      }
      const closeIdx = findInlineClosingDollar(text, i + 1)
      if (closeIdx !== -1) {
        out += text.slice(i, closeIdx + 1)
        i = closeIdx + 1
        continue
      }
    }

    out += ch
    i += 1
  }

  return out
}
