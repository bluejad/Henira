// plugin-attachments 服务槽契约（D-108 / attachment.md §1.1 / §1.8）：会话附件的存储面——
// `attachments/` 唯一写者。模型侧形状（句柄文本注入 / 图片水合）不在此——kernel derive
// 纯函数（attachment.md §1.2）；read 图片分支归 plugin-fs（§1.3）。服务可整槽顶替
// （D-049 第三方同权——换附件存储后端的位置）。
// 存储形状：`attachments/<id>/<name>`（file 单元）/ `attachments/<id>/<folder>/<relPath>`
// （folder 单元）——每次 admit 一个独立单元目录，独立副本避撞名、不做内容去重（D-108 决定 3）。
// 已发送判据 = 账本（任何 user/message 引用过 `attachments/<id>/` 前缀即已发送）——
// 无第二状态机，崩溃 / 重启 / fork 免对账（P1 事件溯源）。

import type { SessionAttachment } from "./services.js";

/** attachments 限额（session.md §2.2 四帽的 D-108 逐帽处置，attachment.md §1.6）：
 *  单文件 20MB 沿用（图片同帽——存原图方案下图片就是文件）；旧图片 5MB 入口帽**作废**
 *  （成因是 base64 内联时代的字节帽，存原图 + 读图降尺寸后无意义）；总量 50MB 保留兜底；
 *  个数 ≤100 沿用（文件夹按展开后文件计数）。值源唯一在此；config-loader 再出口保 M1 兼容 */
export const ATTACHMENT_LIMITS = {
  fileBytes: 20_000_000,
  totalBytes: 50_000_000,
  count: 100,
};

/** 宿主入口统一校验（session.md §2.2 原形状，config-loader 原地转出口）：按引用列表 +
 *  对应字节逐条单帽校验、总量兜底、个数封顶。plugin-attachments 的 confirm 另带文件夹
 *  展开计数与盘上重算，不复用本函数（形状不同） */
export function validateAttachments(
  attachments: readonly SessionAttachment[],
  sizes: readonly number[],
): void {
  if (attachments.length > ATTACHMENT_LIMITS.count)
    throw new Error(`attachments exceed ${ATTACHMENT_LIMITS.count}`);
  let total = 0;
  attachments.forEach((a, i) => {
    const size = sizes[i] ?? 0;
    total += size;
    if (size > ATTACHMENT_LIMITS.fileBytes)
      throw new Error(`attachment "${a.path}" exceeds ${ATTACHMENT_LIMITS.fileBytes} bytes`);
  });
  if (total > ATTACHMENT_LIMITS.totalBytes)
    throw new Error(`attachments exceed ${ATTACHMENT_LIMITS.totalBytes} bytes total`);
}

/** 附件句柄文本（D-108 §1.2，模型面唯一附件可见面）——derive 请求装配时从账本引用生成的
 *  纯函数。模板结构出处 [dsh] llm content.ts fileHandleText + [zcode] attachment-path-reference：
 *  名 / 字节 / 摘要前缀 8 位 / 绝对路径 + 读指令四要素；模型面语言恒英文（grep/glob 空态同规）。
 *  字节 / 摘要缺席（老账本）时省略该段；mime 缺省 file。协议层零 node 依赖——路径拼接手写。 */
export function renderAttachmentHandleText(
  refs: readonly SessionAttachment[],
  sessionDirectory: string,
): string {
  const root = sessionDirectory.replace(/[\\/]+$/, "");
  const lines = refs.map((ref) => {
    const name = ref.name ?? ref.path.split("/").pop() ?? ref.path;
    const absolutePath = `${root}/${ref.path}`;
    if (typeof ref.files === "number") {
      return `[Folder "${name}" (${ref.files} files) — read-only copy saved at "${absolutePath}". Browse it with your file tools when you need its contents.]`;
    }
    const mime = ref.mime ?? "file";
    const digest =
      typeof ref.digest === "string" && ref.digest.length > 0
        ? `sha256:${ref.digest.slice(0, 8)}`
        : "";
    const size =
      typeof ref.bytes === "number"
        ? ` (${ref.bytes} bytes${digest === "" ? "" : `, ${digest}`})`
        : digest === ""
          ? ""
          : ` (${digest})`;
    return `[Attached ${mime}: "${name}"${size} — verbatim read-only copy saved at "${absolutePath}". Use your file reading tools on that path when you need its contents.]`;
  });
  return lines.join("\n");
}

