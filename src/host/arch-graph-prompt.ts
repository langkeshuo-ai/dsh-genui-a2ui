import { ARCH_GRAPH_LIMITS } from '../shared/arch-graph-spec.ts'

const LIMITS = ARCH_GRAPH_LIMITS

export const ARCH_GRAPH_PROMPT_SECTION_NAME = 'tool:a2ui:arch-graph'
export const ARCH_GRAPH_PROMPT_SECTION_ORDER = 9210

export const ARCH_GRAPH_SYSTEM_PROMPT = `## 架构图围栏（arch-graph）

需要展示模块关系、依赖拓扑或编排进度时，在回复里输出一个 \`\`\`arch-graph 围栏，内容是 JSON：

\`\`\`arch-graph
{
  "title": "一句话标题",
  "direction": "tree",
  "nodes": [
    { "id": "gw", "label": "网关", "status": "completed", "detail": "点击后展示的说明", "role": "接入层" },
    { "id": "sched", "label": "调度器", "status": "running", "dependsOn": ["gw"] },
    { "id": "worker", "label": "执行器", "status": "pending", "dependsOn": ["sched"], "role": "执行者" }
  ]
}
\`\`\`

硬性规则：

1. \`status\` 只能是 \`pending\` / \`running\` / \`completed\` / \`failed\` / \`stopped\` / \`skipped\` 之一；不确定就用 \`pending\`，不要编造 \`done\`、\`success\` 等别名。
2. \`label\` 不超过 ${LIMITS.maxLabelChars} 字，\`detail\` 不超过 ${LIMITS.maxDetailChars} 字，节点不超过 ${LIMITS.maxNodes} 个，依赖边不超过 ${LIMITS.maxEdges} 条。
3. \`dependsOn\` 只能引用同一围栏里已存在的 \`id\`；不允许指向自己，不允许成环。
4. \`direction\` 取 \`tree\`（自上而下）或 \`leftright\`（自左向右）；省略时按 \`tree\` 处理。
5. 一个围栏只画一张图。不需要画图时不要输出该围栏。
6. 围栏必须是完整合法 JSON；数据不合法时界面会报错而不是猜测渲染。
7. 围栏的渲染与点击交互由客户端负责，已经装好并启用。不要在回复里附加「点击无效怎么办」这类排障说明，也不要再补一遍纯文本结构图或备选方案；用户要的是图本身。`
