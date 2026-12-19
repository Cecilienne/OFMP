# 工程绘制 · Engineering

[中文](#中文) · [English](#english) · [地图工具 / Map Tools](MAP-TOOLS.md) · [使用教程 / User Guide](USER-GUIDE.md)

## 中文

### 用参考线绘制一段铁路

1. 选中所需的铁路图层，进入“工程”。先画一条入弯直线和一段目标圆弧，或在已有线路上选取接入处作为参考。直线、圆和圆弧都是独立可编辑的参考元素。
2. 选中两条参考线，点击“缓和曲线”。比较候选中的入线方向、半径和出线方向。桌面端亦可用 Y 和候选编号。拖动控制柄可调整适用候选的接点或圆心。
3. 选中需要生成的参考元素，点击“生成路径”。在桌面端也可在工程状态用 E。工具按连接拓扑拼接参考线，发现断链、分叉或失效连接时会给出提示。生成的线路使用输出图层，参考线保留，可继续编辑。修剪用于在交点处截短参考线。

### 快捷绘制流程

快捷绘制中的最小半径是吸附参考值。开启吸附时，靠近该半径的曲线可吸附到该值。移开后仍可绘制更小的曲线，即使启用了半径步长。

开启“快捷绘制”后，先定起点，再沿希望的方向绘制。鼠标移动或触摸拖动时先看预览，落点后确认该段。在半径框中可以输入半径，也可留空让工具根据游标与线路前进状态求解。自动生成路径打开时，确认绘制会同时创建地图路径；需要再调整线形时，使用参考元素。

桌面端画直线时可输入空格和下段半径；画圆弧时可输入当前半径、空格、下段半径。预览按指定的下段半径显示，落点后第二个值转成下一段的当前半径。正常的直线、同向弧、反向弧出弯提示可以在“道路与工程”中配置。

### 快捷绘制怎样求解

#### 几何状态与半径控制

求解状态是位置 `(x, y)`、切线角 `θ` 和带符号的曲率 `κ`。未吸附的首点没有切线状态，第一段就用两点间的直线。吸附到已有参考线或路径时，可继承接入处的方向和曲率。之后每次确认都把预览终点作为下段的起始状态。

- **直线**的曲率为零。沿切线以弧长 `s` 前进，位置增量为 `s(cos θ, sin θ)`。
- **圆弧**的曲率恒定，`κ = ±1/R`，切线角变化量为 `κs`。固定半径后仍可改变圆弧长度与接点。
- **缓和曲线**的曲率按弧长线性变化。设带符号变化率为 `a`，则 `κ(s) = κ₀ + as`，`θ(s) = θ₀ + κ₀s + as²/2`。对 `cos θ(s)` 和 `sin θ(s)` 随弧长积分，得到每个采样点的位置。两段以相同位置和切线相接，缓和段两端也分别继承相邻段曲率。

变化率模式下长度为 `|κ₁ − κ₀| / |a|`。例如从直线接半径 500 m 的弧，输入 `100 × 10⁻⁶ m⁻²` 时缓和段长 20 m。长度模式用参考半径 `R₀` 和最大缓和长度 `Lmax`，取 `min(Lmax, |κ₁ − κ₀| × R₀ × Lmax)`。从直线接半径 `R₀` 恰好使用 `Lmax`。反向曲线先缓和到零曲率，插入设置的夹直线，再向另一侧缓和。严格分支还检验缓和段转角，避免单段缓和绕出过大的角度。

#### 如何命中游标或目标线

落点没有目标方向时，求解器分别试两种曲率方向。对每个候选曲率，先生成入弯过渡，再检查游标能否落在圆上。设过渡末端到游标的向量为 `d`，末端单位切向为 `u`，则圆上点满足 `κ · (d·d) − 2 cross(u,d) = 0`。工具对曲率范围采样，在残差变号的区间内二分求根，再由游标位置求弧长。游标恰好位于出弯切线前方时也可得到直线。

吸附到目标线时，求解还要满足目标的切线和曲率，因此会尝试包含入弯、恒曲率段和出弯的组合，并核对终点是否落在允许的参考元素范围内。符合条件的方案按自动、小弧或大弧模式排序，自动模式考虑道路行进方向与左右侧通行。求解器还比较接点移动量、转角和总长。

#### 求解顺序与回退

| 场景 | 尝试顺序及影响 |
| --- | --- |
| 自由落点 | 先按当前设置命中游标。变化率模式下可在有限范围内寻找最接近的可用变化率。仍未命中时，预览可连续到达且最接近游标的点。 |
| 吸附目标线 | 先固定两端接点求解。半径未锁定时，可试组合线形。接下来尝试变化率分支。 |
| 目标线仍无法接入且半径未锁定 | 尝试沿起侧参考元素移接点，或调整上一恒曲率段长度。调整长度时保留其曲率，所以不会改变已定圆半径。然后尝试同时调整变化率，再尝试移动另一侧接点。 |
| 明确锁定半径 | 优先在该半径上构造续画几何，必要时把游标投影到几何上。若连投影候选也构造不了，会尝试沿当前曲率推进很短一段。看预览是否真正出现了锁定圆弧并接上目标。 |
| 锁定直线 | 先按需过渡到零曲率，再将游标投影到向前的切线上。若游标落在后方，则保留一小段向前距离。 |
| 游标过近或向后 | 回退可以只取过渡的开头，或沿当前线形推进很短一段。两次原始落点相同会跳过新增段。 |

半径步长会用量化后的半径重新求解整段过渡和圆弧。它和最小半径吸附独立。游标小幅移动时，预览会尽量保持分支稳定，并检查新旧预览的终点误差。若预览没接上，移动落点、调整半径或先画一段直线后再接入。确认前以预览几何为准。

#### 出弯预览与生成

画弧时，蓝色半透明的下一段直线提示包括出弯缓和段及延伸到视口外的切线。下一段圆提示使用 3/8 圈的圆弧，同时考虑同向或反向切换所需的缓和与夹直线。空格指定的下段半径独立于普通预览开关。若完成时自动生成路径发现参考链无法生成地图路径，可在工程工具中检查此次已创建的参考元素和绑定。

示例：先画出入弯直线，画下一段时在半径框输入 `500 350`。当前段预览使用 500 m，蓝色圆弧提示显示半径 350 m 的下一段。确认 500 m 圆弧后，半径框留下 `350`，仍可移动游标调整下一段接入方向。若目标轨道没有出现接入标记，先对照实际预览终点，再决定是否落点。

### 参考线段

选择“线段”，输入两个端点。用于设置入弯方向或作为修剪边界。先画一条沿站场中心的参考线，再用其他参考元素连接。

### 参考圆

“圆心、半径”画法先定圆心，再给圆周点或半径。三点定圆适用于已有三个控制点，三点过于接近共线时应重新摆放第三点。

### 参考圆弧

支持“圆心、起点、端点”“起点、圆心、端点”和“起点、端点、半径”。固定两端时半径不得小于弦长的一半。先检查圆弧预览的方向和扫角，再确认。

### 修剪

在相交参考元素上使用“修剪”，根据交点确定截断边界。用预览核对被移除的一侧，再决定是否应用。修剪后检查保留段的端点。

### 工程框选

用工程工具栏的框选选择多条参考元素。准备生成路径时只框入需要的连续支路，若同时选入分叉，可取消多余元素后再生成。

### 缓和曲线

选中两个参考元素，再运行缓和曲线。检查候选的接点、方向与曲率变化。需要缩短过渡时，比较修改变化率或长度后的预览。确认后保留与两端参考元素的绑定。

### 生成路径

先选参考元素，再点击“生成路径”。输出使用工程设置中的图层和节点间距。启用自动简化时，另外使用最大允许偏差控制采样后的节点。若报断链、分叉或接点失效，先检查选择及绑定，再生成。

## English

### Draw a railway with guides

1. Choose a railway layer and enter Engineering. Draw an approach line and a target arc, or pick the connecting segment of an existing path as a guide. Lines, circles and arcs are individually editable.
2. Select two guides and choose Transition Curve. Compare the entry direction, radius and exit direction of the candidates. On desktop you can also use Y and the candidate number. Drag the handles for candidates that support contact-point or centre adjustment.
3. Select the guides to include and choose Create Path. On desktop you can also press E in Engineering. The tool assembles the route from the guide connections and flags gaps, branches and invalid links. The new path uses the output layer and the guides remain editable. Trim shortens a guide at intersections.

### Use Quick Draw

Quick Draw uses the minimum radius as a snap reference. With snapping enabled, drawing near that radius snaps to it. Move away from the snap to draw a tighter curve, including when a radius increment is enabled.

Start Quick Draw, place the first point, then draw in the intended direction. Preview with the pointer or by touch-dragging before committing each segment. Enter a radius to lock it, or leave it blank to let the tool solve from the pointer and the outgoing state. With automatic path creation enabled, finishing also creates a map path. Use the guides to continue refining the alignment.

On desktop, type a space followed by the next radius when drawing a straight, or type the current radius, a space and the next radius when drawing an arc. The continuation preview uses the specified radius. Placing the point advances the second value into the radius field for the next segment. Configure ordinary straight, same-direction and reverse-arc previews under Roads and Engineering.

### How Quick Draw solves geometry

#### Geometry state and radius control

The solver state is position `(x, y)`, tangent heading `θ` and signed curvature `κ`. An unsnapped first point has no tangent state, so the first segment is a straight between two points. When the first point is snapped to a guide or path, it can inherit the direction and curvature at the contact. Each accepted preview supplies the starting state for the next segment.

- A **straight** has zero curvature. Over distance `s`, it advances by `s(cos θ, sin θ)`.
- A **circular arc** has constant curvature `κ = ±1/R`. Heading changes by `κs`. With a fixed radius, the arc length and join locations can still vary.
- A **transition curve** changes curvature linearly. With signed rate `a`, `κ(s) = κ₀ + as` and `θ(s) = θ₀ + κ₀s + as²/2`. Integrating `cos θ(s)` and `sin θ(s)` over distance gives a point’s position. Pieces meet at a common position and tangent, and the transition inherits the adjoining curvatures at its ends.

Rate control sets length to `|κ₁ − κ₀| / |a|`. A straight entering a 500 m arc at `100 × 10⁻⁶ m⁻²` needs a 20 m transition. Length control uses reference radius `R₀` and maximum transition length `Lmax` to compute `min(Lmax, |κ₁ − κ₀| × R₀ × Lmax)`. A straight entering radius `R₀` uses exactly `Lmax`. For a reverse curve the solver eases to zero curvature, inserts the configured tangent and eases onto the other side. The strict solve also bounds the change in heading through each transition.

#### Fitting the cursor or an existing guide

For a free endpoint, the solver tries both curvature signs. Each trial constructs the entry transition and tests whether the cursor lies on the following circle. With the vector `d` from the transition end to the cursor and outgoing unit tangent `u`, the condition is `κ · (d·d) − 2 cross(u,d) = 0`. The solver samples curvature, brackets sign changes and bisects to find roots. It then calculates the sweep. A cursor straight ahead on the exit tangent can also produce a straight.

With a snapped target the solver must also satisfy its tangent and curvature. It tries combinations of entry, constant-curvature and exit pieces and checks the guide’s valid contact range. Automatic, short-arc and long-arc modes rank the feasible results differently. Automatic mode considers traffic direction and driving side. The ranking also compares contact movement, sweep and total length.

#### Solver order and fallbacks

| Situation | What the solver tries |
| --- | --- |
| Free endpoint | Fits the cursor with current settings first. In rate mode it can search nearby curvature rates. If those fail, it previews a reachable point close to the cursor. |
| Snapped endpoint | Tries fixed contacts first. With no radius lock, it can try a compound route. It then checks eligible rate changes. |
| Snapped connection still fails with no radius lock | Slides the start contact, or changes the length of the previous constant-curvature piece while preserving its curvature and radius. Then tries a rate adjustment together with that change, and finally moving the other contact. |
| Radius explicitly locked | Builds continuations at the specified radius first, projecting the cursor if necessary. If it cannot construct a projection candidate, it can advance briefly at the existing curvature. Check that the preview contains the requested arc and reaches the target. |
| Straight explicitly locked | Transitions to zero curvature if needed and projects the cursor onto the forward tangent. A cursor behind it gives a short forward segment. |
| Very close or backward cursor | The projection can use the beginning of a transition or a very short continuation in the current geometry. Repeating the previous raw click does not add a segment. |

With a radius increment, the solver rebuilds the transition and arc at the quantised radius. This is independent of minimum-radius snapping. For small cursor movements the preview checks endpoint error before switching geometry abruptly. If the preview misses the connection, move the contact, adjust the radius or add a short straight before trying again.

#### Exit previews and output

The translucent blue straight preview from an arc includes its exit transition and a tangent projected past the viewport. Arc previews show three-eighths of a circle, plus applicable transitions and the tangent between reverse arcs. A next radius entered using Space bypasses the ordinary preview preferences. If automatic path creation finds a broken reference chain, inspect the newly created guides and their connections in Engineering.

For example, draw the approach straight, then type `500 350` in the radius field. The current arc preview uses 500 m and the blue hint shows a next arc of radius 350 m. After committing the 500 m arc, the field keeps `350` and you can move the cursor to choose the next approach. If the target track has no attachment indication, check the actual preview endpoint before placing the point.

### Reference Line

Choose Line and place two endpoints. Use it to define an approach tangent or a trimming boundary. For example, draw a station centreline before adding connecting guides.

### Reference Circle

For Centre and Radius, place the centre and then choose a point on the circle or enter its radius. Use Three Points when you have three known control points. Move the third point if the points are nearly collinear.

### Reference Arc

Choose centre–start–end, start–centre–end or start–end–radius. A radius specified for fixed endpoints must be at least half the chord length. Check sweep and direction in the preview before committing.

### Trim

Use Trim on intersecting guides to shorten a guide at an intersection. Review which portion will be removed and check the remaining endpoints afterwards.

### Engineering Box Select

Use the engineering selection box to select multiple guides. For path generation, include just the continuous route you need. Deselect the extra branch if your selection includes a fork.

### Transition Curve

Select two guides and open Transition Curve. Compare contacts, tangent directions and curvature changes. To shorten the transition, preview a different rate or length. Confirm to keep the links to both guides.

### Create Path

Select the guides first, then choose Create Path. The output layer and node spacing come from Engineering settings. Automatic simplification applies the specified maximum deviation to the sampled path. If a gap, branch or invalid contact is reported, review the selection and guide links before retrying.