/** admit 输入：一次选择 = 一个单元（file 或 folder）。folder 的 relPath 由客户端按
 *  multipart part name 携带（浏览器 webkitdirectory 的 File.webkitRelativePath 在
 *  multipart 序列化中不保留——part name 是唯一可带相对路径的载体） */
export interface AttachmentAdmitInput {
  kind: "file" | "folder";
  /** 展示名：file = 文件名；folder = 文件夹名（路径段安全字符，不含分隔符与 ".."） */
  name: string;
  /** MIME 提示（浏览器提供；只进句柄文本与 UI 展示，不做能力判定） */
  mime?: string;
  /** kind = "file"：文件字节 */
  data?: Uint8Array;
  /** kind = "folder"：展开后的文件清单（relPath = 文件夹内相对路径，"/" 分隔） */
  entries?: readonly AttachmentEntryInput[];
}

export interface AttachmentEntryInput {
  /** 文件夹内相对路径（"/" 分隔；每段须为安全路径段） */
  relPath: string;
  mime?: string;
  data: Uint8Array;
}

/** admit 产物（POST 响应体）。发送时客户端按 path 回传；bytes / digest 由服务端
 *  confirm 以盘上重算为准（客户端回显不作数） */
export interface AdmittedAttachment {
  /** 单元 id = `attachments/` 下目录名（REST DELETE / GET content 按 id 寻址） */
  id: string;
  name: string;
  mime?: string;
  bytes: number;
  /** sha256 全 hex（file 单元）；folder 单元无 */
  digest?: string;
  /** 相对会话目录的引用路径（session.md §2.2：恒 `attachments/` 前缀） */
  path: string;
  /** folder 单元的展开文件数 */
  files?: number;
}

/** confirm 输入（发送端点回传的引用）——path 必传；name / mime 为客户端回显（仅展示面） */
export interface AttachmentRefInput {
  path: string;
  name?: string;
  mime?: string;
}

/** resolve 产物（REST GET content / 预览桥取内容用） */
export interface ResolvedAttachment {
  /** file 单元 = 文件绝对路径；folder 单元 = 目录绝对路径 */
  absolutePath: string;
  kind: "file" | "folder";
  name: string;
  /** file 单元的字节大小（stat） */
  bytes?: number;
}

/** 附件能力统一错误：code 稳定（端点层可分型），message 面向模型 / 客户端、恒英文（D-050，
 *  FsError 同款纪律）。端点分型：400（输入/限额/缺失）→ confirm/admit 输入类；
 *  409（已发送）→ discard 撞账本 */
export class AttachmentError extends Error {
  constructor(
    readonly code:
      | "ATTACHMENT_INVALID_INPUT"
      | "ATTACHMENT_TOO_LARGE"
      | "ATTACHMENT_TOO_MANY"
      | "ATTACHMENT_TOTAL_EXCEEDED"
      | "ATTACHMENT_MISSING"
      | "ATTACHMENT_SENT",
    message: string,
  ) {
    super(message);
    this.name = "AttachmentError";
  }
}

/** 附件服务（SlotMap `attachments` 槽；inject ["session"]——目录与会话账本都从 session 槽取）。
 *  外圈官方件可停用：停用后上传端点 404，带附件引用的历史账本照常打开（句柄文本注入
 *  不依赖本件——derive 只读账本引用） */
export interface AttachmentService {
  /** 写盘 admit（`attachments/` 唯一写者）：单元落 `attachments/<id>/`，sha256，
   *  单侧限额校验（attachment.md §1.6：单文件 20MB 图同帽 / 文件夹展开计数 ≤100 /
   *  文件夹总量 50MB 兜底） */
  admit(input: AttachmentAdmitInput): Promise<AdmittedAttachment>;
  /** 发送前核验（prompt 端点在 loop.send 之前调）：路径合法 + 盘上在 + bytes / digest
   *  以盘重算 + 聚合四帽（个数 ≤100 含文件夹展开 / 总量 ≤50MB）→ 落账本的引用形状 */
  confirm(refs: readonly AttachmentRefInput[]): Promise<SessionAttachment[]>;
  /** 草稿删除（D-108 决定 3 删除对称）：账本已引用 → AttachmentError("ATTACHMENT_SENT")
   *  （端点转 409）；否则删盘上单元 → true；单元本就不在 → true（幂等） */
  discard(id: string): Promise<boolean>;
  /** 解析单元（文件单元 = 唯一文件；folder 单元 = 唯一子目录）；缺失 → undefined */
  resolve(id: string): Promise<ResolvedAttachment | undefined>;
  /** `attachments/` 绝对根（fence 区内特例的判定输入——attachment.md §1.3.5，fs 批接线） */
  root(): string;
}
