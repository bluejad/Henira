// commands 槽位契约（commands.md §4；D-025 定形状 / D-102 修订：list 同步化、expand
// undefined 同形、加 kind 去 path——修订声明见 commands.md §4）。
// 命令 = 人发起的提示词模板（文本展开模型），不是工具（ToolDefinition）、不是服务端动作；
// 展开后的文本作为普通 user 消息进回合，模型面与账本无命令痕迹（commands.md §8①）。

/** 消解后命令（菜单 / 提交查表共同可见面） */
export interface CommandInfo {
  /** kebab-case（消解后赢家名 = 文件名 stem；不含前导 /） */
  name: string;
  /** frontmatter 原文（≤1024） */
  description: string;
  /** frontmatter argument-hint 透传（纯展示不校验，commands.md §8⑧） */
  argumentHint?: string;
  /** prompt = 文本展开直发；action = 客户端动作立即执行（v1 仅官方 builtin /plugin） */
  kind: "prompt" | "action";
  /** builtin 或 插件包 id（消解赢家所在包） */
  source: string;
}

/** commands 槽（plugin-commands 提供；服务件单件——命令无工具面，D-049 拆分不适用） */
export interface CommandService {
  /** 消解后清单（builtin 先、包命令名字码点序）；装配期扫描一次后内存缓存；永不 reject；
   *  子代理会话（header.subagent 在场）恒空表——子代理无人发起命令面（commands.md §4） */
  list(): CommandInfo[];
  /** 文本展开：$ARGUMENTS 全部替换为 args（trim 后；可空）；未知命令 / action 命令 →
   *  undefined（调用方兜「未命中当消息发」；undefined 替代 reject 与 skills get() 同形） */
  expand(name: string, args: string): string | undefined;
  /** 重新发现命令源（M7 ⑦ 装了就生效轻档：内容包装后即刷——根重解 + 重扫，下轮 REST
   *  轮询可见）；可选——官方读者件实现，替换实现可不给（调用方缺席静默跳过） */
  refresh?(): Promise<void>;
}
