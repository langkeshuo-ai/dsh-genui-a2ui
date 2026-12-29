# Fork 维护、门禁与更新记录

> 本文件记录 `langkeshuo-ai/dsh-genui-a2ui` 这个自维护 fork 的当前状态、更新日期、门禁规则与后续维护流程。
> 逐条命令版的同步 SOP 见 [SYNC-UPSTREAM.zh-CN.md](./SYNC-UPSTREAM.zh-CN.md)。

## 当前状态

- **更新日期**：2026-12-29
- **fork 版本**：`0.5.22`（`package.json` / `package-lock.json`）
- **上游基线**：`Geekhyt/dsh-genui-a2ui` `v0.5.22`（`9f19782`，含 `v0.5.21` `325cf48`）
- **工作分支**：`fork/arch-graph`（推送目标 `origin/main`）
- **远端 main**：与本地 HEAD 一致（以 `git ls-remote origin main` 为准）
- **合并提交**：`dd67497`（`Merge remote-tracking branch 'upstream/main' into fork/arch-graph`，零冲突）
- **fork 定制提交**：
  - `c4a28e4` — arch-graph 布局与紧凑按钮等本地视觉改动
  - `d5f5465` — 上调 fork 冷启动预算并同步文档
  - `3e4b3f4` — 补充维护文档、更新日期与门禁规则（README / README.en / docs/FORK-MAINTENANCE.md）
  - 更早的 fork 提交：`ab038bc`（arch-graph 渲染器）、`c8105d7`（README/同步指南）、`e5668b4` / `7d86b5b`（同步 SOP 与决定）、`603bfe4` / `657e7a4`（v0.5.20 同步合并）
- **本地 DSH 安装状态**：2026-12-29 已按要求从 desktop profile 卸载（不再安装此插件；仓库与产物保留）。

## 更新记录

| 日期 | 事项 | 提交 | 说明 |
| --- | --- | --- | --- |
| 2026-12-05 | 创建 fork，首次同步上游 v0.5.17 | — | 基于上游 v0.5.16 合入自研 arch-graph 围栏渲染器 |
| 2026-12-23 | 同步上游 v0.5.20 | `657e7a4` | 上游 3 个提交；arch-graph 四处文件三处接线完好；typecheck / lint / build / check:bundle 通过；测试假失败按 SOP 处理 |
| 2026-12-29 | 同步上游 v0.5.21 + v0.5.22 | `dd67497` | 0.5.21：DSH 0.4.0 文件地址/远程主机路由、工具 `host: 'independent'`；0.5.22：输入框 A2UI 按钮显示模式设置（full / icon / hidden） |
| 2026-12-29 | 提交本地视觉定制 | `c4a28e4` | arch-graph 卡片布局/箭头/换行、A2UI 按钮紧凑化、Ask/Tool 视图调整 |
| 2026-12-29 | fork 冷启动预算上调 | `d5f5465` | 0.5.22 上游 `lib/client.js` 已占 83.81 kB，加上 arch-graph 薄壳达 86,017 B，超上游 85,000 B 上限；fork 预算调至 **88,000 B / 25,000 B**（仍低于 100 KB 硬顶），并同步更新 `HANDOFF.md` 与本仓库镜像文档的预算表 |
| 2026-12-29 | 补齐维护文档 | `3e4b3f4` | 新增 `docs/FORK-MAINTENANCE.md`（当前状态、更新日期、更新记录、门禁清单、预算规则、假失败处理、打包回退）；README / README.en 顶部标注同步版本与日期 |
| 2026-12-29 | 从本地 DSH 卸载插件 | — | 用户准备卸载 DSH；已备份并移除 desktop profile 中的 `dsh-genui-a2ui` 依赖、bundle、lockfile 条目与 `node_modules` 目录，备份在 `C:\Users\C\.dsh\backups\a2ui-uninstall-20261229-170310` |
| 2026-12-29 | 输入框 A2UI 开关改为 Claude 星爆图标 | `54c9a57` | `TierControl` 去掉「图标 + A2UI 文字」，改为 28×28 纯图标按钮，图标与提示词增强一致（14px Claude 四芒星爆 `#D97757`，四段圆头描边）；`full` / `icon` 模式均只显示图标，`hidden` 不变；tooltip / aria-label 仍含 A2UI 说明；同步更新 `composer-toggle-settings.dom.spec.tsx` 断言 |
| 2026-12-29 | 去掉 A2UI 开关图标四周外框 | 见下 | `TierControl.module.css` 去掉 `.triggerOn` / `.triggerOff` 的 `border` 与背景色，只保留图标本身：开启为 `#D97757` 橙色星爆、关闭为灰色星爆；`border-radius: 999px !important` 防止 Claude 风格的 `_trigger` 通用规则把圆角改成 7px；hover 仅变色不加底色，`:focus-visible` 保留键盘焦点环 |

## 门禁与更新规则（后续维护必读）

### 1. 上游发版同步流程

