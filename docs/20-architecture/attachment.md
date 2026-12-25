# 附件（图片 / 文件 / 文件夹上传）

> 依据原则 **P1（事件溯源）**、**P8（一切皆插件 / 能力服务化 D-049）**、**P9（账本纪律）**、**D-014（数据目录：附件住会话目录）**。
> 定位：`plugin-attachments` 是**官方外圈服务件**（`attachments` 能力服务槽；单件先例 todo/goal 同款——无新增工具、无新增事件类型，附件引用寄宿 `user/message`）。
> 状态：**✓ 已落码**（2026-12-24 三批——设计定稿 c814213 / 批 1 协议与存储 d23cab9（plugin-attachments 新服务件 + REST 三端点 + queue v4）/ 批 2 模型侧 de6516f（fs readImage sharp 降尺寸 + 围栏附件区特例 + derive 句柄注入 + loop 装配水合 + AI SDK file part）/ 批 3 UI 面 34495aa（composer 附件行 + 消息附件行 + `conversation.images` 官方画廊件 + 预览桥），各批 CI 绿）。落码修正两处：**已发送判据 = 账本扫描**（`attachments/<id>/` 前缀被任何 user/message 引用即已发送——无第二状态机，崩溃 / 重启 / fork 免对账）；**`conversation.images` 消费点搬家**（设计沿用的「assistant 行消费」实为无数据的假缝——D-107 turn.tail 同款；落码改在用户消息附件行消费、件拿 `attachments` 数据，官方画廊件注册为默认件，§1.5 弹层段已按落码改）。真 key 真浏览器活体八判据（§4）验收批执行。
> 事实来源：四家源码取证底账（file:line 见 §2）+ 2026-12-24 用户逐项拍板（§1 各条标注「拍」）。

---

用户把图片 / 文件 / 文件夹交给会话：**粘贴、拖拽、点按钮选，三条路进来的一切附件都当场拷进会话目录的 `attachments/`**；模型只收到一条含路径的句柄文本，需要内容时**自己用 read 工具按需读**（读图=read 内图片分支，转成视觉输入）；自己手打的路径不拷贝、原位引用；草稿阶段点删除会把盘上副本一并删掉，发送之后文件归那条消息所有。账本只存引用（名 / 字节 / 摘要 / 相对路径），**永不存 base64**。

## 1. 决定

### 1.1 数据链与存储

1. **存储住址**：会话目录 `attachments/`（`~/.henira/projects/<key>/sessions/<id>/attachments/`）——D-014 / data-directory §2.1 既定的「计划件」，本批转正为**第一个生产写者**；删除会话随整树走，fork 整目录复制自动带走。
2. **全入口拷贝（拍）**：粘贴 / 拖拽 / 按钮选择的一切附件（含图片）→ 拷进 `attachments/`；**手打路径 = 原位引用不拷贝**（四家同款：CC @mention 读原位、opencode file:// 原位、ZCode local_ref 原位）。
3. **上传时序 = 当时上传（拍）**：附件在选择 / 粘贴 / 拖入**当时**即上传进 `attachments/`（草稿态，dsh 式先传后发）——composer 拿到引用后显示卡片，上传中显进度、失败可重试；发送只带引用列表（快）。崩溃残留的草稿文件 v1 接受不 GC（随会话删除而清；dsh 同款，引用感知 GC 是其未来项，我们不预造）。
4. **重复附加 = 独立副本避撞名（拍）**：`报告.xlsx` → `报告 (2).xlsx`，**不做内容去重**——去重 + 删除会把另一条消息的引用一起弄断（dsh 内容去重所以只能规定附件永不删；我们两制取一，取独立副本 + 可删）。
5. **REST 三端点**（goal 四端点桥同款先例，server 桥接到 `attachments` 服务）：
   - `POST /api/sessions/:id/attachments`（multipart）→ 服务写盘 + 返回引用 `{id, name, mime, bytes, digest, path}`
   - `DELETE /api/sessions/:id/attachments/:id`（仅草稿态可删；已发送 409）
   - `GET /api/sessions/:id/attachments/:id/content`（缩略图 / 预览取内容，会话鉴权内）

### 1.2 模型侧形状

