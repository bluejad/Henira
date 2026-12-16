// @vitest-environment node
// 馈送装配（hooks.md §2/§4）：PLUGIN_ROOT 装配期替换、UserPromptSubmit/Stop matcher
// 丢弃 + 告警、handlerId 稳定分配、白名单外事件不在读者件出现（config-loader 拦）。

import type { HookFeed } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { parseConfig } from "./config.js";
import { hookToken, substitutePluginRoot, substituteProjectDir } from "./runner.js";

function feed(hooks: HookFeed["hooks"]): HookFeed {
  return { pluginId: "p1", pluginRoot: "/plugins/p1/1.0", hooks };
}

describe("parseConfig 装配", () => {
  it("PLUGIN_ROOT 装配期替换（HENIRA_ 主名 + 生态别名）", () => {
    const groups = parseConfig(
      [
        feed([
          {
            event: "PreToolUse",
            type: "shell",
            command: `node ${hookToken("HENIRA_PLUGIN_ROOT")}/run.js`,
          },
        ]),
      ],
      () => {},
    );
    expect(groups.PreToolUse[0]?.hook.command).toBe("node /plugins/p1/1.0/run.js");
    expect(
      substitutePluginRoot(
        `a ${hookToken("CLAUDE_PLUGIN_ROOT")} b ${hookToken("ZCODE_PLUGIN_ROOT")}`,
        "/r",
      ),
    ).toBe("a /r b /r");
    expect(
      substituteProjectDir(
        `x ${hookToken("HENIRA_PROJECT_DIR")} y ${hookToken("CLAUDE_PROJECT_DIR")}`,
        "/w",
      ),
    ).toBe("x /w y /w");
  });

  it("UserPromptSubmit / Stop 的配置 matcher 丢弃 + 告警（无 subject 事件）", () => {
    const warnings: string[] = [];
    const groups = parseConfig(
      [
        feed([
          { event: "UserPromptSubmit", matcher: "Bash", type: "shell", command: "a" },
          { event: "Stop", matcher: "Bash", type: "shell", command: "b" },
          { event: "PreToolUse", matcher: "Bash", type: "shell", command: "c" },
        ]),
      ],
      (m) => warnings.push(m),
    );
    expect(warnings).toHaveLength(2);
    expect(groups.UserPromptSubmit[0]?.hook.matcher).toBeUndefined();
    expect(groups.Stop[0]?.hook.matcher).toBeUndefined();
    expect(groups.PreToolUse[0]?.hook.matcher).toBe("Bash"); // 有 subject 事件保留
  });

  it("handlerId = pluginId:序号（稳定成对键）", () => {
    const groups = parseConfig(
      [
        feed([
          { event: "PreToolUse", type: "shell", command: "a" },
          { event: "PostToolUse", type: "shell", command: "b" },
        ]),
      ],
      () => {},
    );
    expect(groups.PreToolUse[0]?.handlerId).toBe("p1:0");
    expect(groups.PostToolUse[0]?.handlerId).toBe("p1:1");
  });
});
