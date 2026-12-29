# 同步上游更新标准流程

> 本文件由 `dsh-maintenance/HANDOFF.md` 的「标准流程：同步上游更新」整段同步而来，内容逐字一致；改动时以 HANDOFF.md 为准，改完重新生成本文件。

# 标准流程：同步上游更新（每次照此执行）

> 固化于 2026-12-05（首次执行即 v0.5.16→v0.5.17）。下游同步只需替换版本号，其余命令与判断逐条照抄。

## 已拍板决定（2026-12-05，个人自用，不再逐次确认）

| 编号 | 事项 | 最终采用 | 落地位置 |
| --- | --- | --- | --- |
| 决定 1 | 维护文档归属 | 本文件 `HANDOFF.md` 为**真源**（未来会话必读入口），fork 仓库 `docs/SYNC-UPSTREAM.zh-CN.md` 为**镜像**；改真源后用第四节末尾的抽取命令重新生成镜像，两份必须逐字一致 | 本节 + 十四 收尾 |
| 决定 2 | 体积红线 | **不写死**，每次同步以仓库 `.bundle-budget.json` 实际值为准；上游抬高上限就跟随，并把新数值回写本流程表格 | 五 门禁校验 |
| 决定 3 | 纯依赖升级是否重装 | **一律重装**：只要有新提交（含纯 `chore(deps...)`），就走完打包与替换安装，不允许出现仓库与已装不一致 | 一 判断依据 |
| 决定 4 | 假失败甄别是否可改测试文件 | **允许临时改，跑完必须还原**，并用 `git status --short` 为空作硬保险；测试文件的任何改动**一律不得提交** | 六 6.1 |
| 决定 5 | 备份保留份数 | **只保留最近 3 份**（每份约 6 MB）；删除旧备份前先列出精确路径，不擅自删 | 八 备份 |
| 决定 6 | 是否向上游提 PR | **永不提 PR，长期自维护 fork**。个人自用，不向 `Geekhyt/dsh-genui-a2ui` 提交 PR，也不创建任何 PR；上游更新只走本地合并 | 十四 收尾 |

镜像生成命令（决定 1，在 `dsh-maintenance/` 目录执行，改完真源后跑一次）：

```bash
{ echo "# 同步上游更新标准流程"; echo; echo "> 本文件由 \`dsh-maintenance/HANDOFF.md\` 的「标准流程：同步上游更新」整段同步而来，内容逐字一致；改动时以 HANDOFF.md 为准，改完重新生成本文件。"; echo; sed -n '/^# 标准流程：同步上游更新/,/^### 遗留 \/ 下一步/p' HANDOFF.md | sed '$d'; } > /c/Users/C/Documents/dsh-genui-a2ui/docs/SYNC-UPSTREAM.zh-CN.md
```

## 〇 环境与前置

