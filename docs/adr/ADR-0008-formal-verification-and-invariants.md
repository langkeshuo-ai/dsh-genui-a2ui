# ADR-0008: Formal Verification (TLA+), Path-Encoded Boundaries, Architectural Invariants & Bundle Ratchet

- **Status**: Accepted
- **Date**: 2026-11-22
- **Related**: [ADR-0001](./ADR-0001-four-chunk-bundle-and-private-zod.md), [ADR-0002](./ADR-0002-zero-useeffect-react-architecture.md), [ADR-0006](./ADR-0006-security-boundaries-and-sanitization.md), [ADR-0007](./ADR-0007-narrow-container-layout-and-echarts-collision.md)

## Context

Across `v0.4.1–v0.4.6`, four classes of defects recurred across modules even with strong unit-test coverage:

1. **Concurrent / async state-machine interleavings**: `PendingAskRegistry` settlement vs timeout/abort/rollback, `chunk-loader.ts` Mermaid cache error-poisoning / permanent skeleton / LRU oversizing, multi-turn `deleteSurface` + partial superseding + stream self-heal, and nested Modal/Popover LIFO `Escape` handling.
2. **Cross-file pattern regressions**: CSS `@container` self-queries, lone `@media (max-width)` rules without `@container`, direct `localStorage` or `window.addEventListener('keydown')` calls bypassing centralized guards, raw `<input type="date">`, or HTML tags inside ECharts `richText` tooltips.
3. **Implicit cold-boot vs lazy-runtime boundaries**: Shell and runtime modules previously lived side-by-side in `src/client/`, surfacing accidental cold-boot dependency leaks only at bundle time.
4. **Unratcheted lazy chunk growth**: Only `lib/client.js` raw bytes had a hard build gate, leaving gzip size and the other 4 outputs (`lib/index.js`, `lib/client.runtime.js`, `lib/client.echarts.js`, `lib/client.mermaid.js`) without automated regression limits.

## Decisions

### 1. TLA+ Formal Verification for the 4 Core Concurrent State Machines

All 4 concurrent subsystems are modeled in `specs/*.tla` + `specs/*.cfg` and verified exhaustively with TLC (`scripts/verify-tla.mjs`, `npm run verify:tla`, governed by `.agents/skills/formal-verify/SKILL.md`):

```mermaid
flowchart LR
  subgraph Ask["AskLifecycle (specs/AskLifecycle.tla)"]
    A1["idle"] -->|"StartAsk"| A2["waiting + UI open"]
    A2 -->|"UserSubmit"| A3["UI submitting + inFlight"]
    A3 -->|"DispatchFailRollback"| A2
    A3 -->|"ServerSettle(exact callId)"| A4["answered / skipped"]
    A2 -->|"Timeout / Abort / Supersede / Dispose"| A5["terminal (activePending cleared)"]
  end

  subgraph Cache["ChunkAndMermaidCache (specs/ChunkAndMermaidCache.tla)"]
    C1["unloaded / cache=none"] -->|"Subscribe -> DebounceFire"| C2["loading + inflight"]
    C2 -->|"ChunkLoadOk -> RenderOk"| C3["cache=ok (LRU protected while subs>0)"]
    C2 -->|"Fail (subs>0)"| C4["cache=error (RetryKey / remount clears)"]
    C2 -->|"Fail (subs=0)"| C1
    C3 -->|"Unsubscribe to 0 & size>MaxCache"| C5["trimIdleMermaidCache()"]
  end
```

```mermaid
flowchart LR
  subgraph Turn["SurfaceTurnLifecycle (specs/SurfaceTurnLifecycle.tla)"]
    T1["idle/closed"] -->|"StreamStart"| T2["streaming (errorTripped=false)"]
    T2 -->|"StreamReject"| T3["rejected (errorTripped=true)"]
    T3 -->|"StreamSelfHeal (gen++)"| T2
    T2 -->|"ToolSettleAnswer"| T4["result_open (ToolView holds answer)"]
    T4 -->|"CloseAnswerTurn / CommitDock"| T5["closed (TurnTail / Dock visible)"]
    T5 -->|"DeleteSurface"| T6["deleted (dockVisible & draft cleared)"]
  end

  subgraph Stack["OverlayEscapeStack (specs/OverlayEscapeStack.tla)"]
    S1["empty (focus=page, listener=off)"] -->|"OpenModal / OpenPopover / OpenFullscreen"| S2["LIFO stack (listener=on, focus=top)"]
    S2 -->|"TriggerLocalFunctionAction"| S2
    S2 -->|"ScrollTriggerOutOfView"| S3["remove popover only"]
    S2 -->|"PressEscape (LIFO top pop)"| S1
  end
```

