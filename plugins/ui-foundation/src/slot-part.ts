// `ui.*` 零件槽消费机器（D-109 §7.4）：消费 = 槽上一次解析 + 静态默认件兜底——
// 组件纯呈现吃 props（dsh ui-slots inject 面 + Labels 同形状）；槽缺席（旧宿主 / 未注册
// 通道）= 静态默认件直用，零行为变化。每渲染解析一次（登记簿更换即时生效——replaceSlot
// 顶替 / 卸载回落不必刷新页面；Map.get 纳秒级，无缓存必要）。

import type { UiPartSlotName } from "./module.js";
import type { SlotPart, WebPartContext } from "./types.js";

/** 解析一个零件槽：在位件（`slots.get(name)?.[0]`，single 槽至多一位）优先，缺位回
 *  静态默认件。ctx 可传完整 WebPartContext 或仅 `{ slots }`（宿主 markdown 管线同机）。 */
export function slotPart<S extends SlotPart>(
  ctx: Pick<WebPartContext, "slots">,
  name: UiPartSlotName,
  fallback: S,
): S {
  return (ctx.slots.get(name)?.[0] as S | undefined) ?? fallback;
}