| 项 | 值 |
| --- | --- |
| 本地仓库 | `C:\Users\C\Documents\dsh-genui-a2ui` |
| 工作分支 | `fork/arch-graph`（推送目标 `origin/main`） |
| `upstream` | `Geekhyt/dsh-genui-a2ui`（MIT 上游） |
| `origin` | `https://github.com/langkeshuo-ai/dsh-genui-a2ui` |
| tgz 产物目录 | `C:\Users\C\.dsh\pkgs\` |
| profile 目录 | `C:\Users\C\.dsh\profiles\desktop` |
| 备份目录 | `C:\Users\C\.dsh\backups\a2ui-<版本号去点>-<时间戳>`，例 `backups\a2ui-017-20261205-135809` |

**开工先决条件**：`git status --short` 必须为空（工作树干净）。有改动先提交或 `git stash`，否则合并后分不清是谁的改动。

```bash
cd /c/Users/C/Documents/dsh-genui-a2ui
git status --short        # 判断依据：输出为空才继续
git branch --show-current # 判断依据：必须输出 fork/arch-graph
```

## 一 拉取上游并评估改动

```bash
git fetch upstream --tags
git log -1 upstream/main --format='%h %s'
git rev-list --count HEAD..upstream/main      # 落后几个提交
git log --oneline HEAD..upstream/main         # 都是什么提交
git diff --stat HEAD...upstream/main | tail -30  # 改了哪些文件
```

**判断依据（逐条看，不看就不许往下走）**：

1. `HEAD..upstream/main` 计数为 `0` → 已最新，直接结束，不打包不安装。**只要有提交（含纯 `chore(deps...)` 依赖升级）就一律走完打包与替换安装，不允许仓库与已装不一致 —— 决定 3。**
2. 提交全是 `chore(deps...)` / `chore(ci...)` → 低风险，照常合并。
3. 出现 `feat:` / `fix:` / `chore(release)` → 是中版本，合并后必须完整跑门禁与测试（不可跳过）。
4. `git diff --stat` 里出现自研区文件（`src/shared/arch-graph-spec.ts`、`src/client/runtime/ArchGraphView.tsx`、`src/client/shell/ArchGraphFence.tsx`、`src/client/chunks/runtime-chunk.ts`、`src/host/arch-graph-prompt.ts`、`src/client/index.ts`、`src/index.ts`）→ 冲突概率高，合并后「三 自检」必须逐条核，不能只看有没有冲突标记。
5. 上游若改了 `package.json` 的 `version`，后续所有路径里的版本号以此为准。

## 二 合并

```bash
git merge upstream/main --no-edit
```

**判断依据**：

- 输出无 `CONFLICT` → 顺利，进「三 自检」。
- 有 `CONFLICT` → 逐个解：自研文件冲突保留自研逻辑（arch-graph 是纯增量，冲突通常只在上游重写了同一行）；`src/index.ts` 冲突保留两边（上游的 effect + 自研的 `ARCH_GRAPH` effect 各留一段）；解完 `git add <文件>` 再 `git commit --no-edit`。
- 合并后立刻看 `git log -1 --format='%h %s'` 记下**合并提交号**，最后回报要用。

## 三 自检：arch-graph 是否完好（单列清单，逐条打勾）

**这一步单独成节，因为它最容易在上游合并里被无声抹掉。**

### 3.1 四处文件是否齐全

```bash
for f in src/shared/arch-graph-spec.ts \
         src/client/runtime/ArchGraphView.tsx \
         src/client/shell/ArchGraphFence.tsx \
         src/host/arch-graph-prompt.ts; do
  echo "$f: $(test -f "$f" && echo 在 || echo 丢失)"
done
```

判断依据：四行全部输出「在」。任何一行「丢失」= 上游删档或合并误删，立刻 `git checkout <合并前的提交> -- <文件>` 找回，不进后续步骤。

四处文件职责（用途说明，便于判断是否被替换）：

| 文件 | 职责 |
| --- | --- |
| `src/shared/arch-graph-spec.ts` | 纯校验器：节点上限 50、边上限 120、`label` 24 字、`detail` 600 字、六种状态枚举、`dependsOn` 成环检测 |
| `src/client/runtime/ArchGraphView.tsx` | 完整渲染器，位于懒加载块：SVG 分层布局 + 点击节点下钻详情，导出 `ArchGraphFenceRuntime` |
| `src/client/shell/ArchGraphFence.tsx` | 冷启动薄壳：订阅 runtime 块，加载中 / 失败重试三态 |
| `src/host/arch-graph-prompt.ts` | 宿主提示段常量：`ARCH_GRAPH_PROMPT_SECTION_NAME`、`_ORDER = 9210`、`ARCH_GRAPH_SYSTEM_PROMPT` |

### 3.2 三处接线是否完好

```bash
# 接线一：围栏槽位注册（客户端）
grep -n "arch-graph\|ArchGraph" src/client/index.ts
# 期望：至少 4 行，含 id: 'arch-graph'、key: 'arch-graph'、ArchGraphFence

# 接线二：runtime 出口（懒加载）
grep -n "ArchGraph" src/client/chunks/runtime-chunk.ts
# 期望：1 行 export { ArchGraphFenceRuntime } from '../runtime/ArchGraphView.tsx'

