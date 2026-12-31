# One Code 服务端

Node 24 ESM 独立包 `@polymorphicat/one-code-server`。宿主在自己的进程里装配控制器、只读接口与可选的[本地 Git 合入](#本地-git-合入)。导入时不启动服务、不打开数据库。Git 命令按需短暂运行。Web 包和 13 个 VS Code 语言扩展独立构建。

[资源接口](src/resource-port.ts) 由宿主实现。应用可以从 `@polymorphicat/one-code-server/resource-port` 导入 TypeScript 类型。示例中的 `db.resources` 代表宿主提供的工厂，负责按主体和工作区创建授权范围内的接口。

## 在可信宿主中装配

每个工作区按 tenantId、module 和 scope 隔离。宿主为 Repository 和 Diff 两类资源创建控制器，每次启动分配新 instanceId，按主体分别授权。宿主保管数据库、业务提交接口和资源所有者权限，负责批准、换绑、轮次与讨论。控制器只写技术状态和材料。

```ts
import { randomUUID } from 'node:crypto'
import { createControllers, createReader, createRepositoryReader } from '@polymorphicat/one-code-server'

// db、scope、codeActor、viewer、权限函数和生命周期由可信宿主提供
const instanceId = randomUUID()
const service = createControllers({
  repositories: db.resources(codeActor, scope, {
    kind: 'Repository', role: 'controller', instanceId, authorize: repositoryPolicy,
  }),
  diffs: db.resources(codeActor, scope, {
    kind: 'Diff', role: 'controller', instanceId, authorize: diffPolicy,
  }),
  resolveDirectory: resolveControllerGrant,
  onError: code => logger.warn({ code }),
})
const lifetime = new AbortController()
const running = service.run(lifetime.signal)
const reader = createReader(db.resources(viewer, scope, {
  kind: 'Diff', role: 'reader', authorize: viewerPolicy,
}), canReadBothSides)
const repos = createRepositoryReader(db.resources(viewer, scope, {
  kind: 'Repository', role: 'reader', authorize: browsePolicy,
}), resolveViewerGrant)

// 宿主关闭时先终止订阅并等待控制器退出，随后再关闭数据库
lifetime.abort()
await running
```

- `authorize(action)` 同步返回布尔值。未限定 UID 的授权覆盖该分区、该类型全部记录，仅适用于可见范围一致的工作区。需要隔离时分开装配。宿主监控 `running`，撤权时取消会话并丢弃缓存。遇 `FORBIDDEN` 停止读取和订阅。
- `resolveDirectory(uid, directoryRef)` 异步核实当前主体的整仓授权，返回本机可信 Git 仓库根目录的绝对路径或 `null`。引用与仓库身份稳定绑定，禁止从远端声明或用户请求获取路径。换仓应分配新 UID。支持普通仓与裸仓，读取提交对象，忽略工作区修改，不自动抓取对象。
- `canReadBothSides(diffUid, comparisonId, input)` 异步核验当前调用方对比较及两侧来源的权限。历史读取同样核验。宿主向使用者返回已授权的内容，保留端口、目录和调用身份。
- `run(signal)` 先重列两个 spec，再从各自水位订阅。遇缺口和断线重列，默认每 15 秒重查 Git。`reconcile()` 只核对一次。租期默认 30 秒，执行期间续租。租约失效或发布前输入变化会阻止旧结果发布。进程退出后另一实例可在租约过期后接管。

## 声明和读取

宿主通过 Owner 写 `Repository.spec = { directoryRef: 'local-demo' }`，把 Diff 声明和业务写集传给一次 `applySpec`。以下两种 Diff 写法都受支持。

```ts
const simple = {
  repository: 'R7', source: 'refs/heads/feature',
  target: 'refs/heads/main', mode: 'three-dot',
}
const fork = {
  source: { repoId: 'R8', ref: 'refs/heads/feature' },
  target: { repoId: 'R7', oid: fullCommitOid },
  mode: 'three-dot', optionsVersion: '1',
}
```

只接受完整 `refs/heads/`、`refs/tags/` 或完整提交 OID。同侧同时给 ref 和 oid 时固定到该提交。宿主须先把旧版 `version` 映射到完整 `oid`。0.3.0 的仓库读取和 Diff 声明会拒绝未转换的 `version` 并返回 `INVALID_SPEC`，防止分支移动后读错提交。持续跟踪分支时只给 ref。支持 `two-dot` 和 `three-dot`，默认选项版本为 `1`。三点比较要求唯一的共同起点。仅目标推进且源树、起点和比较选项不变时复用差异块，仍发布新的输入版本和结果。Git 与存储层没有共同事务，后续核对会继续追赶外部变更。

- 仓库浏览可直接用 `repos.listRefs(uid)`、`resolveRevision(selection)`、`listTree(revision)` 和 `getBlob(revision, path)`。无需 MR。
- 宿主同时观察业务绑定和当前 Diff 的状态。将当前声明的 generation 与 Ready 的 observedGeneration 对齐，保留 inputVersion 和 `resultId`，后者就是 comparisonId。`reader.getComparison(uid, id)` 给出固定的 source、target、base。`listChangedFiles(uid, id)`、`getDiff(uid, id)`、`readSide(uid, id, side, path)` 只读取这次发布的材料。`openSnapshot(uid, id, side)` 的 `list()` 与 `read(path)` 包含未改文件，均复查权限，绝不切换到新 HEAD。符号链接和子模块只列条目。
- 需要版本条件时，宿主将原 selection 的 `readyChecks` 和原绑定、轮次、请求条件放进同一业务提交。回执丢失时使用原主体、作用域、操作和请求 ID 查询回执。按键查询不会核实请求参数。完整重试沿用原 UID、声明、业务命令、条件和引用。

## 三方合并预览

从 `@polymorphicat/one-code-server` 0.2.0 起可选启用只读三方预览。现有 `Diff` 的 `three-dot` 继续提供作者改动。新增资源 `MergePreview` 引用这个 Diff 的 UID，拥有独立的声明、状态、租约和历史结果。旧宿主不传 `mergePreviews` 即可保持原行为。存储层 沿用 0.2.0 的通用端口。Native 可在同一后端进程中装配，Cloud 需要为每个执行者提供独立实例 ID、同一权威资源服务和可核验的 Git 来源。

### 声明、观察和读取

宿主为 `MergePreview` 分别创建 owner、controller 和 reader。按已授权的 UID 或同一可见域划分端口。控制器还要能观察引用的 Diff、读取材料并解析两侧仓库。下面的 `controllerOptions` 是上文仓库与 Diff 控制器的参数，在同一处启动一次控制器。

```ts
import { createControllers, createMergePreviewReader } from '@polymorphicat/one-code-server'

const kind = 'MergePreview'
const owner = db.resources(reviewer, scope, { kind, role: 'owner', authorize: declarePreview })
const mergePreviews = db.resources(codeActor, scope, {
  kind, role: 'controller', instanceId, authorize: controlPreview,
  requiredParts: ['outcome', 'target.diff'],
})
const service = createControllers({ ...controllerOptions, mergePreviews })
const reader = createMergePreviewReader(
  db.resources(viewer, scope, { kind, role: 'reader', authorize: readPreview }),
  diffReaderPort, canReadBothSides,
)

// 宿主为一条绑定分配稳定 UID 和请求键。可在控制器离线时保存。
await owner.applySpec({
  uid: previewUid, requestId, expectedVersion: 0, spec: { diffUid },
})
```

宿主同时观察 MR 绑定、原 Diff 和预览。使用 `lookup` 或 `list('status')` 加 `watch('status', { after, signal })`，遇缺口重列。`Waiting` 表示依赖尚未就绪，`Running` 正在计算，`Failed` 带失败原因。`Ready` 只说明预览计算和持久化已完成。取 `status.resultId` 作为 `previewId` 调用 `reader.getPreview(previewUid, previewId)`。

- `input.review` 指向原 Diff 的 `generation / inputVersion / resultId`，其中 `resultId` 为 `comparisonId`。`input.comparison` 记录共同祖先 B、目标头 E 和源头 F 的仓库、代次、提交和树。显示当前结果时核对 MR 绑定、两份声明代次及原 Diff 选择，任一不符即撤下当前候选。已知 ID 仍可按权限读历史。
- `getTargetDiff(previewUid, previewId)` 提供 B → E。作者 B → F 仍调原 `createReader` 的 `getDiff(diffUid, comparisonId)`。
- `outcome.kind === 'Clean'` 时，`outcome.tree` 是合并树 M 的 Git 树 ID。`getMergeDiff` 提供 E → M。`openMergedSnapshot` 返回固定的 `tree / list() / read(path)`，可用于评论和测试。用 `previewUid / previewId / tree` 固定证据。结果树不代表已创建提交、通过测试或已合并。
- `outcome.kind === 'Conflict'` 时，`outcome.conflicts` 按冲突列出 `type / paths / entries`。按每个可用的 `{side, path, mode, oid}` 调原 `readSide(diffUid, comparisonId, side, path)`，某侧不存在的文件没有引用。保留符号链接和子模块原有限制。读取候选补丁或结果树会返回 `MERGE_CONFLICT`，不会把含冲突标记的内容当成可测试的结果。

### 冲突解除与合入前置条件

宿主在 MR 绑定中保留尚未解除的冲突预览 ID。即使后续文件已无文本冲突，执行端仍须从可信 MR 记录传入该 ID。没有待解除冲突时显式传 `null`。`sourceContainsTarget` 表示当前 E 是 F 的祖先。校验的是 Git 祖先关系，无法从提交图证明作者执行过哪条命令。预览和预检不会自动 rebase 或更新分支。

```ts
const candidate = await reader.verifyForMerge(previewUid, previewId, {
  repositories: repositoryReaderPort,
  resolveDirectory: resolveViewerGrant,
  conflictPreviewId: mr.unresolvedConflictPreviewId, // string | null
})
```

`verifyForMerge` 要求授权有效、当前预览干净、原 Diff 和预览选择均匹配，并重读两条真实分支。固定 OID 的历史比较不能替代实时检查。存在未解除冲突时还要验证源头已包含冲突时的目标提交，否则返回 `REBASE_REQUIRED`。无此要求且目标分支单独前进时，重算预览即可。任何版本变化都要重新核验测试、批准和候选。

返回值含 `tree`、两个 `{repoId, ref, oid}` 和两份资源的 `checks`。业务写入须同时校验宿主的 MR 绑定、冲突记录、轮次、授权和这些条件。Git 和存储层没有共同事务。实际执行端必须再核验前置条件，并以双头预期版本作条件写入，无法保证时拒绝执行。该接口只做预检。

### 运行边界

Git 需要支持 `merge-tree --write-tree --messages -z --merge-base=<B>`。使用独立的临时裸仓库和已授权对象库做只读试合并，按 Git 内置合并行为计算，不执行项目的自定义合并驱动。产物在预览清单下持久化，临时仓库随后清理，不能假设在原仓库中能找到合并树。单份预览清单的目标补丁、结果树、索引和合入补丁合计上限 64 MiB。缺少共同祖先、权限、Git 能力或容量时不能据此放行。

## 本地 Git 合入

从服务端 0.3.0 起，可信宿主可单独创建执行器。只在用户明确请求合入时调用。创建预览、批准 MR、控制器扫描和读取回执均不触发合入。操作只影响已授权的本机 Git，不推送到远端。

```ts
import { createLocalMergeExecutor } from '@polymorphicat/one-code-server'

// 宿主从持久化评审记录中取得绑定、候选、业务版本及操作键。
const operation = {
  requestId: intent.requestId, previewUid: intent.previewUid, previewId: intent.previewId,
}
const executor = createLocalMergeExecutor({
  repositories: repositoryReaderPort, diffs: diffReaderPort, mergePreviews: previewReaderPort,
  access: canReadBothSides, resolveDirectory: resolveAuthorizedRepository,
  conflictPreviewId: mr.unresolvedConflictPreviewId, // string | null
  async authorizeWrite(candidate) {
    // 下方函数由宿主实现。重新检查当前主体和目标写权限、MR 绑定、轮次、
    // 批准、测试、冲突记录，以及 candidate.checks 中的两组 Ready 条件。
    return await authorizeCurrentMerge(intent, candidate)
  },
})

// 丢回执或重启时先查询同一操作。新写入需要业务授权仍有效。
const receipt = await executor.getReceipt(operation) ?? await executor.execute(operation)
```

**宿主责任。** 按工作区、主体和当前 MR 绑定执行器。不要转发浏览器提交的路径、权限、Git 引用、冲突标记或批准结论。操作键由宿主生成并持久化，推荐 UUID。同一仓库内的不同操作须用不同键，重试保留三个原值。只有可见原预览、原比较、两侧内容且目录授权仍有效的主体可读回执。对新写入，`authorizeWrite` 在 `stage`（产生 Git 对象前）与 `commit`（末次预检后）分别调用，必须明确返回 `true`。它收到操作键、预览 UID 与 ID、`diffUid`、`comparisonId`、`tree`、双方 `repoId/ref/oid`、冲突预览 ID 和存储层条件。宿主须将这些字段与可信记录逐项比对，在末次授权时以业务版本和 `checks` 条件保留本次操作，避免授权回调产生重复业务写入。

**执行范围。** 只支持同一授权仓库的两个不同本地分支，裸仓库亦可。宿主应保证目录归属稳定，协调检出操作。目标被任一工作树检出时拒绝，先在相应工作树切走目标分支。允许源分支已检出。执行器不会切换分支、暂存文件或改工作树。跨仓返回 `UNSUPPORTED`，标签和纯 OID 选择返回 `BRANCH_REQUIRED`，符号分支拒绝。Git 与 宿主授权库无法联合提交。若策略要求批准撤销和 Git 更新具有跨库原子性，宿主必须拒绝该操作。

**写入与回执。** 再次使用隔离的内置合并算法，结果树必须等于已批准的树。以服务身份 `One Code <one-code@localhost>` 创建双父提交，第一父是原目标，第二父是源。禁用本机钩子和自动签名，需要签名或服务端保护策略时应改用具备这些能力的执行端。Git 在同一 `update-ref --stdin` 事务中锁定并校验源、按原 OID 更新目标并创建 `refs/one-code/merges/<请求键摘要>`。每次成功合入保留一条引用，指向合入提交，供进程重启后查询。此命名空间应由宿主管理，避免删除或镜像推送。失败时可能留下不可达的暂存对象，由 Git 的常规维护回收。回执中 `source.oid` 和 `target.oid` 是本次写入前的预期版本，`commit` 是本次安装的提交。后续分支可继续前进。

| 结果 | 宿主处理 |
| --- | --- |
| `INPUT_CHANGED`、`VERSION_CONFLICT` | 丢弃过期选择，刷新比较和预览，重新验证业务条件 |
| `FORBIDDEN`、`MERGE_CONFLICT`、`REBASE_REQUIRED` | 保留阻塞，按当前授权和原冲突条件处理 |
| `TARGET_CHECKED_OUT`、`UNSUPPORTED` | 不强制写入，不放宽为单边校验 |
| `ALREADY_MERGED` | 源已经是目标的祖先。不能据此声称某个请求执行成功 |
| `IDEMPOTENCY_CONFLICT` | 已有请求键对应不同候选，拒绝复用 |
| 超时、断线或 `MERGE_UNCONFIRMED` | 先用原操作查询回执并核对 Git。没有确认时保留待核实状态，不能直接换键重试。历史被改写后，回执提交不在目标历史中也会返回该错误 |

## 本地验证

```sh
# 在 one-code/server 中，使用 Node 24 和 Git
npm ci --ignore-scripts
npm test
npm pack
```

测试使用临时 Git 仓库和可注入故障的本地接口实现，覆盖丢失回执、租约接管、发布、撤权、历史快照、三方预览和条件合入。不要求访问外部仓库。

仅支持宿主已授权的本机 Git 仓库。每块至多 8 MiB，整个结果含源树、目标树、额外起点、文件索引和补丁，至多 128 块、64 MiB。索引另存为材料，避免超过单次提交 1 MiB。超限在写 Diff 块之前返回 `MATERIAL_TOO_LARGE`，同一控制器等输入改变再试，缺失或损坏时不发布完整结果。历史版本的保留期限和未发布块的清理由宿主的存储实现管理。