1. **句柄文本（唯一模型可见面）**——请求装配时由 kernel 纯函数从账本引用生成（模板结构出处 [dsh] `llm/llm/src/content.ts:154-160` fileHandleText + [zcode] `runtime/helpers/attachment-path-reference.ts:52-59`）：
   - 文件 / 图片：
     `[Attached {mime}: "{name}" ({bytes} bytes, sha256:{digest8}) — verbatim read-only copy saved at "{absolutePath}". Use your file reading tools on that path when you need its contents.]`
   - 文件夹：
     `[Folder "{name}" ({count} files) — read-only copy saved at "{absolutePath}". Browse it with your file tools when you need its contents.]`

   判据四要素 = 名 / 字节 / 摘要前缀 8 位 / 绝对路径 + 读指令；落码可微调措辞、不动结构。模型面语言用英文（与 grep/glob 空态固定英文同规）。
2. **模型永远不收附件字节**——文件（非图）从入口到上下文全程是句柄文本（dsh「无条件句柄投影」+ ZCode「路径引用」双证共识）；图片的唯一视觉通道是 **read 工具的图片分支**（§1.3）。
3. **图片上下文水合**：read 读图产生的**工具结果**，账本持久化只存引用（meta 带 `{imageRef:{path,mime,bytes}}`），derive / 请求装配时从盘水合为 base64 图片块（[zcode] `agent/file-part-hydration.ts` 同构——冷恢复从存储重读、句柄文本原样恢复不改历史前缀）。压缩按既有摘要规则处理，无特殊逻辑；附件文件本身不动。
4. **账本纪律（P9）**：`user/message` 事件增可选 `attachments?: [{name, mime, bytes, digest, path}]`（path = `attachments/` 下相对路径；文件夹带文件计数）；**不存 base64、不存浏览器路径**（[dsh] 附件包 README 纪律同款）。手打路径 = 纯文本，无该字段。

### 1.3 read 图片分支（fs 服务机制 + fs-tools 工具形状）

1. read 遇图片文件（扩展名 + magic 双探：png / jpg / jpeg / webp / gif）不按文本行读——读字节 → 降尺寸阶梯 → base64 图片块进工具结果（[zcode] `tool/handlers/read.ts:99-125` 分支形状；[CC] FileReadTool imageProcessor 同构）。
2. **限额照 [zcode]/[CC] 同值**（contracts/src/tools/read.ts:22-25）：输入文件 20MB、base64 硬帽 5MB、目标 3.75MB、最大边 2000px（先降质量后缩边，[CC] maybeResizeAndDownsampleImageBlock 阶梯）。
3. 非图二进制**仍报错**（现状不动；「二进制报错」是我们自家欠账、非行业常态——三家分别以 read 分支 / 独立 read_image 工具解决）。
4. 模型路由无图片输入能力（config-loader dictionary 自 models.dev `modalities.input` 派生的 `vision` / `inputModalities`，dictionary.ts:249-253，快照已保真）→ 报错 `MODEL_DOES_NOT_SUPPORT_IMAGES`（[dsh] tool-fs image-error.ts 同款错误码）。
5. **fs 围栏特例（拍）**：会话自己的 `attachments/` 目录 = 围栏**区内**（`fence.resolve()` 词法判定加一条——`createFence` 增收会话 attachments 绝对路径，落该目录即 `inside`；否则模型每读一次附件弹一次审批卡）——其余 HOME 路径照旧区外。依据 D-049「围栏跟着能力走」；附件目录是用户亲手放进来的数据，区内直行语义与 cwd 一致。

### 1.4 生命周期（拍）

| 阶段                 | 行为                                                                            |
| -------------------- | ------------------------------------------------------------------------------- |
| 加（粘贴 / 拖 / 选） | 当场拷进 `attachments/`（草稿态），composer 显卡片                              |
| 草稿删除（点 ✕）     | **同步删盘上副本**（DELETE 端点）                                               |
| 发送                 | `user/message` 落引用；文件归消息所有，UI 无删除入口                            |
| 发送后               | 永不自动删（账本引用着；手删盘上文件 = 读图时明确报缺失，[dsh] 读取时校验同款） |

### 1.5 入口与 UI（四图，拍）

**入口三路 + 按钮**：粘贴（截图 / 复制的文件）、拖拽（悬停时输入卡边框高亮 + 投放遮罩）、工具排**最左 `+` 按钮**（模型席左侧）上拉菜单两项：

