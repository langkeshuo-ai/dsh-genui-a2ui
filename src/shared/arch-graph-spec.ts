export const ARCH_GRAPH_LIMITS = {
  maxNodes: 50,
  maxEdges: 120,
  maxLabelChars: 24,
  maxDetailChars: 600,
  maxIdChars: 64,
} as const

export const ARCH_GRAPH_STATUSES = [
  'pending',
  'running',
  'completed',
  'failed',
  'stopped',
  'skipped',
] as const

export type ArchGraphStatus = (typeof ARCH_GRAPH_STATUSES)[number]

export interface ArchGraphNode {
  readonly id: string
  readonly label: string
  readonly status: ArchGraphStatus
  readonly role?: string
  readonly detail?: string
  readonly dependsOn?: readonly string[]
}

export interface ArchGraphSpec {
  readonly title?: string
  readonly direction: 'tree' | 'leftright'
  readonly nodes: readonly ArchGraphNode[]
}

export interface ArchGraphError {
  readonly code: string
  readonly path: string
  readonly message: string
}

export type ArchGraphValidation =
  | { readonly ok: true; readonly value: ArchGraphSpec }
  | { readonly ok: false; readonly errors: readonly ArchGraphError[] }

export function isArchGraphRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function findCycle(nodes: readonly ArchGraphNode[]): string[] | undefined {
  const byId = new Map<string, ArchGraphNode>()
  for (const node of nodes) byId.set(node.id, node)
  const state = new Map<string, number>()
  const stack: string[] = []
  const visit = (id: string): string[] | undefined => {
    const phase = state.get(id) ?? 0
    if (phase === 1) {
      const start = stack.indexOf(id)
      return stack.slice(start).concat([id])
    }
    if (phase === 2) return undefined
    const node = byId.get(id)
    if (node === undefined) return undefined
    state.set(id, 1)
    stack.push(id)
    for (const dep of node.dependsOn ?? []) {
      const found = visit(dep)
      if (found !== undefined) return found
    }
    stack.pop()
    state.set(id, 2)
    return undefined
  }
  for (const node of nodes) {
    const found = visit(node.id)
    if (found !== undefined) return found
  }
  return undefined
}

