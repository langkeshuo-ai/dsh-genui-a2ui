import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Window } from 'happy-dom'

const rootDir = resolve(import.meta.dirname, '..')
const builtMermaidPath = resolve(rootDir, 'lib/client.mermaid.js')
const builtCode = readFileSync(builtMermaidPath, 'utf8')

const win = new Window()
const prevWindow = globalThis.window
const prevDocument = globalThis.document
const prevLoader = globalThis.__ModuleLoader__

globalThis.window = win
globalThis.document = win.document

let loadedExports = null
win.__ModuleLoader__ = {
  load(def) {
    loadedExports = def.factory((id) => {
      throw new Error(`Unexpected runtime require in mermaid chunk: ${id}`)
    })
  },
}
globalThis.__ModuleLoader__ = win.__ModuleLoader__

try {
  new Function(builtCode)()
  if (!loadedExports || typeof loadedExports.renderMermaidDiagram !== 'function') {
    throw new Error('lib/client.mermaid.js did not export renderMermaidDiagram')
  }
  if (typeof loadedExports.scopeMermaidStyleRules !== 'function') {
    throw new Error('lib/client.mermaid.js did not export scopeMermaidStyleRules')
  }
  const attack =
    '<svg id="m1"><rect style="\\70 osition:fixed; &#x70;osition:fixed; \\69 nset:0; \\7a -index:99999; fill:#ef4444"></rect></svg>'
  const cleaned = loadedExports.scopeMermaidStyleRules(attack, 'm1')
  if (/position|inset|z-index|\\70|&#x70;/i.test(cleaned) || !cleaned.includes('fill:#ef4444')) {
    throw new Error(`Built mermaid sanitizer failed allowlist check: ${cleaned}`)
  }

  const mermaidMod = await import('mermaid')
  const mermaid = mermaidMod.default
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' })
  const samples = [
    'graph TD\nA[Start]-->B[Done]',
    'sequenceDiagram\nAlice->>Bob: Hi',
    'classDiagram\nClass01 <|-- Class02',
    'stateDiagram-v2\n[*] --> Active',
    'erDiagram\nUSER ||--o{ ORDER : places',
    'pie title Share\n"A" : 60\n"B" : 40',
    'gantt\ntitle Plan\nsection S1\nTask :a1, 2026-01-01, 3d',
    'mindmap\n  root((Core))\n    ChildA\n    ChildB',
  ]
  for (const code of samples) {
    const ok = await mermaid.parse(code)
    if (!ok) {
      throw new Error(`Unmocked mermaid.parse failed for:\n${code}`)
    }
  }
  console.log(
    `[check-mermaid-smoke] OK: loaded built lib/client.mermaid.js, verified CSS allowlist, and parsed ${samples.length} unmocked Mermaid diagram kinds.`,
  )
} finally {
  if (prevLoader === undefined) delete globalThis.__ModuleLoader__
  else globalThis.__ModuleLoader__ = prevLoader
  if (prevWindow === undefined) delete globalThis.window
  else globalThis.window = prevWindow
  if (prevDocument === undefined) delete globalThis.document
  else globalThis.document = prevDocument
  await win.close()
}
