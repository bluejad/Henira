// 工具行图标分派（R178；拆包批 2 toolGlyph 下沉 @henira/ui-foundation——审批预览块头
// 同用一处；本件留 categoryGlyph（依赖 conversation 域 WorkCategory）并 re-export toolGlyph
// 保持既有 import 路径）：类别 → 16px 语义图标。状态不再占用图标色。

import {
  BookOpenGlyph,
  BrainGlyph,
  GlobeGlyph,
  MagnifierGlyph,
  PencilGlyph,
  PlugGlyph,
  TerminalGlyph,
  WrenchGlyph,
} from "@henira/ui-foundation";
import type { WorkCategory } from "./conversation/turn-items.js";

export { toolGlyph } from "@henira/ui-foundation";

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

export { categoryGlyph };
