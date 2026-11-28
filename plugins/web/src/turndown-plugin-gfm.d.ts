// @joplin/turndown-plugin-gfm 无类型声明——gfm 插件挂到 turndown 实例上，形状取 turndown.use 实参
declare module "@joplin/turndown-plugin-gfm" {
  import type TurndownService from "turndown";

  type TDPlugin = Parameters<TurndownService["use"]>[0];
  export const gfm: TDPlugin;
  export const strikethrough: TDPlugin;
  export const tables: TDPlugin;
  export const taskListItems: TDPlugin;
}