```
┌──────────────────┐
│ 📄 文件…          │ ← 弹系统选择框（多选）
│ 📁 文件夹…        │ ← 弹文件夹选择框（webkitdirectory）
└──────────────────┘
```

（ZCode 菜单只此一项「附件」；两项是用户提案、浏览器机制现成，且补了「按钮选文件夹」四家都缺的口子。dsh 无可见附件钮——粘贴 / 拖拽 / 快捷键三路，不采。）

**输入卡附件行（卡内顶部，[dsh] InputBar.tsx:471-483 / [zcode] ChatPromptEditor.tsx:440-443 同位）**：

```
┌─ 输入卡（一张白卡）─────────────────────────────┐
│                                                 │
│  [缩图] [缩图] [📄 报告.xlsx ✕] [📁 src ✕]       │ ← 附件行 = 卡内第一段
│                                                 │    （媒体缩略块在前、
│  帮我看看这个报错…                               │     文件/文件夹胶囊在后，
│                                                 │     照 ZCode 排序；✕=移除）
│  [+] [模型席·思考档] [权限chip]          (发送 ▶)│
└─────────────────────────────────────────────────┘
```

**发送后（dsh 拓扑：附件行在气泡外上方、气泡只装文字，[dsh] UserContent.tsx:23-44）**：

```
                            [缩图] [缩图] [📄 XLSX 报告.xlsx 48KB] ← 附件行（无删除钮）
                            [📁 src/ · 12 个文件]
                                                    ┌──────────────────┐
                                                    │ 帮我看看这个报错…  │ ← 文本气泡照旧
                                                    └──────────────────┘
```

**弹层**：点图 → **全屏图片查看器**（黑遮罩盖满整个视口、图居中适配不放大、滚轮光标锚缩放钳 [0.5,3]、超屏拖拽平移带边界钳、双击回适配、Esc / 点空白 / 关闭钮退出；**多图循环切换**：同一行多图 ‹› 钮 / ← → 键循环、计数 n/N、换图回适配——[zcode] ImagePreviewDialog「只含图片，可左右切换」同语义，2026-12-25 对齐批；body portal 挂载——transform 祖先会把 fixed 全屏困在盒内，[dsh] ImageLightbox docstring 同款防；交互形状 [zcode] ImagePreviewSurface 同语义，2026-12-25 用户拍板「图片不能被弹窗框拘束、滚轮缩放倒满屏幕」；附件图片点击一律走查看器，不按 §1.5 预览设置分右栏/弹窗档——看图只有这一种形状，文件类照旧按设置走）；草稿 rail 媒体缩略块同款（[dsh] AttachmentRail 点图开灯箱行为）。消息侧显示 = singleFit（长边 240px、比例钳 [0.25,4] 超限裁剪锚顶/左、不超原图放大——[dsh] MessageImage 规则，2026-12-25 用户「48px 小图看不出是啥」；偏差记账：dsh 多图 64px tile 未采——用户实际两图场景 64px 仍看不清，多图同样 singleFit）。**点击落点统一一座桥（2026-12-25 对齐批「能显示的显示、不能显示的提示」）**：草稿与已发送同判据——文件 → 预览体（右栏 tab 复用 `sidebar.right.preview.<后缀>` 缝 + §1.1 内容端点；无右栏壳回落弹窗，[zcode] ConversationComposer 预览桥同构；草稿点击无行引用 = read 走桥）；**预览判定收口一处（2026-12-25 三 bug 批）**：`attachment-kind.ts` 单源——图片族扩展名（直链 `<img>`）与文本族扩展名（按文本读）白名单预判 + 读回首 8KB NUL 探测兜底（伪装成文本扩展名的二进制同样回落），**判定与 HTTP content-type 解耦**（内容端点 mime 表是安全出端口径——非白名单扩展名一律 octet-stream 防 XSS，不承担「能不能预览」职责；此前把判定挂在 content-type 上把 py/html/js 等真文本全误杀成「暂不支持预览」；[zcode] `media-preview.ts` TEXT_LIKE 白名单「避免两侧白名单漂移」+ `attachmentReadSource.ts` BINARY_SNIFF_BYTES=8×1024 试读兜底同机制，[zcode] base64 传输、渲染类型全由判定决定同构）；输入框胶囊 / 消息 / 工具行三入口只传路径、判定集中在预览体一处生效；白名单外（xls/pdf/zip 等）与 NUL 命中显「暂不支持预览」不出乱码（2026-12-25 用户拍板「不能预览就提示」）；**文件夹单元** → folder 标志走同一回落，显「暂不支持预览」（点了必须有反馈；目录列出需服务端新端点，留附件管理批）。**工具行读图点击 = 同桥显图（三 bug 批）**：read 卡传的 `file_path` 是绝对路径，附件 id 抽取放宽为 `[/\\]attachments[/\\]<id>[/\\]` 段匹配（Windows 反斜杠兼容）→ 图片直链分支命中 → `<img>` 显图而非 output 文本。**胶囊形状照抄 [zcode] inline 附件卡（对齐批）**：48px 高、36px 文件类型图标块、名字/类型两行（第二行 = 扩展名大写 TXT/PDF，[zcode] getComposerAttachmentTypeLabel 同语义；文件夹 = 「N 个文件」）、上传中第二行显状态、失败显「上传失败」+ 重试钮；媒体上传进度 = 缩略块上圆环 + 百分比（帽 99）。图片显示缝 = **`conversation.images`**（**✓ 已落码（批 3）**：官方画廊件（缩略块 + 灯箱）注册为默认件——module.ts 插件通道与 host.ts 安全模式双通道同灌；消费点 = **用户消息附件行**（设计原文写「assistant 行消费取第一件」实为无数据假缝——assistant 行没有附件数据，D-107 turn.tail「有消费面零注册零数据」同款，落码搬正）；件形状 = `{ctx, attachments}`（该消息的图片引用），第三方 `replaceSlot` 顶替、槽缺席内置体兜底；[dsh] 同名先例 `conversation.chat.user.images` keyed 缝——两家都给「用户消息图片显示」开了可顶替的正式缝）。