**First real bug caught by TLC**: Running `ChunkAndMermaidCache.tla` immediately produced an 8-step counterexample violating `BoundedIdleCache`: when `> MAX_MERMAID_CACHE_ENTRIES` diagrams were simultaneously mounted (legitimately bypassing LRU eviction while active) and subsequently unmounted, `subscribeMermaidDiagram`'s cleanup function never trimmed `mermaidDiagramCache` back to `MAX_MERMAID_CACHE_ENTRIES`. Fixed in `src/client/chunk-loader.ts` via shared `trimIdleMermaidCache()` invoked on both write and zero-subscriber unmount.

### 2. Context-Encoded Directory Boundaries & Biome Overrides

- Cold-boot shell modules live explicitly in `src/client/shell/` (plus `src/client/index.ts`).
- Lazy runtime modules live explicitly in `src/client/runtime/` (`SurfaceView.tsx`, `streaming.ts`, `ErrorBoundary.tsx`).
- Pure/isomorphic logic lives in `src/shared/` and `src/client/catalog/*-helpers.ts`.
- `biome.json` `overrides` and `scripts/check-invariants.mjs` enforce these boundaries at lint/edit time rather than waiting for bundle failure.

### 3. 12-Rule AST & CSS Architectural Invariant Gate

`scripts/check-invariants.mjs` (integrated into `npm run lint` and CI) enforces 12 static invariants derived from historical regressions: `css-media-requires-container`, `css-no-container-self-query`, `no-direct-localstorage`, `no-direct-window-keydown`, `no-raw-native-date-input`, `no-html-in-echarts-richtext`, `no-useeffect-outside-dom-hooks`, `pure-module-isolation`, `shell-runtime-boundary`, `security-no-dangerous-sinks`, `locale-key-parity`, and `no-weight-full-width-override`.

### 4. 5-Chunk Raw + Gzip Bundle Budget Ratchet & Deterministic Replay / Visual QA Automation

- `.bundle-budget.json` + `scripts/check-bundle-budget.mjs` + `build/preset.ts` enforce both raw and gzip (`level: 9`) budgets across all 5 build outputs (`index.js`, `client.js`, `client.runtime.js`, `client.echarts.js`, `client.mermaid.js`), with `--ratchet` for monotonic tightening.
- `tests/deterministic-replay-fuzz.spec.ts` verifies random-chunk streaming equivalence across all 32 showcases, deterministic multi-turn replay, linear-time compiler/security fuzzing, and `240px` ultra-narrow layout math.
- `.eval-baseline.json` + `scripts/eval-llm.mjs --check-thresholds` gate skill routing/compile KPIs.
- `scripts/visual-qa-bot.mjs` automates headless Chrome CDP DOM-geometry auditing (Dark & Light) and `screenshots.json` capture with zero external npm dependencies.

## Consequences

- Regressions in concurrency, CSS container queries, cold-boot boundaries, locale parity, and bundle size fail fast in `npm run lint`, `npm run build`, `npm test`, and `npm run verify:tla:strict`.
- Adding a new concurrent state machine or fixing a recurring bug pattern follows the flywheel: reproduce via TLA+ or AST rule → fix code → lock invariant permanently.

## 2026-11-26 Audit & Sync Addendum

Following `v0.5.6–v0.5.9` (including [ADR-0009](./ADR-0009-modular-chunks-streaming-perf-and-catalog-convergence.md)), a formal drift audit uncovered and resolved two structural gaps:

