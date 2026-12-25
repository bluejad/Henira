# @henira/ui-foundation

界面底座包（拆包批 1，全对齐 dsh 包粒度路线第一批）：承重缝类型、跨域共享基础件、locale 字典与样式 token 基座——被全部 UI 域包与 `plugin-web-ui` 装配壳静态依赖的**最底层**。对齐 dsh 的 ui-primitives + locale 底座角色：域包经 npm 静态依赖消费底座（学方法论不抄 cordis 结构，[[装配等价]]以静态 import 表达）。

## 职责（拆包批 1 搬入清单）

- `types.ts`：承重缝类型全套（`WebPartContext` / `PluginUiHost` / `UiModuleContext` / `ChainEntry` / `SlotPart` / `WebSlotName`…）——原 web-ui 850 行类型面原样搬入，`packages/web` slot-registry 与官方件同一词表；
- 基础件（跨域共享、无域归属）：`chain.ts`（chain 一等槽种登记）/ `icons.tsx`（Phosphor 收口，换集只动此文件）/ `row-chrome.tsx`（工具行骨架 + `useToolPreview`）/ `tool-preview.tsx` / `slot-boundary.tsx` / `dropdown.tsx`（HeniraSelect + useDismiss）/ `confirm-dialog.tsx`（系统内确认弹窗，取代 `window.confirm`）/ `copy-button.tsx`；
- `locales/`：`make-t.ts` + `zh.ts`（D-050：**全部界面代码唯一允许用户可见中文的源码文件**，随包走；组件一律 `t(key)` fail-loud）；
- `styles/`：token 基座七件（01-tokens / 02-scrollbar / 03-tokens-dark / 04-typography / 06-controls / 12-reduced-motion / dialogs/00-dialog）——经出口 `@henira/ui-foundation/styles/*` 供上层 `@import`。

## 消费面与依赖纪律

- 消费者：`plugin-web-ui`（装配壳，tokens.css 逐位 `@import` 本包 styles/_，**级联顺序逐位保序不许打包汇总**）、`packages/web`（slot-registry 类型）、后续 ui-_ 域包（批 2+）；
- `scripts/check-deps.mjs` UI 域包子规则：`@henira/ui-*` 只许 ui-* 家族 / `plugin-web-ui` 消费；**本包是基座，不依赖任何 ui-***（依赖单向第一块基石）；
- kernel 只进 devDependencies（类型引用），运行时零 @henira 插件依赖。

## 出口形状

- `@henira/ui-foundation` → `dist/index.js`（组件 + 类型 + `makeT` + zh 字典）；
- `@henira/ui-foundation/styles/<file>.css` → `dist/styles/<file>.css`（dev 由 vite alias 直连 `src/styles/` 热更）。

## 文件 ↔ 职责

| 文件                         | 职责                                                                |
| ---------------------------- | ------------------------------------------------------------------- |
| `src/types.ts`               | 承重缝类型（web-ui 拆包批 1 原样搬入——历史上在 web-ui 生长）        |
| `src/chain.ts`               | chain 槽种：`defineChainEntry` 登记（dsh chain kind 同构）          |
| `src/icons.tsx`              | 图标收口（Phosphor 子路径导入）                                     |
| `src/row-chrome.tsx`         | 工具行骨架（行头摘要 / 展开 / useToolPreview）                      |
| `src/dropdown.tsx`           | HeniraSelect 统一下拉（键盘/Esc 最上层收/外点收/弹向）+ useDismiss  |
| `src/confirm-dialog.tsx`     | 确认弹窗（henira-overlay/henira-dialog portal，Esc/点遮罩只关本层） |
| `src/locales/{make-t,zh}.ts` | D-050 字典与 `t()` 工厂（唯一 CJK 源码地）                          |
| `src/styles/*`               | token 基座七件（明暗双主题 / 零 webfont / reduced-motion）          |
| `src/dropdown.test.tsx`      | HeniraSelect 专项四条（随包搬家；消费面测试留 web-ui）              |

## 测试

- 包内：`dropdown.test.tsx`（基础件行为跟包走）；
- 跨包锁在 web-ui：`styles.test.ts` token 引用回归锁同时扫本包 `src/styles`（定义集含 foundation，引用查全域——拆包期 arrangement，壳退化批再定最终归属）。
