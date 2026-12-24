# plugin-attachments

附件件：会话附件存储服务——三入口（粘贴 / 拖拽 / 按钮）进来的图片、文件、文件夹在发送**当时**即拷进会话目录 `attachments/`（草稿态先传后发）；模型只收一条含绝对路径的句柄文本、需要内容时用 read 按需读；账本只存引用（名 / 字节 / 摘要 / 相对路径），永不存 base64。D-108 / [attachment.md](../../docs/20-architecture/attachment.md)。

## 职责

- `attachments` 服务槽唯一官方件（D-049 能力服务化——单件先例 todo/goal 同款）：`admit`（写盘 + 四帽校验）/ `confirm`（盘上重算 bytes/digest + 聚合帽复核）/ `discard`（草稿删除，盘上副本同步删）/ `resolve`（句柄文本素材）/ `root`（attachments 目录绝对路径）；
- `attachments/` 唯一写者（data-directory 写者表；会话目录树内——删除随整树走，fork 整目录复制自动带走）；
- 已发送判据 = **账本扫描**（P1 事件溯源）：`attachments/<id>/` 前缀被任何 user/message 引用即已发送——无第二状态机，崩溃 / 重启 / fork 免对账。

明确不做：内容去重（独立副本避撞名）、上传 GC（崩溃残留草稿随会话删除清）、模型工具（读附件走 fs `read`，图片分支在 plugin-fs）、REST 形状（住 packages/server，goal 端点桥同款）。

## 契约

- 服务接口 `AttachmentService`：形状见 [interfaces.md](../../docs/20-architecture/interfaces.md)（D-108）；引用形状 `SessionAttachment`（`path` 恒 `attachments/` 下相对路径，文件夹带 `files` 计数）。
- 限额四帽（attachment.md §1.6）：单文件 20MB / 单条总量 50MB / 条数 ≤100（文件夹按展开后计）；「图片 5MB 入口帽」作废（存原图方案下无意义）。
- 注入：`session`（目录定位）；错误分型 `AttachmentError` 六码（输入类 400 / 已发送 409，server 端点桥映射）。
- 排队：prompt 条目 `attachments` 随条目持久化（queue v4，只进开场 user/message；steer / veto 不带）。

## 文件 ↔ 设计映射（attachment.md）

| 文件                                                                                | 设计出处           |
| ----------------------------------------------------------------------------------- | ------------------ |
| `src/index.ts`（attachmentsPlugin / admit / confirm / discard / resolve / sentIds） | attachment.md §1   |
| `src/index.test.ts`（admit 校验矩阵 / 四帽 / 删除对称 / 账本扫描判据）              | attachment.md §6   |
| `packages/server/src/app.ts`（REST 三端点桥）                                       | attachment.md §1.1 |

## 判据 ↔ 测试映射

| 判据（attachment.md §4）          | 测试                                                      |
| --------------------------------- | --------------------------------------------------------- |
| 限额：超帽拒 + 文件夹展开计数同帽 | `src/index.test.ts`（总量帽 / 个数帽用例）                |
| 删除对称：草稿删 = 盘上副本消失   | `src/index.test.ts`（discard 幂等 + 已发送 409 分型）     |
| 已发送判据 = 账本扫描             | `src/index.test.ts`（sentIds 扫描 user/message 前缀引用） |
| 真浏览器活体八判据                | attachment.md §4（真 key 真浏览器，验收批执行）           |