1. **Strict CI/Release TLC Enforcement**: `.github/workflows/ci.yml` and `.github/workflows/release.yml` previously ran `npm run verify:tla` without `--download --strict`, causing TLC to silently skip whenever `tla2tools.jar` was uncached on hosted runners. Added `npm run verify:tla:strict` (`node scripts/verify-tla.mjs --download --strict`), `actions/cache@v4` for `~/.cache/tla`, Windows `java.exe` / `JAVA_HOME_*` lookup, and comma-safe TLC state-count parsing.
2. **Spec-to-Code Re-Alignment & Mutation Proofs**:
   - `AskLifecycle.tla`: modeled indefinite waits (`timeout: -1`, `hasTimeout[c]`) and per-session pending capacity (`MaxPending`), adding `PendingWithinCapacity`, `IndefiniteAskNeverTimesOut`, `BoundedWaitingEventuallyResolves`, and `InFlightMessageEventuallyDrains`.
   - `SurfaceTurnLifecycle.tla`: modeled cross-session draft flush (`SwitchSession` + `NoCrossSessionDirtyDraft`) and per-widget `ErrorBoundary` isolation (`WidgetRenderFail`, `WidgetErrorIsolatedFromRoot`, `DeletedHasNoWidgetError`, and `resetKey` reset on `StreamAbortToClosed`).
   - `OverlayEscapeStack.tla`: modeled unmanaged host overlay nesting (`OpenHostOverlay`, `FocusUnmanagedHost`, `PressEscapeInUnmanagedHost`) and modal-to-portal-popover Tab focus trapping (`TabInModalWithPortalPopover`, `UnmanagedHostFocusRequiresOpenHost`, `HostOverlayDoesNotBlockNestedManaged`, `PortalTabKeepsPopoverFocus`).
   - `ChunkAndMermaidCache.tla`: verified `in sync` against refactored `createLazyChunkStore` (`runtime`/`streaming`/`echarts`) and Mermaid LRU cache.
   - All newly added invariants were verified able-to-fail via scratch mutation checks before advancing the Sync Anchor in `.agents/skills/formal-verify/SKILL.md`.

## 2026-12-02 Non-Vacuous Invariant Cleanup & Sync Anchor Guard

Following the `v0.5.14` pstack architecture audit:

1. **Removed vacuous invariants**: Removed `NoSecretLeak` from `AskLifecycle.{tla,cfg}` (where `settledWithSecret` and `redactedOnSettle` updated identically in one atomic branch; payload redaction is verified by unified unit tests and repo-wide `redaction-kv-helper-parity`) and removed `lastAction`-only tautologies `PortalTabKeepsPopoverFocus` and `LocalActionNeverClosesModal` from `OverlayEscapeStack.{tla,cfg}`.
2. **Strengthened `SurfaceTurnLifecycle.tla`**: Parameterized `SwitchSession(nextStream)` over `{"idle", "streaming"}` to model switching from an editable session directly into a streaming or read-only session (matching the flush-before-cancel fix in `src/client/runtime/SurfaceView.tsx`), verified via scratch mutation testing against `NoCrossSessionDirtyDraft`.
3. **Locked Sync Matrix paths**: Replaced the deleted `src/client/catalog/P0Widgets.tsx` reference in `.agents/skills/formal-verify/SKILL.md` with current overlay sources and added a path-existence assertion in `tests/formal-specs.spec.ts` so future refactors fail fast on stale formal-spec paths.

## 2026-12-15 Open-Turn Answer Handoff Sync (`result_open`)

Following GitHub issue #31 (`A2uiToolView` -> `A2uiTurnTailView` handoff during `tool/result` -> `turn/end`):

1. **Counterexample-driven spec extension**: Added `streamState = "result_open"`, `pendingAnswer`, `toolViewSurfaces`, `turnTailVisible`, `ToolSettleAnswer`, `MoveAnswerToDock`, and `CloseAnswerTurn` to `specs/SurfaceTurnLifecycle.tla` plus invariants `NoDualAnswerMount` and `NoAnswerBlackoutGap`. Confirmed first with TLC that collapsing `toolViewSurfaces` on `ToolSettleAnswer` violates `NoAnswerBlackoutGap` in 3 states (`Init -> StreamStart -> ToolSettleAnswer`).
2. **Code + model convergence**: Kept open-turn `placement="answer"` surfaces alive in `src/client/shell/ToolView.tsx` (`live-settled`) until `isTurnClosedForCall` turns `true` or same-turn supersede occurs, gated `src/client/shell/TurnTailView.tsx` off open turns, preserved `SurfaceModel` identity across semantically equivalent streaming/coalesced reconciles in `src/client/runtime/SurfaceView.tsx`, and added layout-synchronous one-shot handoff animation suppression in `src/client/dom-hooks.ts`.