# 接线三：宿主提示段挂载
grep -n "ARCH_GRAPH" src/index.ts
# 期望：import 三行常量 + promptCtx.effect 内 name/order/interpolate/text 四行
```

判断依据：三处各自达到期望行数才算完好。少任何一处 → 渲染器不会被加载或提示段不注入，必须补回来再继续（补法：从合并前提交 `git checkout <提交> -- <文件>`，或按上表重新加这几行）。

补充核对（可选，成本低）：`grep -c "arch-graph" src/host/arch-graph-prompt.ts` 应大于 0，确认提示段文本没被上游文案替换。

## 四 重装依赖

```bash
npm ci
```

**判断依据**：退出码 0。本机实测约 19 分钟（232 个包），属正常，不要因为慢就中断。若报 lockfile 与 package.json 不一致 → 用 `npm install` 重生成锁文件后再 `npm ci` 验证一次。

## 五 门禁校验（三条，缺一不可）

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # biome + check-no-comments + check-invariants
npm run build       # 必须先构建，check:bundle 与测试都依赖 lib/ 产物
npm run check:bundle
```

**判断依据**：

1. `typecheck` → 输出无错误、退出码 0。
2. `lint` → 末行须为 `[check-no-comments] OK` 与 `[check-invariants] OK: 39 architectural invariant rules`。上游规定**源码零注释**，加注释会被拦；不变量 39 条覆盖 chunk 边界等架构约束。
3. `check:bundle` → 末行 `OK: all 6 bundle chunks within raw & gzip budgets`。

**体积红线（硬门禁，必须记住）**：

| 块 | raw 上限 | gzip 上限 | 说明 |
| --- | --- | --- | --- |
| `lib/client.js` | **88000 B（85.9 KB）** | 25000 B | 冷启动块，另有 100 KB 绝对硬顶（上游 85000/24000；fork 含 arch-graph 薄壳，2026-12-29 上调） |
| `lib/client.runtime.js` | 1145000 B | 292000 B | 懒加载主块，渲染器住这里 |
| `lib/index.js` | 890000 B | 245000 B | 宿主半 |
| `lib/client.streaming.js` | 760000 B | 200000 B | 流式渲染 |
| `lib/client.echarts.js` | 950000 B | 315000 B | 图表引擎，按需加载 |
| `lib/client.mermaid.js` | 2960000 B | 780000 B | 流程图引擎，按需加载 |

**红线上限跟随上游（决定 2）**：上表数值是一次快照，**判断以仓库 `.bundle-budget.json` 的实际值为准**，不要背数字。每次同步前跑 `node -e "console.log(require('./.bundle-budget.json').chunks)"` 看当前值；上游抬高上限就跟随（上游自己会调，如 0.5.17 把 client.js 从 83000 抬到 85000），并把新数值回写到上表。另有绝对硬顶 `100 * 1024` B（`HARD_MAX_CLIENT_RAW_BYTES`），任何情况下都不得突破。

**runtime 懒加载约束（加代码前先看这条）**：任何新增的前端逻辑**不得**直接进冷启动块。正确路径是三件套——
① 实现放 `src/client/runtime/`；② 在 `src/client/chunks/runtime-chunk.ts` 加一条 `export { X } from '../runtime/X.tsx'`；③ 在 `src/client/shell/` 放一个薄壳，用 `useSyncExternalStore` 订阅 runtime 块（照抄 `ArchGraphFence.tsx`），冷启动只加载薄壳。
反例教训：把渲染器直接写进冷启动块，`client.js` 涨到 92877 B（超 85000 B 上限），构建被门禁直接拒绝；挪进 runtime 块后回落到 82.4 KB。

## 六 测试（含假失败甄别）

```bash
npx vitest run            # 全量；期望 Test Files 全过
```

**判断依据**：`Tests  N passed`，无 `failed`。本机 2026-12-05 基线为 324 项。

### 6.1 假失败甄别（只在出现失败时执行）

**特征**：报错是 `TestTimeoutError: Test timed out in 5000ms / 20000ms / 30000ms`，且不是 `AssertionError`。这类超时是**写死在测试参数末尾**的（形如 `}, 30_000)`），不是配置文件里的统一值，所以命令行加 `--testTimeout` 对它们无效。