**草稿附件持久化（2026-12-25 补齐批，用户「文字记住了附件也要记住」）**：ready 引用随 `uiState.draftAttachments`（`<sessionDir>/ui-state.json`，与文字草稿同一条会话绑定态）落盘——刷新 / 切会话按目标会话整份回显（缩略图从 attachments/ 重新水合；删除 / 发送清场同步写回）。瞬态不进表：uploading/error 与 File 本体不持久化（[zcode] composerAttachmentUploadStore「renderer 内存态：File/object URL 不落盘」同语义），切走即弃——XHR 完成更新不中已换列表 = 无害空转，盘上已落副本成孤儿归附件 GC。ZCode 拍板过「附件不做跨重启持久化」（composer-text-draft-persistence.md）——本批超出 ZCode：浏览器场景 F5 是常态操作，用户明令记住。

### 1.6 限额与校验（2026-11-13 四帽处置 + 本批细化）

2026-11-13 旧判定四帽（session.md §2.2：单文件 20MB / 图片 5MB / 单条总量 50MB / 个数 ≤100）在本方案下的逐帽处置：

- **单文件 20MB**：沿用，**图片同帽**（存原图方案下图片就是文件）。
- **图片 5MB 入口帽**：**作废**——成因是 base64 内联时代的字节帽（[CC] resize 帽同因）；存原图 + 读图时 §1.3 降尺寸后，入口 5MB 无意义且会拒掉合法大图。
- **单条总量 50MB**：保留兜底（100 个 × 20MB 理论可达 2GB；dsh 同形状——20 张 / 条之外另有 200MB / 条总量）。
- **个数 ≤100**：沿用；文件夹按展开后文件计数同帽（超 = 整次拒 + 提示，[opencode] MAX_PASTED_FILEPATHS=32 同思想）。
- 图片落盘存**原图**（不入口 resize——发路径方案下 resize 无意义），读图时才走 §1.3 降尺寸阶梯；格式表 png / jpg / jpeg / webp / gif（[dsh] 同表），其它类型按普通文件。
- 上限校验双层：composer 选择时预检（照 [dsh] imageLimits 投影预检 + 宿主提交复核同构）+ 服务 admit 复核。

### 1.7 权限与能力门控

- 上传 / 删除 = 宿主本地操作，**不经审批链**（用户亲手放数据进自己的会话目录，非模型动作）。
- 图片入口门控：当前模型 `inputModalities` 不含 image → composer 图片粘贴 / 缩略入口置灰 + 提示（读图工具侧 §1.3 第 4 条错误码兜底）。

### 1.8 插件分工（D-049 能力服务化）

