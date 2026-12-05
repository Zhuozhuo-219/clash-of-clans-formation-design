# Skeleton Generator v0.1 — Codex 实施规格

> 当前实现支持带种子的骨架生成、44×44 网格校验、局部编辑、锁定和 SVG 预览。命令与 JSON 操作示例见[生成器使用说明](../src/skeleton/README.md)。
>
> 目标：**先生成城墙骨架 → 适配44×44地图 → 人工/模型可继续编辑 → 未来才部署建筑和训练 VAE**。不在 v0.1 训练 VAE、扩散模型，不做战斗模拟。
>
> 灵感：GenFloor（encoded tree graphs）：https://doi.org/10.1016/j.foar.2021.07.003 。借鉴分层空间布局编码，**不是**照抄房间平面图或将全部墙网强制表达为树（CoC允许环和非闭合隔断）。

## 1. 配置输入（已有稳定协议）

`schemas/skeleton-config-v0.1.schema.json`、`examples/skeleton/preferences-v0.1.json`、`src/skeleton/contracts.mjs`。

字段：
- `seed`：uint32。相同配置、种子和生成器版本应产生**完全一致**的规范化 JSON 与墙格集合；不得用 `Math.random()`。
- `symmetry`：0..1，**软偏好**；`symmetry_mode`: none / mirror / rotational。0~1 不是严密的几何“对称度”指标，生成后要计算实际对称率。
- `compartment_count`：[min,max]，目标封闭子块数量。无法满足时必须报告诊断；不要伪称达标。
- `compartment_style`：large/mixed/small，影响子块面积分布，而不是默认必须等面积。
- `nesting`：0..1，倾向于层级包围、深度与闭合回路。
- `openness`：0..1，倾向自由端点、U/L形不闭合隔断和开口；**不是**无目的删除墙。
- `irregularity`：0..1，控制矩形凹角、偏移、长宽比变化；仍首选正交（轴对齐）线段。
- `core_offset`：x/y 均为 [-0.5,0.5] 的相对中心偏置。
- `constraints.wall_budget`：0..350，**上限**；首版不要求用满350段。地图44×44为硬约束。

## 2. 内部三级表示（不可只存最终墙格）

1. **Hierarchy / layout tree**：树节点为宏观空间、子块和嵌套层；`split/wrap/merge` 改变区域分配。树表达创建历史，**不负责完整通行连通性**。
2. **Wall graph**：顶点是端点、转角、T/X交点；边是带有折点的正交墙段，属性有 `wall/opening/guide`、是否锁定、共享墙引用。允许**闭环和自由端**；相交、重合边合并去重。
3. **Grid realization**：`wall_cells` 为无重复的 `[x,y]` 数组，整数且 0<=x,y<44。引用 `src/topology.mjs` 进行最终占位/下兵区统计。最终墙格是真实布局，树/图与操作日志须保留用于继续编辑。

**避免语义混淆**：墙格4邻接成环不一定等于一个有效子块。应区分几何闭合区域、墙格连通分量、1格膨胀后可能产生的内部下兵空洞和未来战斗中的实际路径代价。v0.1的分区统计须明确采用哪个定义。

## 3. 计划实现的管道

```text
config + seed
  -> generate hierarchical regions (tree)
  -> apply orthogonal shape grammar (split, wrap, notch, connect, open, extend)
  -> build / normalize wall graph (loops + open ends)
  -> map normalized coords to integer grid [0..43]^2
  -> repair (bounds, wall budget, locked cells, preserved topology)
  -> annotate metrics + diagnostics + generation trace
  -> JSON output + optional SVG visualizer
```

分阶段实现，任何一步不能实现时返回结构化错误和诊断信息，严禁悄悄丢弃隔断/开口或把非法坐标裁剪成“似乎合法”的布局。保持独立纯 ESM，Node >=20，无新运行时依赖。

## 4. 输出协议（计划）

