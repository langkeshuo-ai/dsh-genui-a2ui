import { memo, useState, type KeyboardEvent, type ReactNode } from 'react'

import {
  type ArchGraphSpec,
  type ArchGraphStatus,
  validateArchGraphSpec,
} from '../../shared/arch-graph-spec.ts'

interface FenceProps {
  readonly lang: string
  readonly code: string
  readonly streaming?: boolean
}

const STATUS_STYLE: Record<ArchGraphStatus, { label: string; token: string; glyph: string }> = {
  pending: { label: '排队中', token: '--dsw-alias-state-idle-primary', glyph: '○' },
  running: { label: '执行中', token: '--dsw-alias-brand-primary', glyph: '◐' },
  completed: { label: '已完成', token: '--dsw-alias-state-success-primary', glyph: '●' },
  failed: { label: '调用失败', token: '--dsw-alias-state-error-primary', glyph: '×' },
  stopped: { label: '已停止', token: '--dsw-alias-state-warn-primary', glyph: '■' },
  skipped: { label: '已跳过', token: '--dsw-alias-state-idle-primary', glyph: '⊘' },
}

const METRICS = {
  nodeWidth: 210,
  nodeHeight: 110,
  gap: 56,
  padding: 24,
  depthGapTree: 64,
  depthGapLeftRight: 80,
} as const

const tokenVar = (token: string) => `var(${token})`

const statusLabel = (status: ArchGraphStatus): string =>
  STATUS_STYLE[status]?.label ?? STATUS_STYLE.pending.label

interface PlacedNode {
  readonly node: ArchGraphSpec['nodes'][number]
  readonly depth: number
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
}

interface Layout {
  readonly direction: 'tree' | 'leftright'
  readonly nodes: readonly PlacedNode[]
  readonly edges: readonly { readonly fromId: string; readonly toId: string }[]
  readonly width: number
  readonly height: number
}

function resolveLayout(spec: ArchGraphSpec): Layout {
  const byId = new Map<string, ArchGraphSpec['nodes'][number]>()
  for (const node of spec.nodes) byId.set(node.id, node)
  const depths = new Map<string, number>()
  const visiting = new Set<string>()
  const depthOf = (id: string): number => {
    const cached = depths.get(id)
    if (cached !== undefined) return cached
    if (visiting.has(id)) return 0
    visiting.add(id)
    const node = byId.get(id)
    let depth = 0
    for (const dep of node?.dependsOn ?? []) {
      if (!byId.has(dep)) continue
      depth = Math.max(depth, depthOf(dep) + 1)
    }
    visiting.delete(id)
    depths.set(id, depth)
    return depth
  }
  for (const node of spec.nodes) depthOf(node.id)

  const layers = new Map<number, ArchGraphSpec['nodes'][number][]>()
  for (const node of spec.nodes) {
    const depth = depths.get(node.id) ?? 0
    const bucket = layers.get(depth)
    if (bucket) bucket.push(node)
    else layers.set(depth, [node])
  }
  const orderedDepths = [...layers.keys()].sort((a, b) => a - b)
  const maxDepth = orderedDepths.length > 0 ? (orderedDepths[orderedDepths.length - 1] ?? 0) : 0
  let widest = 1
  for (const depth of orderedDepths) widest = Math.max(widest, layers.get(depth)?.length ?? 1)

  const nodes: PlacedNode[] = []
  let width = 0
  let height = 0
  if (spec.direction === 'leftright') {
    for (const depth of orderedDepths) {
      const bucket = layers.get(depth) ?? []
      bucket.forEach((node, index) => {
        nodes.push({
          node,
          depth,
          box: {
            x: METRICS.padding + depth * (METRICS.nodeWidth + METRICS.depthGapLeftRight),
            y: METRICS.padding + index * (METRICS.nodeHeight + METRICS.gap),
            w: METRICS.nodeWidth,
            h: METRICS.nodeHeight,
          },
        })
      })
    }
    width =
      METRICS.padding * 2 +
      (maxDepth + 1) * METRICS.nodeWidth +
      maxDepth * METRICS.depthGapLeftRight
    height = METRICS.padding * 2 + widest * METRICS.nodeHeight + (widest - 1) * METRICS.gap
  } else {
    for (const depth of orderedDepths) {
      const bucket = layers.get(depth) ?? []
      bucket.forEach((node, index) => {
        nodes.push({
          node,
          depth,
          box: {
            x: METRICS.padding + index * (METRICS.nodeWidth + METRICS.gap),
            y: METRICS.padding + depth * (METRICS.nodeHeight + METRICS.depthGapTree),
            w: METRICS.nodeWidth,
            h: METRICS.nodeHeight,
          },
        })
      })
    }
    width = METRICS.padding * 2 + widest * METRICS.nodeWidth + (widest - 1) * METRICS.gap
    height =
      METRICS.padding * 2 + (maxDepth + 1) * METRICS.nodeHeight + maxDepth * METRICS.depthGapTree
  }

  const edges: { fromId: string; toId: string }[] = []
  for (const node of spec.nodes) {
    for (const dep of node.dependsOn ?? []) edges.push({ fromId: dep, toId: node.id })
  }
  return { direction: spec.direction, nodes, edges, width, height }
}