```bash
# ① 找出写死的超时位置
grep -n "^  }, [0-9_]\{1,2\}_000)$" tests/*.spec.ts

# ② 临时放大 10 倍（先备份，便于对照）
cp tests/echarts-svg-whitebox.spec.ts /tmp/ew.bak
cp tests/deterministic-replay-fuzz.spec.ts /tmp/dr.bak
sed -i 's/^  }, 30_000)$/  }, 300_000)/; s/^  }, 20_000)$/  }, 200_000)/' \
  tests/echarts-svg-whitebox.spec.ts tests/deterministic-replay-fuzz.spec.ts

# ③ 给足时间复跑；没写超时的测试用 CLI 全局放宽
npx vitest run tests/echarts-svg-whitebox.spec.ts tests/deterministic-replay-fuzz.spec.ts --testTimeout=300000
```

**结论判定**：

- 复跑全过 → **假失败**，是机器负载问题，不是合并回归。记录实际耗时（实测总耗时 25 秒即全过），继续下一步。
- 复跑仍失败且是 `AssertionError`/`Expected` 类 → **真失败**，停下来定位：先 `git diff upstream/main HEAD -- <相关源文件>` 看上游改了什么，再看自研是否耦合了被改的接口。

**做完必须还原（不做这一步就是污染仓库）**：

```bash
git checkout -- tests/echarts-svg-whitebox.spec.ts tests/deterministic-replay-fuzz.spec.ts
git status --short    # 判断依据：输出为空，工作树必须干净
```

**另一条硬规矩（决定 4）**：为甄别假失败而改的测试文件，**一律不得提交**。还原后必须 `git status --short` 为空，再进入第七步；提交里出现 `tests/` 的临时改动即视为违规。

## 七 打包

```bash
npm pack --pack-destination /c/Users/C/.dsh/pkgs
```

**判断依据**：产出 `dsh-genui-a2ui-<版本>.tgz`（本机实测 0.5.17 为 1.91 MB）。

核验包内容（三处合并代码必须在包里）：

```bash
T=/c/Users/C/AppData/Local/Temp/a2ui-check
rm -rf $T && mkdir -p $T && tar -xzf /c/Users/C/.dsh/pkgs/dsh-genui-a2ui-<版本>.tgz -C $T
grep -m1 '"version"' $T/package/package.json          # 版本必须对
grep -c "ARCH_GRAPH\|arch-graph" $T/package/lib/index.js      # 宿主提示段，期望 4
grep -o "arch-graph" $T/package/lib/client.js | head -1       # 围栏槽位，期望有输出
grep -o "ArchGraphFenceRuntime" $T/package/lib/client.runtime.js | head -1  # 渲染器出口
```

判断依据：三项都有输出。任一项为 0 → 打包没接上，回到「五 门禁」查构建配置，不要安装这个包。

## 八 备份（安装前必做）

```powershell
$ts = Get-Date -Format 'yyyyMMdd-HHmmss'
$bk = "C:\Users\C\.dsh\backups\a2ui-017-$ts"      # 版本号去点，如 0.5.17 → 017
New-Item -ItemType Directory -Path $bk -Force | Out-Null
$root = 'C:\Users\C\.dsh\profiles\desktop'
Copy-Item "$root\package.json","$root\pnpm-lock.yaml","$root\cordis.patch.yml" -Destination $bk -Force -ErrorAction SilentlyContinue
Copy-Item "$root\node_modules\dsh-genui-a2ui" -Destination "$bk\dsh-genui-a2ui" -Recurse -Force
"备份=$bk 文件数=$((Get-ChildItem $bk -Recurse -File).Count)"
```

判断依据：输出备份路径且文件数 ≈ 22（含已装包目录本体）。**没备份不许执行第九步**。

**保留策略（决定 5）**：`backups\a2ui-*` 只保留**最近 3 份**（每份约 6 MB）。删除更早的备份前，先把精确路径列给用户看，得到确认再删；不要在同步流程里顺手删。

## 九 替换安装（两阶段，必须串行）

先移除旧版，再装新版；两步不能并行，也不能跳过移除（否则会报 already-installed）。