建议后续建 `schemas/wall-skeleton-v0.1.schema.json`。骨架 JSON 顶层字段：
- `format: "coc-wall-skeleton-v0.1"`、`generator_version`、`seed`、`preferences`、`map:{width:44,height:44}`、`source_catalog:"data/th19/catalog.json"`
- `hierarchy`：嵌套子块树，节点稳定ID、区域类型、归一化轮廓或控制点。
- `wall_graph`：顶点ID、正交边、开口与自由端属性；相交墙有共享节点。
- `wall_cells`：去重、按 y 后 x 升序的 `[[x,y],...]`，真实整数格（坐标左上，x右y下）。
- `metrics`：墙格数量、子块数量、拓扑环数、自由端、闭合比、估计对称程度、内部下兵空洞。
- `trace`：随机数分配/几何操作序列与修复记录，用于重放、人工编辑和未来训练VAE。
- `diagnostics`：未达成的软偏好、修正前后偏差、无法放置原因。

建筑/陷阱在此版本**不生成**；可提供 `reserved_areas` 给下游版本，基础的硬约束只有边界、非重复和墙格预算。当前 `buildable_mask` 未核实，结果要带 `map_restrictions_verified:false`，不能声称通过国服客户端合法性验证。

## 5. 可编辑性

存储高层操作日志而非仅最终bitmap。至少提供：
- 指定 `seed` 再生一份；修改某个偏好重新生成同风格变体。
- 显式编辑单个 `wall_graph` 节点/边（开口、延长、移动、连接、拆除）并重新栅格化。
- 锁定部分墙格集合；局部重生成必须保持锁定格原样，允许其他区域变化。
- 编辑失败时返回 reason/diagnostics，不得丢弃用户编辑或隐式破坏锁定部分。

## 6. Codex 建议任务划分

1. `grammar.mjs`：最小支持 SPLIT、WRAP、OPEN、EXTEND；在连续坐标生成3种基础风格（中轴对称多块、偏心嵌套、开放引导）。保持操作trace。
2. `wall-graph.mjs`：建立端点、交叉、闭环、自由端提取与规范化；不强制所有墙段闭合。
3. `rasterize.mjs`：正交折线离散化、去重、裁切检测、稳定排序，并明确端点是否包含。
4. `repair.mjs`：最小扰动修正墙格预算与边界；优先保持结构、开口、锁定边，无法修复则返回失败。
5. `generator.mjs` + `scripts/skeleton-cli.mjs`：提供 `generate <config.json> <output.json>` 和 `validate <skeleton.json>`，独立于现有 TH18 layout-cli。
6. `metrics.mjs` + tests + SVG 可视化：统计嵌套、开放度、闭环、对称率、白线空洞等，与偏好相关联。
7. 确认结果稳定后再通过独立UI入口让编辑器预览骨架；**不修改**现有 TH18 导入协议来偷渡 TH19 文件。

## 7. v0.1 完成定义（测试驱动）

- 同一配置+种子运行两次，规范化 JSON 完全相同；不同 seed 能产生多样候选，至少提供批量试验统计分布。
- 对三种风格预设各采样100次；每次wall cell整数、无重复、在44×44内、段数<=指定上限；生成失败有明确错误、种子和原因。
- 统计预设是否实现不同的子块面积分布/嵌套层数/自由端数量；偏好不是标签装饰。
- 明确测试：环绕、嵌套、T字交点、L/U形开放墙、交叉/共享端点去重、靠近边缘、预算不足、锁定区域被冲突修改。
- 编辑后可以序列化/反序列化并保持墙格完全一致；锁定区域在局部修改后不变。
- 新模块不得破坏 `npm test`、`npm run test:all-layouts` 和既有 TH18 示例。一个 CLI 演示能够生成 SVG 或JSON，但不能宣称它已经是可直接导入游戏的阵型。

## 8. 下一阶段才考虑的模型

保存 `(config,seed,hierarchy,wall_graph,wall_cells,trace)` 成训练集，先训练结构化VAE验证编码重建，再尝试条件潜空间扩散。**扩散去噪不等于每一步防守效果改善**；需要专门的战术评分/模拟模型才能优化效果。
