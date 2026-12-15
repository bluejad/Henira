// plugin-commands（commands.md / D-102 / M6）：命令读者件——用户级插件包 commands/ 槽
// 发现 + 消解 + expand + builtin `/plugin`（action）。占 commands 槽（服务件单件——命令
// 无工具面）。**子代理会话（header.subagent 在场）恒空表**——子代理无人发起命令面
// （commands.md §4，盲审 P2-4 推荐案：服务件自查，无宿主特例）。

import { homedir } from "node:os";
import path from "node:path";
import type { ServiceDefinition } from "@henira/kernel";
import { asHeniraContext, type CommandService } from "@henira/protocol";
import { resolveCommandRoots } from "./discovery.js";
import { CommandsRegistry } from "./service.js";

export interface CommandsPluginOptions {
  /** 用户 .henira 根（缺省 $HENIRA_HOME 或 ~/.henira）——插件包 commands/ 槽的扫描根 */
  heniraHome?: string;
}

/** 官方命令读者件（commands.md §4）：占 commands 槽 */
export function commandsPlugin(options: CommandsPluginOptions = {}): ServiceDefinition<CommandService> {
  return {
    name: "commands",
    inject: ["session"], // header.subagent 自查（子代理空表）；命令来源 = 用户级插件包，无项目级
    async start(ctx) {
      const cx = asHeniraContext(ctx);
      const session = cx.get("session");
      const warn = (message: string): void => console.warn(`[commands] ${message}`);
      const header = session.header();
      const heniraHome =
        options.heniraHome ?? process.env.HENIRA_HOME ?? path.join(homedir(), ".henira");
      const roots = await resolveCommandRoots(heniraHome, warn);
      const registry = new CommandsRegistry(roots, warn);
      await registry.ensureScan(); // 装配期扫描恰一次——list() 同步面要求扫描先落定
      // 子代理恒空表（真话：无人发起面）；expand 同理 undefined
      const isSubagent = header.subagent !== undefined;
      const service: CommandService = {
        list: () => (isSubagent ? [] : registry.list()),
        expand: (name, args) => (isSubagent ? undefined : registry.expand(name, args)),
      };
      return service;
    },
  };
}