function edgePath(from: PlacedNode, to: PlacedNode, direction: Layout['direction']): string {
  const f = from.box
  const t = to.box
  if (direction === 'leftright') {
    const x1 = f.x + f.w
    const y1 = f.y + f.h / 2
    const x2 = t.x
    const y2 = t.y + t.h / 2
    const midX = x1 + (x2 - x1) / 2
    return `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`
  }
  const x1 = f.x + f.w / 2
  const y1 = f.y + f.h
  const x2 = t.x + t.w / 2
  const y2 = t.y
  const midY = y1 + (y2 - y1) / 2
  return `M ${x1} ${y1} V ${midY} H ${x2} V ${y2}`
}

function ArchGraphBody({ spec }: { spec: ArchGraphSpec }): ReactNode {
  const layout = resolveLayout(spec)
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  const toggle = (id: string) => setSelectedId((prev) => (prev === id ? undefined : id))

  const byId = new Map<string, PlacedNode>()
  for (const placed of layout.nodes) byId.set(placed.node.id, placed)
  const selected = selectedId === undefined ? undefined : byId.get(selectedId)

  const onKeyDown = (event: KeyboardEvent<Element>, id: string) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    toggle(id)
  }

  const edgeNodes = layout.edges.map((edge, index) => {
    const from = byId.get(edge.fromId)
    const to = byId.get(edge.toId)
    if (from === undefined || to === undefined) return null
    return (
      <path
        key={`${edge.fromId}-${edge.toId}-${index}`}
        d={edgePath(from, to, layout.direction)}
        fill="none"
        stroke={tokenVar('--dsw-alias-border-l2')}
        strokeWidth={1.2}
      />
    )
  })

  const nodeNodes = layout.nodes.map((placed) => {
    const style = STATUS_STYLE[placed.node.status] ?? STATUS_STYLE.pending
    const isActive = selectedId === placed.node.id
    return (
      <g
        key={placed.node.id}
        role="button"
        tabIndex={0}
        aria-label={`${placed.node.label} · ${statusLabel(placed.node.status)}`}
        aria-pressed={isActive}
        style={{ cursor: 'pointer' }}
        onClick={() => toggle(placed.node.id)}
        onKeyDown={(event) => onKeyDown(event, placed.node.id)}
      >
        <rect
          x={placed.box.x}
          y={placed.box.y}
          width={placed.box.w}
          height={placed.box.h}
          rx={8}
          fill={tokenVar('--dsw-alias-bg-layer-2')}
          stroke={tokenVar(style.token)}
          strokeWidth={isActive ? 2.5 : 1}
        />
        <text
          x={placed.box.x + 12}
          y={placed.box.y + 24}
          fill={tokenVar('--dsw-alias-label-primary')}
          fontSize={13}
          fontWeight={600}
        >
          {placed.node.label}
        </text>
        <text
          x={placed.box.x + 12}
          y={placed.box.y + 44}
          fill={tokenVar('--dsw-alias-label-secondary')}
          fontSize={11}
        >
          {`${style.glyph} ${statusLabel(placed.node.status)}`}
        </text>
        {placed.node.role === undefined ? null : (
          <text
            x={placed.box.x + 12}
            y={placed.box.y + 62}
            fill={tokenVar('--dsw-alias-label-secondary')}
            fontSize={11}
          >
            {placed.node.role}
          </text>
        )}
      </g>
    )
  })

  const detail =
    selected === undefined ? null : (
      <aside
        aria-live="polite"
        style={{
          borderLeft: `1px solid ${tokenVar('--dsw-alias-border-l1')}`,
          paddingLeft: 12,
          color: tokenVar('--dsw-alias-label-secondary'),
          fontSize: 12,
          overflowY: 'auto',
          maxHeight: 520,
        }}
      >
        <div
          style={{
            color: tokenVar('--dsw-alias-label-primary'),
            fontWeight: 600,
            fontSize: 13,
            marginBottom: 6,
          }}
        >
          {selected.node.label}
        </div>
        <div style={{ marginBottom: 8 }}>
          {`${statusLabel(selected.node.status)}${selected.node.role === undefined ? '' : ` · ${selected.node.role}`}`}
        </div>
        {selected.node.detail === undefined ? null : (
          <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{selected.node.detail}</p>
        )}
        {(selected.node.dependsOn ?? []).length === 0 ? null : (
          <p style={{ margin: '8px 0 0' }}>
            {`上游：${(selected.node.dependsOn ?? []).join('、')}`}
          </p>
        )}
      </aside>
    )

  return (
    <figure
      data-arch-graph=""
      style={{
        display: 'grid',
        gridTemplateColumns: selected === undefined ? '1fr' : 'minmax(0,1fr) 280px',
        gap: 12,
        margin: 0,
        border: `1px solid ${tokenVar('--dsw-alias-border-l1')}`,
        borderRadius: 12,
        background: tokenVar('--dsw-alias-bg-layer-1'),
        padding: 12,
      }}
    >
      {spec.title === undefined ? null : (
        <figcaption
          style={{
            gridColumn: '1 / -1',
            color: tokenVar('--dsw-alias-label-primary'),
            fontWeight: 600,
            fontSize: 13,
          }}
        >
          {spec.title}
        </figcaption>
      )}
      <svg
        role="group"
        aria-label={spec.title === undefined ? '架构图' : spec.title}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        style={{ width: '100%', height: 'auto', maxHeight: 520 }}
      >
        <g aria-hidden>{edgeNodes}</g>
        {nodeNodes}
      </svg>
      {detail}
    </figure>
  )
}

export const ArchGraphFenceRuntime = memo(function ArchGraphFenceRuntime(
  props: FenceProps,
): ReactNode {
  const code = props.code || ''
  if (props.streaming) {
    return (
      <div
        role="status"
        style={{ color: tokenVar('--dsw-alias-label-secondary'), fontSize: 12 }}
      >
        {'架构图解析中…'}
      </div>
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(code)
  } catch (error) {
    return (
      <div
        role="alert"
        style={{ color: tokenVar('--dsw-alias-state-error-primary'), fontSize: 12 }}
      >
        {`架构图 JSON 解析失败：${error instanceof Error ? error.message : String(error)}`}
      </div>
    )
  }
  const result = validateArchGraphSpec(parsed)
  if (!result.ok) {
    return (
      <div
        role="alert"
        style={{ color: tokenVar('--dsw-alias-state-error-primary'), fontSize: 12 }}
      >
        {`架构图数据不合法：${result.errors
          .map((e) => (e.path === '' ? '' : `${e.path}：`) + e.message)
          .join('；')}`}
      </div>
    )
  }
  return <ArchGraphBody spec={result.value} />
})
