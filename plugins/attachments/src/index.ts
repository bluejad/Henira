// plugin-attachments（D-108 / attachment.md）：会话附件服务件——`attachments/` 唯一写者。
// 无工具、无新事件类型：附件引用寄宿 `user/message`（session.md §2.2）；已发送判据 =
// 账本（discard 扫 session.events()，P1 事件溯源——无第二状态机，崩溃 / 重启 / fork 免对账）。
// 存储形状：`attachments/<id>/<name>`（file）/ `attachments/<id>/<folder>/<relPath>`（folder）——
// 每次 admit 一个独立单元目录（独立副本避撞名、不做内容去重，D-108 决定 3）。
// 服务面契约见 @henira/protocol attachment.ts；REST 三端点桥在 packages/server（goal 同款）；
// 模型侧句柄文本注入与图片水合在 kernel derive（attachment.md §1.2，后续批）。
// 装配：attachmentsPlugin()（inject session——目录与会话账本都从 session 槽取）。

import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ServiceDefinition } from "@henira/kernel";
import {
  asHeniraContext,
  AttachmentError,
  ATTACHMENT_LIMITS,
  type AdmittedAttachment,
  type AttachmentAdmitInput,
  type AttachmentEntryInput,
  type AttachmentRefInput,
  type AttachmentService,
  type ResolvedAttachment,
  type SessionAttachment,
  type SessionEvent,
} from "@henira/protocol";

/** 单元 id = 目录名段（randomUUID；REST 寻址键） */
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
/** 引用路径形状：恒 attachments/ 前缀（session.md §2.2——禁止绝对路径、禁止嵌 sessionId） */
const REF_RE = /^attachments\/([A-Za-z0-9-]+)(\/.+)$/;

/** Windows 保留字符 + 分隔符 + 点段 + 保留设备名（con/prn/aux/nul/com1-9/lpt1-9）统一拒
 *  （路径段安全闸；服务面 message 恒英文，D-050） */
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..+)?$/i;

