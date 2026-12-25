# @henira/ui-sidebar

侧栏域界面包（拆包批 5，全对齐 dsh 包粒度路线第五批之一）：会话列表（sidebar 槽官方默认件）与目录弹窗。

## 职责

- 会话列表六文件拆分（R177）：`index.tsx`（SessionList 本体）/ `row.tsx`（行：busy 点/新会话/等待确认徽标 D-089）/ `groups.ts`（分组）/ `time.ts`（时间）/ `context-menu.tsx`（右键菜单）/ `delete-confirm.tsx`（删除确认）；
- R176 列表刷新纪律：行 store 通知不拉列表、信号去抖 250ms、失败保旧列表不自动重试、state.updated 就地翻 busy 点（零列表请求）；
- 目录弹窗（directory-dialog）：目录树 + 新建/删除目录（本包私有——仅会话列表消费，故随 sidebar 不随 shell）。

## 消费面与依赖纪律

消费者：`plugin-web-ui`（装配壳注册 sidebar 槽）；依赖仅 foundation + protocol（零兄弟域依赖，`scripts/check-deps.mjs` UI 域包子规则机器锁）。

## 出口形状

- `@henira/ui-sidebar` → `dist/index.js`（SessionList + DirectoryDialog）；
- `@henira/ui-sidebar/styles/<file>.css` → `dist/styles/<file>.css`（web-ui tokens.css 逐位 `@import`，级联位置保序；含目录树样式）。

## 测试

SessionList 域内行为测试随包（自 web-ui parts.test「SessionList」describe 搬入，自包含夹具）；跨域组合（右侧联动/深链）留 web-ui。