| 层                                                       | 住哪                           | 干什么                                                                                                                             |
| -------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `attachments` 能力服务                                   | **plugin-attachments（新件）** | admit（写盘+校验）/ discard / resolve（句柄文本素材）/ hydrate（读图取内容）；`attachments/` 唯一写者（data-directory 写者表转正） |
| read 图片分支机制 + 围栏特例                             | **plugin-fs（已有）**          | fs 服务加图片读取能力（读字节→降尺寸→base64；D-049 纯适配器纪律——fs-tools 不自带文件实现）+ fence 区内特例                         |
| read 工具定义形状                                        | **plugin-fs-tools（已有）**    | ToolDefinition 描述 / schema 微调 + 图片块结果格式化（fs-tools 头注释：只做形状与格式化）                                          |
| composer 附件行 / 菜单 / 上传 / 消息附件行 / 灯箱        | **plugin-web-ui（已有）**      | 纯 UI 面；消息图片走 `conversation.images` 槽（官方画廊件已注册为默认件——批 3 落码）                                               |
| `user/message` 附件引用字段 + AttachmentService 接口形状 | **packages/protocol**          | 事件形状与公共接口（D-013③ 协议最小化）                                                                                            |
| 句柄文本注入 + 图片水合                                  | **kernel derive（纯函数）**    | 从账本引用生成 / 水合，不需要服务                                                                                                  |
| REST 三端点 + 服务桥                                     | **packages/server**            | goal 端点桥同款先例                                                                                                                |

新服务槽按 D-049「第三方同权提供与消费」——将来换附件存储后端 = 顶替 `attachments` 服务（[dsh] attachment / attachment-local 两层同构的位置）。

## 2. 对照底账（四家机制 × file:line，所核版本见状态行）

| 触碰面     | dsh                                                                                          | ZCode                                                                                      | opencode                                                       | CC                                                 |
| ---------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------- |
| 图片进模型 | base64 内联（规范化 sRGB 存盘 + 请求按路由预算降尺寸）`attachment-local/src/image.ts`        | 内联 base64（artifact store put→dataUrl）`composer/attachmentUpload.ts`                    | data: URI 原生 image part                                      | 粘贴 base64（resize ≤2000px/5MB）`imageResizer.ts` |
| 文件进模型 | **句柄文本**（永不给字节，无条件投影）`llm/src/content.ts:154-160`                           | **路径引用文本**（local_ref）/ 超帽降级 `attachment-path-reference.ts:52-59`               | data URI / file:// URI（server 读）`local-attachment.ts:57-64` | @mention 读原位（无附件系统）                      |
| 读图       | 独立 `read_image` 工具 + `MODEL_DOES_NOT_SUPPORT_IMAGES` 门控 `tool-fs/src/image-error.ts`   | read 内图片分支（5MB/2000px/3.75MB 目标）`read.ts:99-125`、`contracts/tools/read.ts:22-25` | —（协议层原生）                                                | read imageProcessor + token 预算                   |
| 入口       | 粘贴+拖拽+快捷键（无可见钮）`InputBar.tsx:238-325`                                           | 按钮+菜单一项+粘贴+拖拽+工作区事件                                                         | @提及+粘贴+桌面 Rust 独立                                      | 纯 Ctrl+V + @mention                               |
| 输入区呈现 | rail 卡内顶部（缩略图/文件卡/进度/重试）`ComposerAttachments.tsx`                            | 卡内顶部（媒体 48px 缩略块+文件胶囊）`ConversationComposer.tsx:2418-2425`                  | `[Image N]` 标签进文本流                                       | —                                                  |
| 发送后呈现 | 附件行在气泡外上方、气泡只装文字 `UserContent.tsx:23-44`；单图 240px 规则 `MessageImage.tsx` | 图片内联气泡（mention→缩略图）`ConversationImageFileMention.tsx`                           | `[Image N]`                                                    | 消息内图块                                         |
| 弹层       | ImageLightbox                                                                                | ImagePreviewDialog / 右栏附件预览 tab / gallery                                            | DialogImagePreview                                             | —                                                  |
| 限额       | 图 50MB/张、20 张/条、单条 200MB；文件无上限                                                 | 附件 10、图 20MB、文本 64K、长粘贴 >15K 转附件                                             | 20MB/附件、32 路径                                             | base64 5MB 硬帽                                    |
| 上传时序   | **先传后发**（fileUploads 路由，ready 门+重试+权限闸）                                       | 发送时 put（begin/chunk/commit）                                                           | 发送时带 bytes/uri                                             | 无上传                                             |
| 账本纪律   | **事件不存 base64/浏览器路径**；对象不可变永不删                                             | 引用持久化、冷恢复水合（pathReferenceText 原样防前缀漂移）`file-part-hydration.ts:12-15`   | —                                                              | —                                                  |

