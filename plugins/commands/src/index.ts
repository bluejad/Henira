// plugin-commands（commands.md / D-102 / M6）：命令读者件——用户级插件包 commands/ 槽
// 发现 + 消解 + expand + builtin `/plugin`（action）。占 commands 槽（服务件单件——命令
// 无工具面）。**与会话身份无关**（2026-12-16 七次修订，commands.md §4：原「子代理会话
// header.subagent 自查恒空表」废止——「子代理无人发起命令面」的前提被续聊输入面推翻，
// 子会话与主问同表同链；命令源 = 用户级插件包目录，装配无关，故无 inject）。

import { homedir } from "node:os";
import path from "node:path";
import type { ServiceDefinition } from "@henira/kernel";
import type { CommandService } from "@henira/protocol";
import { resolveCommandRoots } from "./discovery.js";
import { CommandsRegistry } from "./service.js";

export interface CommandsPluginOptions {
  /** 用户 .henira 根（缺省 $HENIRA_HOME 或 ~/.henira）——插件包 commands/ 槽的扫描根 */
  heniraHome?: string;
}

/** 官方命令读者件（commands.md §4）：占 commands 槽 */
export function commandsPlugin(
  options: CommandsPluginOptions = {},
): ServiceDefinition<CommandService> {
  return {
    name: "commands",
    async start() {
      const warn = (message: string): void => console.warn(`[commands] ${message}`);
      const heniraHome =
        options.heniraHome ?? process.env.HENIRA_HOME ?? path.join(homedir(), ".henira");
      const roots = await resolveCommandRoots(heniraHome, warn);
      const registry = new CommandsRegistry(roots, warn, () =>
        resolveCommandRoots(heniraHome, warn),
      );
      await registry.ensureScan(); // 装配期扫描恰一次——list() 同步面要求扫描先落定
      const service: CommandService = {
        list: () => registry.list(),
        expand: (name, args) => registry.expand(name, args),
        refresh: () => registry.refresh(),
      };
      return service;
    },
  };
}