export function validateArchGraphSpec(input: unknown): ArchGraphValidation {
  const errors: ArchGraphError[] = []
  if (!isArchGraphRecord(input)) {
    return {
      ok: false,
      errors: [{ code: 'not-object', path: '', message: '规格必须是对象' }],
    }
  }
  const rawNodes = input.nodes
  if (!Array.isArray(rawNodes)) {
    return {
      ok: false,
      errors: [{ code: 'nodes-missing', path: 'nodes', message: 'nodes 必须是数组' }],
    }
  }
  if (rawNodes.length === 0) {
    return {
      ok: false,
      errors: [{ code: 'nodes-empty', path: 'nodes', message: 'nodes 不能为空' }],
    }
  }
  if (rawNodes.length > ARCH_GRAPH_LIMITS.maxNodes) {
    errors.push({
      code: 'nodes-too-many',
      path: 'nodes',
      message: `节点数 ${rawNodes.length} 超过上限 ${ARCH_GRAPH_LIMITS.maxNodes}`,
    })
  }
  const direction = input.direction === undefined ? 'tree' : input.direction
  if (direction !== 'tree' && direction !== 'leftright') {
    errors.push({
      code: 'direction-invalid',
      path: 'direction',
      message: 'direction 只能是 tree 或 leftright',
    })
  }

  const seen = new Set<string>()
  const nodes: ArchGraphNode[] = []
  let edgeCount = 0

  rawNodes.forEach((raw, index) => {
    const path = `nodes[${index}]`
    if (!isArchGraphRecord(raw)) {
      errors.push({ code: 'node-not-object', path, message: '节点必须是对象' })
      return
    }
    if (
      typeof raw.id !== 'string' ||
      raw.id.trim() === '' ||
      raw.id.length > ARCH_GRAPH_LIMITS.maxIdChars
    ) {
      errors.push({
        code: 'id-invalid',
        path: `${path}.id`,
        message: 'id 必须是非空字符串且不超过 64 字符',
      })
    } else if (seen.has(raw.id)) {
      errors.push({ code: 'id-duplicate', path: `${path}.id`, message: `id 重复：${raw.id}` })
    } else {
      seen.add(raw.id)
    }
    if (typeof raw.label !== 'string' || raw.label.trim() === '') {
      errors.push({ code: 'label-invalid', path: `${path}.label`, message: 'label 必须是非空字符串' })
    } else if (raw.label.length > ARCH_GRAPH_LIMITS.maxLabelChars) {
      errors.push({
        code: 'label-too-long',
        path: `${path}.label`,
        message: `label 长度 ${raw.label.length} 超过上限 ${ARCH_GRAPH_LIMITS.maxLabelChars}`,
      })
    }
    if (typeof raw.status !== 'string' || !ARCH_GRAPH_STATUSES.includes(raw.status as never)) {
      errors.push({
        code: 'status-invalid',
        path: `${path}.status`,
        message: `status 必须是 ${ARCH_GRAPH_STATUSES.join('/')} 之一`,
      })
    }
    if (
      raw.detail !== undefined &&
      typeof raw.detail === 'string' &&
      raw.detail.length > ARCH_GRAPH_LIMITS.maxDetailChars
    ) {
      errors.push({
        code: 'detail-too-long',
        path: `${path}.detail`,
        message: `detail 超过上限 ${ARCH_GRAPH_LIMITS.maxDetailChars}`,
      })
    }
    if (raw.dependsOn !== undefined) {
      if (!Array.isArray(raw.dependsOn)) {
        errors.push({ code: 'dep-unknown', path: `${path}.dependsOn`, message: 'dependsOn 必须是数组' })
      } else {
        edgeCount += raw.dependsOn.length
        for (const dep of raw.dependsOn) {
          if (typeof dep !== 'string') {
            errors.push({
              code: 'dep-unknown',
              path: `${path}.dependsOn`,
              message: '依赖项必须是字符串',
            })
          } else if (dep === raw.id) {
            errors.push({
              code: 'dep-self',
              path: `${path}.dependsOn`,
              message: `节点不能依赖自己：${raw.id}`,
            })
          }
        }
      }
    }
    nodes.push({
      id: String(raw.id ?? ''),
      label: String(raw.label ?? ''),
      status: (typeof raw.status === 'string' ? raw.status : 'pending') as ArchGraphStatus,
      role: typeof raw.role === 'string' ? raw.role : undefined,
      detail: typeof raw.detail === 'string' ? raw.detail : undefined,
      dependsOn: Array.isArray(raw.dependsOn)
        ? raw.dependsOn.filter((dep): dep is string => typeof dep === 'string')
        : undefined,
    })
  })

  if (edgeCount > ARCH_GRAPH_LIMITS.maxEdges) {
    errors.push({
      code: 'edges-too-many',
      path: 'nodes',
      message: `依赖边数 ${edgeCount} 超过上限 ${ARCH_GRAPH_LIMITS.maxEdges}`,
    })
  }
  nodes.forEach((node, index) => {
    for (const dep of node.dependsOn ?? []) {
      if (!seen.has(dep)) {
        errors.push({
          code: 'dep-unknown',
          path: `nodes[${index}].dependsOn`,
          message: `依赖的节点不存在：${dep}`,
        })
      }
    }
  })
  const cycle = findCycle(nodes)
  if (cycle !== undefined) {
    errors.push({ code: 'cycle', path: 'nodes', message: `依赖成环：${cycle.join(' → ')}` })
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      title: typeof input.title === 'string' ? input.title : undefined,
      direction: direction === 'leftright' ? 'leftright' : 'tree',
      nodes,
    },
  }
}