function safeSegment(name: string): string {
  if (
    typeof name !== "string" ||
    name.length === 0 ||
    name !== name.trim() ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    /[:*?"<>|\0]/.test(name) ||
    WINDOWS_RESERVED_NAME.test(name)
  ) {
    throw new AttachmentError("ATTACHMENT_INVALID_INPUT", `unsafe name: "${name}"`);
  }
  return name;
}

/** 文件夹内相对路径：每段过 safeSegment，"/" 显式分隔（反斜杠不收——Windows 分隔符禁用） */
function safeRelPath(relPath: string): string {
  const parts = typeof relPath === "string" ? relPath.split("/") : [];
  if (parts.length === 0) {
    throw new AttachmentError("ATTACHMENT_INVALID_INPUT", `unsafe relative path: "${relPath}"`);
  }
  return parts.map((segment) => safeSegment(segment)).join("/");
}

function sha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export interface AttachmentsServiceOptions {
  /** 会话目录（`attachments/` 的父目录；生产 = session.directory） */
  directory: string;
  /** 会话事件读数（已发送判据 = 账本扫描；生产 = session.events()，测试注内存数组） */
  events: () => readonly SessionEvent[];
}

export function createAttachmentsService(opts: AttachmentsServiceOptions): AttachmentService {
  const root = path.join(opts.directory, "attachments");
  const assertId = (id: string): string => {
    if (typeof id !== "string" || !ID_RE.test(id)) {
      throw new AttachmentError("ATTACHMENT_INVALID_INPUT", `malformed attachment id: "${id}"`);
    }
    return id;
  };
  const unitDir = (id: string): string => path.join(root, id);

  /** 已发送判据：任何 user/message 引用过 `attachments/<id>/` 前缀（账本即事实源） */
  const sentIds = (): Set<string> => {
    const ids = new Set<string>();
    for (const event of opts.events()) {
      if (event.type !== "user/message") continue;
      const refs = (event.data as { attachments?: SessionAttachment[] }).attachments ?? [];
      for (const ref of refs) {
        const match = typeof ref?.path === "string" ? REF_RE.exec(ref.path) : null;
        if (match !== null) ids.add(match[1]);
      }
    }
    return ids;
  };

  async function admitFile(
    id: string,
    name: string,
    mime: string | undefined,
    data: Uint8Array,
  ): Promise<AdmittedAttachment> {
    if (!(data instanceof Uint8Array)) {
      throw new AttachmentError("ATTACHMENT_INVALID_INPUT", "file data must be bytes");
    }
    if (data.length > ATTACHMENT_LIMITS.fileBytes) {
      throw new AttachmentError(
        "ATTACHMENT_TOO_LARGE",
        `"${name}" exceeds ${ATTACHMENT_LIMITS.fileBytes} bytes`,
      );
    }
    const dir = unitDir(id);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), data);
    return {
      id,
      name,
      ...(mime !== undefined ? { mime } : {}),
      bytes: data.length,
      digest: sha256(data),
      path: `attachments/${id}/${name}`,
    };
  }

  async function admitFolder(
    id: string,
    name: string,
    entries: readonly AttachmentEntryInput[],
  ): Promise<AdmittedAttachment> {
    if (entries.length === 0) {
      throw new AttachmentError("ATTACHMENT_INVALID_INPUT", "folder entries required");
    }
    if (entries.length > ATTACHMENT_LIMITS.count) {
      throw new AttachmentError(
        "ATTACHMENT_TOO_MANY",
        `folder "${name}" expands to ${entries.length} files (cap ${ATTACHMENT_LIMITS.count})`,
      );
    }
    const seen = new Set<string>();
    let total = 0;
    const writes: { rel: string[]; data: Uint8Array }[] = [];
    for (const entry of entries) {
      const rel = safeRelPath(entry.relPath);
      if (seen.has(rel)) {
        throw new AttachmentError("ATTACHMENT_INVALID_INPUT", `duplicate entry "${rel}"`);
      }
      seen.add(rel);
      if (!(entry.data instanceof Uint8Array)) {
        throw new AttachmentError("ATTACHMENT_INVALID_INPUT", "entry data must be bytes");
      }
      if (entry.data.length > ATTACHMENT_LIMITS.fileBytes) {
        throw new AttachmentError(
          "ATTACHMENT_TOO_LARGE",
          `"${rel}" exceeds ${ATTACHMENT_LIMITS.fileBytes} bytes`,
        );
      }
      total += entry.data.length;
      writes.push({ rel: rel.split("/"), data: entry.data });
    }
    if (total > ATTACHMENT_LIMITS.totalBytes) {
      throw new AttachmentError(
        "ATTACHMENT_TOTAL_EXCEEDED",
        `folder "${name}" exceeds ${ATTACHMENT_LIMITS.totalBytes} bytes total`,
      );
    }
    const dir = unitDir(id);
    await fs.mkdir(dir, { recursive: true });
    for (const write of writes) {
      const target = path.join(dir, name, ...write.rel);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, write.data);
    }
    return { id, name, bytes: total, path: `attachments/${id}/${name}`, files: entries.length };
  }

  async function countFiles(dir: string): Promise<number> {
    let count = 0;
    const stack = [dir];
    while (stack.length > 0) {
      const current = stack.pop() as string;
      for (const entry of await fs.readdir(current, { withFileTypes: true })) {
        if (entry.isDirectory()) stack.push(path.join(current, entry.name));
        else if (entry.isFile()) count += 1;
      }
    }
    return count;
  }

  return {
    async admit(input) {
      const id = randomUUID();
      const name = safeSegment(input.name);
      if (input.kind === "file") {
        return admitFile(id, name, input.mime, input.data as Uint8Array);
      }
      return admitFolder(id, name, input.entries ?? []);
    },

    async confirm(refs) {
      const seen = new Set<string>();
      const out: SessionAttachment[] = [];
      let totalBytes = 0;
      let expandedCount = 0;
      for (const ref of refs) {
        if (typeof ref?.path !== "string" || ref.path.includes("\\") || ref.path.includes("..")) {
          throw new AttachmentError(
            "ATTACHMENT_INVALID_INPUT",
            `malformed attachment path: "${String(ref?.path)}"`,
          );
        }
        const match = REF_RE.exec(ref.path);
        if (match === null || !ID_RE.test(match[1])) {
          throw new AttachmentError(
            "ATTACHMENT_INVALID_INPUT",
            `malformed attachment path: "${ref.path}"`,
          );
        }
        if (seen.has(ref.path)) continue; // 同一引用在同一条消息里只落一次
        seen.add(ref.path);
        const absolute = path.join(opts.directory, ...ref.path.split("/"));
        const stat = await fs.stat(absolute).catch(() => undefined);
        if (stat === undefined) {
          throw new AttachmentError(
            "ATTACHMENT_MISSING",
            `attachment "${ref.path}" is gone from disk`,
          );
        }
        const base: SessionAttachment = {
          path: ref.path,
          ...(ref.name !== undefined ? { name: ref.name } : {}),
          ...(ref.mime !== undefined ? { mime: ref.mime } : {}),
        };
        if (stat.isDirectory()) {
          const files = await countFiles(absolute);
          expandedCount += files;
          out.push({ ...base, files });
        } else {
          // bytes / digest 以盘上重算为准（客户端回显不作数——attachment.md §1.2 判据素材）
          const data = await fs.readFile(absolute);
          if (data.length > ATTACHMENT_LIMITS.fileBytes) {
            throw new AttachmentError(
              "ATTACHMENT_TOO_LARGE",
              `"${ref.path}" exceeds ${ATTACHMENT_LIMITS.fileBytes} bytes`,
            );
          }
          totalBytes += data.length;
          expandedCount += 1;
          out.push({ ...base, bytes: data.length, digest: sha256(data) });
        }
      }
      if (expandedCount > ATTACHMENT_LIMITS.count) {
        throw new AttachmentError(
          "ATTACHMENT_TOO_MANY",
          `message attachments exceed ${ATTACHMENT_LIMITS.count} files (folders count expanded)`,
        );
      }
      if (totalBytes > ATTACHMENT_LIMITS.totalBytes) {
        throw new AttachmentError(
          "ATTACHMENT_TOTAL_EXCEEDED",
          `message attachments exceed ${ATTACHMENT_LIMITS.totalBytes} bytes total`,
        );
      }
      return out;
    },

    async discard(id) {
      assertId(id);
      if (sentIds().has(id)) {
        throw new AttachmentError(
          "ATTACHMENT_SENT",
          `attachment ${id} is referenced by a sent message and cannot be deleted`,
        );
      }
      await fs.rm(unitDir(id), { recursive: true, force: true });
      return true;
    },

    async resolve(id) {
      if (typeof id !== "string" || !ID_RE.test(id)) return undefined;
      const list = await fs.readdir(unitDir(id), { withFileTypes: true }).catch(() => undefined);
      if (list === undefined) return undefined;
      const dirs = list.filter((entry) => entry.isDirectory());
      const files = list.filter((entry) => entry.isFile());
      if (dirs.length === 1 && files.length === 0) {
        return {
          absolutePath: path.join(unitDir(id), dirs[0].name),
          kind: "folder",
          name: dirs[0].name,
        };
      }
      if (files.length > 0) {
        const absolutePath = path.join(unitDir(id), files[0].name);
        const stat = await fs.stat(absolutePath);
        return { absolutePath, kind: "file", name: files[0].name, bytes: stat.size };
      }
      return undefined;
    },

    root() {
      return root;
    },
  };
}

/** 官方附件服务件（外圈可停用：停用后上传端点 404，带附件引用的历史账本照常打开——
 *  句柄文本注入不依赖本件，derive 只读账本引用） */
export function attachmentsPlugin(): ServiceDefinition<AttachmentService> {
  return {
    name: "attachments",
    inject: ["session"],
    start(ctx) {
      const cx = asHeniraContext(ctx);
      const session = cx.get("session");
      return createAttachmentsService({
        directory: session.directory,
        events: () => session.events(),
      });
    },
  };
}
