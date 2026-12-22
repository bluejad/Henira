// plugin-manager（M7 / D-105 决定 2）：插件管理件——会话内受控管理工具面。占无名槽
// （不提供服务，inject pluginAdmin + tools；D-049 工具件形状，fs-tools 同款）。能力全部
// 住宿主 pluginAdmin 缝（server registry / sdk runtime 同一实现伺候 REST 与工具两调用方）；
// 自保护（管理件不可被自己停用/卸载/换版）由宿主 OFFICIAL_PLUGIN_IDS 承担。子 harness
// 不装配本件（#baseDefinitions child 排除——子代理不管理插件，§14 结构锁同款）。
// 内容槽刷新（⑦ 装了就生效轻档）住宿主缝：装成功宿主刷全部在订会话读者件并等完才回执
// （2026-12-22 审查批双刷收口——工具面不自刷，本件只做形状与输出）。

import type { ServiceDefinition } from "@henira/kernel";
import { asHeniraContext } from "@henira/protocol";
import { pluginManagerTool } from "./tool.js";

/** 官方插件管理件（M7）：工具面单件 */
export function pluginManagerPlugin(): ServiceDefinition {
  return {
    inject: ["tools", "pluginAdmin"],
    start(ctx) {
      const cx = asHeniraContext(ctx);
      const admin = cx.get("pluginAdmin");
      const tools = cx.get("tools");
      tools.register(pluginManagerTool(admin));
    },
  };
}
