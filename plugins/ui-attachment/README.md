# @henira/ui-attachment

附件域界面包（拆包批 2，全对齐 dsh 包粒度路线第二批之一；dsh ui-attachment 同域角色——域包静态依赖底座，学方法论不抄 cordis 结构）：输入框附件面、消息图片画廊与文件胶囊、全屏图片查看器、「能不能预览」判定单源。

## 职责

- `composer-attachments.tsx`：输入卡附件行（媒体缩略块在前、文件/文件夹胶囊在后、组内保持添加序——ZCode 排序）+ `+` 钮上拉菜单（文件多选 / 文件夹 webkitdirectory）+ 粘贴/拖拽双入口 + 上传进度环/失败重试/✕ 移除。宿主缺 uploadAttachment = 全入口禁用（降级不炸）；
- `images-gallery.tsx`：`conversation.images` 槽官方默认件——用户消息图片画廊（dsh `conversation.chat.user.images` 同缝语义：官方默认在位、第三方 replaceSlot 顶替）；显示形状 = [dsh] MessageImage singleFit（长边 240、比例钳 [0.25,4]、不超原图放大）；
- `image-viewer.tsx`：全屏图片查看器（黑遮罩视口、滚轮光标锚缩放 [0.5,3]、超屏拖拽平移边界钳、双击回适配、Esc/点空白退出；多图 ‹›/←→ 循环 + 计数）；body portal（带 transform 祖先会把 fixed 困在盒内）；
- `attachment-kind.ts`：判定单源——图片族/文本族扩展名白名单 + NUL 探测兜底 + 附件 id 抽取（`attachments/<id>/` 相对前缀或含该段的绝对路径，Windows 反斜杠兼容）；判定与 HTTP content-type 解耦（端点 mime 表只是安全出端口径）；
- `styles/65-attachments.css`：附件面样式（输入框草稿胶囊 + 消息胶囊 + 查看器）。

## 消费面与依赖纪律

- 消费者：`plugin-web-ui`（装配壳注册）、ui-composer（输入框附件面）、ui-conversation（消息画廊/胶囊/预览桥）；本包只依赖 `@henira/ui-foundation` + protocol（依赖单向，`scripts/check-deps.mjs` UI 域包子规则机器锁）；
- locale：组件一律 `ctx.t(key)` 取字（D-050；本包零用户可见中文常量）。

## 出口形状

- `@henira/ui-attachment` → `dist/index.js`（件 + 判定函数 + 类型）；
- `@henira/ui-attachment/styles/<file>.css` → `dist/styles/<file>.css`（web-ui tokens.css 逐位 `@import`，级联位置保序）。

## 文件 ↔ 职责

| 文件                            | 职责                                                                        |
| ------------------------------- | --------------------------------------------------------------------------- |
| `src/composer-attachments.tsx`  | 草稿附件行 + 添加菜单 + 粘贴/拖拽入口（D-108 批 3）                         |
| `src/images-gallery.tsx`        | 消息图片画廊（`conversation.images` 槽默认件）+ isImageRef                  |
| `src/image-viewer.tsx`          | 全屏图片查看器（缩放/平移/多图循环）                                        |
| `src/attachment-kind.ts`        | 预览判定单源（扩展名白名单 + NUL 兜底 + id 抽取；2026-12-25 三 bug 批收口） |
| `src/styles/65-attachments.css` | 附件面样式（草稿/消息/查看器）                                              |
| `src/attachment.test.tsx`       | 草稿附件行/查看器交互专项（消费面组合测试留 web-ui）                        |

## 判据 ↔ 测试

| 判据（attachment.md）                           | 测试                                                     |
| ----------------------------------------------- | -------------------------------------------------------- |
| 草稿媒体缩略块点击开查看器、✕ 不开查看器        | `attachment.test.tsx`（随包搬家自 parts.test「附件面」） |
| 多图点第 n 张开第 n 张、‹›/←→ 循环、计数        | `attachment.test.tsx`                                    |
| 切换钮 pointerdown 不启动拖拽捕获（点箭头不关） | `attachment.test.tsx`（2026-12-25 用户报回归锁）         |
| id 抽取绝对路径/相对路径、NUL 兜底              | `attachment.test.tsx`（attachmentIdOf/looksBinary 单元） |