```text
plugin_manager { action: "remove_bundle", target: "dsh-genui-a2ui" }
```
判断依据：返回里 `application: "applied"`、`changed: true`，且 pnpm 输出含 `- dsh-genui-a2ui <旧版本>`。

```text
plugin_manager { action: "install_bundle", target: "file:C:/Users/C/.dsh/pkgs/dsh-genui-a2ui-<版本>.tgz" }
```
判断依据：返回 `application: "applied"`、`enabled: true`、`version` 为新版本号。

**已知无害告警**：`cua-windows ... ENOENT ... dsh-cua-windows.exe` 与本次无关（缺 native 可执行文件），忽略即可。

## 十 磁盘级核验

```bash
R=/c/Users/C/.dsh/profiles/desktop
grep -m1 '"version"' $R/node_modules/dsh-genui-a2ui/package.json       # 已装版本
grep "dsh-genui-a2ui" $R/package.json                                   # file: 指向的 tgz 路径
for f in lib/index.js lib/client.js lib/client.runtime.js; do
  printf "%s: " $f; grep -c -i "ARCH_GRAPH\|arch-graph\|ArchGraph" $R/node_modules/dsh-genui-a2ui/$f
done
```

判断依据：版本号＝本次版本、依赖登记指向本次 tgz、三个计数分别约为 4 / 1 / 1。

**热生效判断**：安装成功后，当前会话的系统提示里会重新出现「架构图围栏（arch-graph）」说明段 = 宿主半已生效。前端渲染器换新仍需**重启 DSH 客户端**，重启后发一条消息验证围栏能正常画图。

## 十一 推送 GitHub

```bash
git push origin fork/arch-graph:main
git push origin --tags
```

判断依据：输出 `c8105d7..<新提交>  fork/arch-graph -> main`（快进串）或 `+ ... (forced update)` 之外的正常更新。若报 `did not receive expected object` = 浅克隆缺历史，先 `git fetch upstream --unshallow` 再推。

## 十二 远端核验

```bash
git ls-remote origin main          # 远端 main 的 SHA
git log -1 --format='%h %s'        # 本地 HEAD
```
判断依据：两者 SHA 一致。

```bash
"/c/Users/C/AppData/Local/Programs/GitHub CLI/gh.exe" repo view langkeshuo-ai/dsh-genui-a2ui \
  --json url,defaultBranchRef,pushedAt --jq '{url, default: .defaultBranchRef.name, pushedAt}'
```
判断依据：`default` 为 `main`，`pushedAt` 是刚才的时间。

## 十三 回退

| 场景 | 命令 |
| --- | --- |
| 新版有故障，退回上一个 fork 版 | `remove_bundle` → `install_bundle file:C:/Users/C/.dsh/pkgs/dsh-genui-a2ui-<上一版>.tgz` → 重启 |
| 退回官方镜像版 | `remove_bundle dsh-genui-a2ui` → `install_bundle dsh-genui-a2ui@<镜像最新版>` → 重启 |
| 合并搞砸了，仓库退到合并前 | `git reset --hard <合并前提交>`（如本次为 `c8105d7`）→ `git push origin fork/arch-graph:main --force-with-lease` |
| 用备份整体还原 profile | 把 `backups\a2ui-017-20261205-135809` 里的 `package.json`/`pnpm-lock.yaml`/`cordis.patch.yml` 拷回 profile，再把 `dsh-genui-a2ui` 目录拷回 `node_modules`，然后重启 |

## 十四 收尾

1. 更新本文件「当前状态」：写明合并了哪个版本、合并提交号、备份路径、测试数字。
2. 若上游改动了 `package.json` 的 version，同步更新 `C:\Users\C\.dsh\pkgs\` 里保留的 tgz 命名认知（旧的不要急着删，留着当回退包）。
3. 提醒用户重启客户端（前端换新必须重启）。
4. **不向上游提 PR，也不创建任何 PR（决定 6）**：本 fork 为个人自用，上游更新只在本地合并、只推自己的 `origin`。不要给 `Geekhyt/dsh-genui-a2ui` 开 PR，也不要用 `gh pr create` 造任何 PR；arch-graph 长期自维护。

