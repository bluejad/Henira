// 工具行图标分派（R178）：工具身份 → 16px 语义图标。状态不再占用图标色——
// 运行/失败由类别词扫光与状态词表达，图标固定 tool 身份。

import {
  BookOpenGlyph,
  BrainGlyph,
  GlobeGlyph,
  ListChecksGlyph,
  MagnifierGlyph,
  PencilGlyph,
  PlugGlyph,
  QuestionGlyph,
  RobotGlyph,
  TargetGlyph,
  TerminalGlyph,
  WrenchGlyph,
} from "@henira/ui-foundation";
import type { WorkCategory } from "./conversation/turn-items.js";

function toolGlyph(name: string, size = 16): React.ReactNode {
  if (name === "bash" || name === "powershell") return <TerminalGlyph size={size} />;
  if (name === "web_search" || name === "web_fetch") return <GlobeGlyph size={size} />;
  if (name === "read" || name === "glob" || name === "grep") {
    return <MagnifierGlyph size={size} />;
  }
  if (name === "edit" || name === "write") return <PencilGlyph size={size} />;
  if (name.startsWith("mcp__") || name === "mcp") return <PlugGlyph size={size} />;
  // skill 入表（2026-12-24：此前落扳手兜底；插件管理件同批——插件身份沿用插头）
  if (name === "skill") return <BookOpenGlyph size={size} />;
  if (name === "plugin_manager") return <PlugGlyph size={size} />;
  if (name === "ask_user") return <QuestionGlyph size={size} />;
  if (name === "todo_write") return <ListChecksGlyph size={size} />;
  // goal 三件入表（行级图标批 2026-12-21）：卡自带靶心绕过本表，登记只为表完整——
  // 「工具身份 → 图标」单一出处不留口子
  if (name === "create_goal" || name === "get_goal" || name === "update_goal") {
    return <TargetGlyph size={size} />;
  }
  // 子代理控制四件（此前落扳手兜底，用户指认缺口；机器人=子智能体身份，与入口胶囊同源）
  if (
    name === "wait_agent" ||
    name === "list_agents" ||
    name === "send_message" ||
    name === "interrupt_agent"
  ) {
    return <RobotGlyph size={size} />;
  }
  return <WrenchGlyph size={size} />;
}

function categoryGlyph(category: WorkCategory | "reasoning" | null, size = 16): React.ReactNode {
  switch (category) {
    case "explore":
      return <MagnifierGlyph size={size} />;
    case "skill":
      return <BookOpenGlyph size={size} />;
    case "run":
      return <TerminalGlyph size={size} />;
    case "change":
      return <PencilGlyph size={size} />;
    case "session":
    case "plugin":
      return <PlugGlyph size={size} />;
    case "web":
      return <GlobeGlyph size={size} />;
    case "reasoning":
      return <BrainGlyph size={size} />;
    default:
      return <WrenchGlyph size={size} />;
  }
}

export { categoryGlyph, toolGlyph };