## 3. 改动面清单（落码范围）

1. **packages/protocol**：`user/message` 增可选 `attachments` 字段；`AttachmentService` 接口形状进 interfaces（词表 +1 服务槽 `attachments`）。
2. **kernel / derive**：句柄文本纯函数 + 图片块水合（从 meta.imageRef 读盘）。
3. **plugins/attachments（新）**：服务件（无工具）；`attachments/` 写者；与 server 的端点桥。
4. **plugins/fs（服务件）**：read 图片读取能力（五格式双探 + 降尺寸阶梯 + base64 5MB 帽 + `MODEL_DOES_NOT_SUPPORT_IMAGES`）+ fence 区内特例（`createFence` 收会话 attachments 路径）；**plugins/fs-tools（工具件）**：read ToolDefinition 描述与 schema 微调、图片块结果格式化（纯适配器纪律：机制不进 fs-tools）。
5. **plugins/web-ui**：composer 附件行 / `+` 菜单 / 隐藏双选择框 / 粘贴 / 拖拽遮罩 / 上传状态与重试 / 消息附件行 / 灯箱 / 预览 tab 桥 / `conversation.images` 官方件 / locales（人话闸过词）。
6. **packages/server**：REST 三端点 + 桥。
7. **测试**：admit 校验矩阵 / 句柄文本 / 围栏特例 / read 图片阶梯与帽 / 限额双检 / 删除对称 / 消息附件行渲染 / e2e（REST 上传→卡片→发送→消息行→预览；真人粘贴留人工活体）。

## 4. 判据（验收）

1. 真 key 真浏览器活体：三入口各走通 → `attachments/` 落盘 → 发送 → 模型侧句柄文本实锚（账本 / 工具卡可见）→ 模型 read 读图 → 工具卡显图片块 → 回复基于图片内容；文件场景模型 read 取到内容并引用。
2. 重启 / 刷新回放：消息附件行还在（缩略图从 `attachments/` 重新水合）；fork 后子会话附件照常可读。
3. 删除对称：草稿 ✕ = 盘上副本消失；发送后无删除入口。
4. 手打路径不产生 `attachments/` 文件、不产生引用字段。
5. 围栏：模型 read `attachments/` 路径不弹审批卡；cwd 外其它路径照旧弹。
6. 能力门控：无 image 模型下图片入口置灰、read 图报 `MODEL_DOES_NOT_SUPPORT_IMAGES`。
7. 限额：超帽拒 + 提示；文件夹超 100 展开文件整次拒。
8. 明暗双主题 + 1920 宽视口截图归档；四图（§1.5）逐条对。

## 5. 范围外（开口，随真实需求另批）

- 音视频附件（ZCode / opencode 有；v1 不做，落普通文件按路径引用）
- @引用 / 命令 chip 化（50-open 挂账其余两件；涉及文本流编辑器，另批评估）
- **composer-input 整迁 Lexical：本批不迁移**——附件行在卡内顶部不进文本流（dsh 同构），装饰层 v1 足够；此结论回写 50-open
- 子会话 / 右栏输入的附件（dsh 子会话只收图；v1 主会话先行）
- 上传秒传 / 断点续传 / 附件 GC（dsh 引用感知 GC 同为未来项）
- 附件搜索 / 管理页

## 6. 落码时同步清单

- `data-directory.md`：写者表 `attachments/` 行（写者 = plugin-attachments，「计划，未落码」→ 已落码）+ §1 顶部现状注
- `interfaces.md`：AttachmentService 形状 + REST 三端点 + 槽位词表 `attachments` 服务槽 + 输出组织契约段工具行/消息行附件句
- `plugins.md`：官方件清单 +1（计数 26→27 口径复核）
- `50-open.md`：本挂账项勾账（图片/文件两件销；@引用/chip 化留）
- ADR D-108 状态行补「✓ 已落码」
- 记忆底账 attachment-four-vendor-catalog 回写落码记录