1. 开工前工作树必须干净：`git status --short` 为空；当前分支必须是 `fork/arch-graph`。有本地改动先提交（如 `c4a28e4`）或 stash。
2. `git fetch upstream --tags`，用 `git log --oneline HEAD..upstream/main` 与 `git diff --stat HEAD...upstream/main` 评估改动；只要有新提交（含纯依赖升级）就走完整流程。
3. `git merge upstream/main --no-edit`；冲突时自研文件保留自研逻辑，`src/index.ts` 两边都留（上游 effect + `ARCH_GRAPH` effect）。
4. 合并后逐条核对 arch-graph 完好：
   - 四个文件在：`src/shared/arch-graph-spec.ts`、`src/client/runtime/ArchGraphView.tsx`、`src/client/shell/ArchGraphFence.tsx`、`src/host/arch-graph-prompt.ts`。
   - 三处接线在：`src/client/index.ts` 的 `arch-graph` 槽位、`src/client/chunks/runtime-chunk.ts` 的 `ArchGraphFenceRuntime` 出口、`src/index.ts` 的 `ARCH_GRAPH` 提示段。
5. 依赖有变化时 `npm ci`（无变化可复用现有 `node_modules`，但需确认 `package-lock.json` 与 `package.json` 一致）。
6. 依次跑门禁：`npm run typecheck` → `npm run lint` → `npm run build` → `npm run check:bundle` → `npx vitest run`，全部通过才可推送。
7. 推送：`git push origin fork/arch-graph:main` 与 `git push origin --tags`；用 `git ls-remote origin main` 核对与本地 HEAD 一致。
8. **不向上游提 PR、不创建任何 PR**；上游更新只在本地合并、只推自己的 `origin`。

### 2. 门禁清单（缺一不可）

| 命令 | 通过标准 |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` 退出码 0 |
| `npm run lint` | biome 通过；`[check-no-comments] OK`（源码零注释）；`[check-invariants] OK: 40 architectural invariant rules` |
| `npm run build` | 退出码 0；构建插件内置体积门禁会直接拒绝超预算的块 |
| `npm run check:bundle` | `OK: all 6 bundle chunks within raw & gzip budgets` |
| `npx vitest run` | 55 个测试文件 / 348 项全部通过，无 `failed` |

### 3. 体积红线规则

- 唯一准绳是仓库根目录的 `.bundle-budget.json`，不要背数字；每次同步前先 `node -e "console.log(require('./.bundle-budget.json').chunks)"`。
- 当前 fork 预算：`lib/client.js` **88,000 B 原始 / 25,000 B gzip**（上游 85,000 / 24,000；因 fork 的 arch-graph 薄壳上调，2026-12-29）。其余 5 个块沿用上游值。
- 任何情况下不得突破 `100 * 1024` B 的冷启动绝对硬顶。
- 新增前端逻辑必须走 runtime 懒加载三件套：实现放 `src/client/runtime/` → 在 `src/client/chunks/runtime-chunk.ts` 导出 → `src/client/shell/` 只放订阅用的薄壳；**不要直接写进冷启动块**。
- 上游若调整预算，跟随上游并把新数值回写到 `docs/SYNC-UPSTREAM.zh-CN.md` 的预算表与 `dsh-maintenance/HANDOFF.md`（两份保持逐字一致）。

### 4. 测试假失败处理规则

- 只有 `TestTimeoutError`（非 `AssertionError`）且单文件放大超时后能通过，才判定为机器负载导致的假失败。
- 允许临时修改测试里的写死超时，跑完必须 `git checkout -- <测试文件>` 还原，并用 `git status --short` 为空作硬保险；**测试文件的临时改动一律不得提交**。
- 若出现 `AssertionError` / 真实回归，先对比 `git diff upstream/main HEAD -- <相关源文件>` 定位，不得当作假失败跳过。

### 5. 打包、安装与回退（若将来重新在 DSH 使用）

```bash
npm pack --pack-destination <稳定产物目录>
# DSH 内两阶段：remove_bundle dsh-genui-a2ui → install_bundle file:<tgz 绝对路径> → 重启 DSH
```

- 安装前备份 profile 的 `package.json` / `pnpm-lock.yaml` / `cordis.patch.yml` 与 `node_modules/dsh-genui-a2ui`；备份只保留最近 3 份，删除前先列路径确认。
- 回退：仓库用 `git reset --hard <合并前提交>` 后 `git push origin fork/arch-graph:main --force-with-lease`；DSH 用旧 tgz 走 `remove_bundle` → `install_bundle`。
- 打包后核验 tgz 内 `lib/index.js` 含 `ARCH_GRAPH`、`lib/client.js` 含 `arch-graph`、`lib/client.runtime.js` 含 `ArchGraphFenceRuntime`。

### 6. 文档同步规则

- `docs/SYNC-UPSTREAM.zh-CN.md` 是 `dsh-maintenance/HANDOFF.md` 对应段落的镜像，两份必须逐字一致；改真源后按该文档中的抽取命令重新生成镜像。
- 每次同步上游或调整预算，更新本文件的「当前状态」与「更新记录」，并同步更新 `README.md` 顶部 fork 说明里的版本与日期。
