// 馈送装配（hooks.md §2/§4）：config-loader 已过校验矩阵——这里做三件事：
// ① ${HENIRA_PLUGIN_ROOT} 装配期替换（静态）；② UserPromptSubmit / Stop 无 matcher
// subject → 配置 matcher 丢弃 + 告警（本仓加严，dsh CC-c:109-111 静默同构位）；
// ③ handlerId 稳定分配（pluginId:序号——invoked/result 成对键）。

import { HOOK_EVENTS, type HookConfig, type HookEventName, type HookFeed } from "@henira/protocol";
import { substitutePluginRoot } from "./runner.js";

export interface ConfiguredHook {
  hook: HookConfig; // command 已完成 PLUGIN_ROOT 替换
  handlerId: string;
  pluginId: string;
}

export type HookGroups = Record<HookEventName, ConfiguredHook[]>;

function emptyGroups(): HookGroups {
  return {
    SessionStart: [],
    UserPromptSubmit: [],
    PreToolUse: [],
    PostToolUse: [],
    Stop: [],
    SubagentStart: [],
    SubagentStop: [],
  };
}

export function parseConfig(
  feeds: readonly HookFeed[],
  warn: (message: string) => void,
): HookGroups {
  const groups = emptyGroups();
  for (const feed of feeds) {
    feed.hooks.forEach((raw, index) => {
      const handlerId = `${feed.pluginId}:${index}`;
      let hook: HookConfig = {
        ...raw,
        command: substitutePluginRoot(raw.command, feed.pluginRoot),
        args: raw.args !== undefined ? [...raw.args] : undefined,
      };
      // 无 matcher subject 的事件：配置 matcher 丢弃 + 告警（dsh CC-c:109-111 静默同构位）
      if (
        (hook.event === "UserPromptSubmit" || hook.event === "Stop") &&
        hook.matcher !== undefined
      ) {
        warn(
          `${feed.pluginId}: ${hook.event} 无 matcher subject（UserPromptSubmit/Stop 不按 subject 过滤）——配置 matcher 已丢弃`,
        );
        hook = { ...hook, matcher: undefined };
      }
      groups[hook.event].push({ hook, handlerId, pluginId: feed.pluginId });
    });
  }
  // 白名单键恒在（编译期保证）；HOOK_EVENTS 引用防未用告警——白名单形状由 config-loader
  // 校验矩阵保证，这里只做形状收窄
  void HOOK_EVENTS;
  return groups;
}
