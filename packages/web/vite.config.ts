// vite 配置（build = dist-web 静态产物；server 同源托管）。库面（src/index.ts）由 tsc 出 dist。
// dev（serve）= 直连 web-ui 源码：样式/组件保存即热更（2026-12-04 用户拍板 A：改样式不再
// 走 tsc → copy-web-tokens → bundle → 重启的四道构建）。build 仍走包 exports →
// plugins/web-ui/dist（发布链：tsc + copy-web-tokens 先行，产物口径不变）。

import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const ui = fileURLToPath(new URL("../../plugins/web-ui/src", import.meta.url));
const foundation = fileURLToPath(new URL("../../plugins/ui-foundation/src", import.meta.url));
const approval = fileURLToPath(new URL("../../plugins/ui-approval/src", import.meta.url));
const attachment = fileURLToPath(new URL("../../plugins/ui-attachment/src", import.meta.url));
const composer = fileURLToPath(new URL("../../plugins/ui-composer/src", import.meta.url));
const conversation = fileURLToPath(new URL("../../plugins/ui-conversation/src", import.meta.url));
const sidebar = fileURLToPath(new URL("../../plugins/ui-sidebar/src", import.meta.url));
const settings = fileURLToPath(new URL("../../plugins/ui-settings/src", import.meta.url));
const shell = fileURLToPath(new URL("../../plugins/ui-shell/src", import.meta.url));

export default defineConfig(({ command }) => ({
  plugins: [react()],
  ...(command === "serve"
    ? {
        resolve: {
          alias: [
            { find: "@henira/plugin-web-ui/tokens.css", replacement: `${ui}/tokens.css` },
            { find: "@henira/plugin-web-ui", replacement: `${ui}/index.ts` },
            // 底座包（拆包批 1）：子路径 css 直连源码热更；正则在包名 alias 之前匹配 styles/*
            {
              find: /^@henira\/ui-foundation\/styles\/(.*)$/,
              replacement: `${foundation}/styles/$1`,
            },
            { find: "@henira/ui-foundation", replacement: `${foundation}/index.ts` },
            // 审批/附件域包（拆包批 2）：同形双条（css 子路径正则在包名 alias 之前）
            {
              find: /^@henira\/ui-approval\/styles\/(.*)$/,
              replacement: `${approval}/styles/$1`,
            },
            { find: "@henira/ui-approval", replacement: `${approval}/index.ts` },
            {
              find: /^@henira\/ui-attachment\/styles\/(.*)$/,
              replacement: `${attachment}/styles/$1`,
            },
            { find: "@henira/ui-attachment", replacement: `${attachment}/index.ts` },
            // 输入域包（拆包批 3）：同形双条（css 子路径正则在包名 alias 之前）
            {
              find: /^@henira\/ui-composer\/styles\/(.*)$/,
              replacement: `${composer}/styles/$1`,
            },
            { find: "@henira/ui-composer", replacement: `${composer}/index.ts` },
            // 对话域包（拆包批 4）：同形双条（css 子路径正则在包名 alias 之前）
            {
              find: /^@henira\/ui-conversation\/styles\/(.*)$/,
              replacement: `${conversation}/styles/$1`,
            },
            { find: "@henira/ui-conversation", replacement: `${conversation}/index.ts` },
            // 侧栏/设置/外壳域包（拆包批 5）：同形双条（css 子路径正则在包名 alias 之前）
            {
              find: /^@henira\/ui-sidebar\/styles\/(.*)$/,
              replacement: `${sidebar}/styles/$1`,
            },
            { find: "@henira/ui-sidebar", replacement: `${sidebar}/index.ts` },
            {
              find: /^@henira\/ui-settings\/styles\/(.*)$/,
              replacement: `${settings}/styles/$1`,
            },
            { find: "@henira/ui-settings", replacement: `${settings}/index.ts` },
            {
              find: /^@henira\/ui-shell\/styles\/(.*)$/,
              replacement: `${shell}/styles/$1`,
            },
            { find: "@henira/ui-shell", replacement: `${shell}/index.ts` },
          ],
        },
        server: {
          host: "127.0.0.1",
          port: 5183,
          strictPort: true,
          // 同源 API/SSE 代理到本机真服务（18923）：浏览器地址栏只认 dev 端口
          proxy: { "/api": { target: "http://127.0.0.1:18923", changeOrigin: false } },
        },
      }
    : {}),
  build: {
    outDir: "dist-web",
    emptyOutDir: true,
  },
}));
