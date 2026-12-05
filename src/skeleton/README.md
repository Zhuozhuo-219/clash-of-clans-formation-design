# TH19 城墙骨架生成器 v0.1

## 网页预览

在仓库根目录启动静态服务器，然后打开 `http://127.0.0.1:8080/`，选择顶部的「TH19 城墙骨架」。

```sh
python -m http.server 8080 --bind 127.0.0.1
```

先选预设，再修改种子、墙量或其他参数。画面和统计会随有效输入更新。「45° 菱形」将原点 `(0, 0)` 放在顶部，X 向右下，Y 向左下；「俯视」将原点放在左上。墙量不足或参数无效时，画面会保留上次有效结果并显示原因。

## 命令行生成

使用 Node.js 20 或以上版本。从仓库根目录运行以下命令，把 `mirror.json` 换成 [`nested.json`](../../examples/skeleton/nested.json)、[`open.json`](../../examples/skeleton/open.json) 或[自定义配置](../../examples/skeleton/preferences-v0.1.json)即可生成其他风格。

```sh
node scripts/skeleton-cli.mjs generate examples/skeleton/mirror.json skeleton.json
node scripts/skeleton-cli.mjs validate skeleton.json
node scripts/skeleton-cli.mjs svg skeleton.json skeleton.svg
```

在浏览器中打开生成的 SVG。深色方格表示城墙，橙色虚线表示显式开口。JSON 保存生成参数、层级树、城墙图、网格、锁定区、诊断和操作日志。CLI 在硬约束失败时以非零状态退出，并返回 `diagnostics`。

## 调整骨架

对整图调整时，保留配置中的 `seed`，修改偏好后再次运行 `generate`。对已有骨架做局部调整时，每次将一个操作对象存为 JSON，再调用 `edit`。输出可以作为下一次编辑的输入。

```sh
node scripts/skeleton-cli.mjs edit skeleton.json lock.json locked.json
node scripts/skeleton-cli.mjs edit locked.json region.json edited.json
node scripts/skeleton-cli.mjs svg edited.json edited.svg
```

例如 `lock.json` 锁定左上角矩形内的墙格和空格。`region.json` 沿用原种子，修改选定区域内的偏好，同时保留外围、周界和所有锁定格。

```json
{"type":"lock","bounds":[0,0,10,10]}
```

```json
{"type":"regenerate_region","bounds":[11,11,32,32],"preferences":{"compartment_count":[2,4],"openness":0.6}}
```

下表的操作坐标均为左上原点的整数格 `[x,y]`。`edge` 和 `vertex` 使用当前 `wall_graph` 中的 ID。

| `type` | 字段和效果 |
| --- | --- |
| `lock` | `bounds` 为 `[left,top,right,bottom]`，含端点。也可用 `cells` 指定离散格。锁住选区内每格的占用状态。 |
| `add_wall` | `points` 为正交折线控制点，包含两个端点。可用来延长或连接墙段。 |
| `remove_edge` | `edge` 指定删除的边。相接城墙仍保留共享墙格。 |
| `replace_edge` | `edge` 和 `via` 指定墙段与新折点，保留已有两个端点。 |
| `move_vertex` | `vertex` 和 `to` 移动图顶点。斜接时会给相连墙段加直角折点。 |
| `open_edge` | `edge`、`from` 和 `to`。从墙段内部选两个端点，端点之间至少隔一格。 |
| `regenerate_region` | `bounds` 每轴相差至少 8 格。可选 `preferences` 覆盖该区域的偏好，可选 `seed` 覆盖该区域的种子。 |

锁格变更、开口被填、墙数超预算等冲突会使编辑失败。如果中途需要改变走向，可编辑折点或换一个区域。编辑结果的 `wall_graph` 表示当前几何，层级树保留原始生成历史，并在局部重生成后增加子树。日志保留每次操作和区域偏好。

## 输出和判定

- 生成器为纯 ES Module。`index.mjs` 导出 `generateSkeleton(config)`、`editSkeleton(skeleton, operation)` 和 `validateSkeleton(skeleton)`。前两者成功时返回 `{ok: true, skeleton}`。失败返回 `{ok: false, seed, diagnostics}`。
- 层级轮廓和图顶点以 `[0,1]` 坐标存储。映射时乘以 43 并舍入。墙段包含端点，交叉与重合墙格合并，`wall_cells` 按 y、x 排序。墙数以合并后的格数计。
- `compartment_count` 是以四邻接计算的封闭空格连通域数量。地图边缘本身不会充当城墙。`enclosure_depth` 是从外部到达最深子块至少要经过几道墙。`graph_cycles` 统计墙图的独立环。`closed_wall_ratio` 是处于至少一个墙图环上的墙格比例。`spawn_holes` 单独使用现有一格膨胀研究规则统计。
- `symmetry` 分别提供左右镜像和 180° 旋转下重合墙格的比例。`none` 模式的 `rate` 取两者中的较高值。
- 墙量不足时会尝试较小的完整候选，调整记录写入 `trace`。仍超预算时返回错误。封闭子块数量以及开口、嵌套偏好受限时写入 `diagnostics`。
- 地图限制标记为 `map_restrictions_verified: false`。详见[实施规格](../../docs/skeleton-generator-v0.1.md)。
