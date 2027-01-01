// HTTP 面（interfaces.md server 段 REST 命令面 + SSE）：回环三件套中间件（D-035 判据⑤——
// 只绑回环由 server.ts 负责，此处管 Host/Origin 校验与可选 token）+ REST 路由 + SSE 端点。
// SSE 帧序 = connected → 在订会话快照帧 → 增量帧混排；15s 注释心跳；有界队列溢出断开。

import { randomBytes } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import {
  Dictionary,
  PermissionRulesFileError,
  SNAPSHOT,
  scanUiAssets,
} from "@henira/config-loader";
import { sessionAllowance } from "@henira/plugin-approval";
import { commandsPlugin } from "@henira/plugin-commands";
import {
  browseDirectories,
  type DirRegistry,
  deriveSurface,
  SessionLockedError,
  sameCwd,
} from "@henira/plugin-session";
import type { CommandInfo, CommandService } from "@henira/protocol";
import {
  type AdmittedAttachment,
  APPROVAL_FEEDBACK_MAX,
  AttachmentError,
  type AttachmentRefInput,
  type AttachmentService,
  COMPACTION_INSTRUCTIONS_MAX,
  type CompactionService,
  type ContextReading,
  DECISIONS,
  decodeUtf8Prefix,
  deriveSessionTitle,
  fitsApprovalFeedback,
  type GoalBanner,
  type GoalChangeEventData,
  GoalError,
  type GoalService,
  looksBinary,
  PERMISSION_MODES,
  type PermissionRule,
  type PermissionSnapshot,
  QUESTION_CUSTOM_MAX,
  REASONING_EFFORTS,
  type ReasoningCapability,
  type ReasoningOption,
  reasoningCapability,
  rebuildProjection,
  restoreContextReading,
  type ServerFrame,
  type SessionAttachment,
  type SessionEvent,
  type SessionUiState,
  type SkillSummary,
  type SubagentService,
  sliceRowsPage,
  WORKSPACE_FILE_MAX_BYTES,
  type WorkspaceFileContent,
} from "@henira/protocol";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Fanout } from "./fanout.js";
import {
  globalPermissionView,
  listPermissionProjects,
  projectPermissionView,
  removeGlobalPermissionRule,
  removeProjectPermissionRule,
} from "./permission-projects.js";
import type { SessionRegistry } from "./session-registry.js";
import {
  listCredentialProviders,
  type ModelsFile,
  readModelsFile,
  readSettings,
  removeCredential,
  writeCredential,
  writeModelsFile,
  writeSettings,
} from "./settings-store.js";
import { injectImportMap, lookupUiShim } from "./ui-shims.js";
import {
  readGlobalUiState,
  readSessionUiState,
  validateSessionUiState,
  writeGlobalUiState,
  writeSessionUiState,
} from "./ui-state-store.js";

/** 每订阅者有界队列容量；溢出 = 断开（volatile：客户端重连重拉快照） */
const QUEUE_CAP = 256;
const HEARTBEAT_MS = 15_000;
/** 快照尾部窗口行数（长会话分页——历史经 /rows 翻页拉取；ZCode snapshotTailWindowRows 同档） */
const SNAPSHOT_TAIL_ROWS = 60;
/** rows 翻页单页上限（服务端钳制；ZCode rowsRangeMaxLimit 同档） */
const ROWS_PAGE_MAX = 200;

/** 规则 body 校验（R199 管理面）：与账本/config 窄化同口径——命令约束只收非空字符串。
 *  session 撤销只接受 allow（账本 validator 同界）；项目/全局删除 allow/deny 都收。 */
const permissionRuleMatchSchema = z.object({
  tool: z.string().min(1),
  commandExact: z.string().min(1).optional(),
  commandPrefix: z.string().min(1).optional(),
  commandContains: z.string().min(1).optional(),
  pathExact: z.string().min(1).optional(),
});
const permissionRuleSchema = z.object({
  match: permissionRuleMatchSchema,
  decision: z.enum(["allow", "deny"]),
});
const sessionRevokeRuleSchema = z.object({
  match: permissionRuleMatchSchema,
  decision: z.literal("allow"),
});

/** 规则文件 corrupt（手改语法错等）→ 409；写盘错误继续抛（500 + 终端日志） */
function corruptRulesResponse(c: Context, err: unknown): Response | undefined {
  if (err instanceof PermissionRulesFileError && err.reason === "corrupt") {
    return c.json({ error: "permissions file is corrupt" }, 409);
  }
  return undefined;
}

export interface AppDeps {
  registry: SessionRegistry;
  /** 登记工作目录注册表（data-directory §4 projects.json） */
  dirs: DirRegistry;
  fanout: Fanout;
  /** 全局数据根（HENIRA_HOME；state/ui.json 与 projects/ 都在它下面） */
  dataDir: string;
  globalDir: string;
  /** 用户级插件根（data-directory §2:61：~/.henira/plugins——批 C 修正，勿再拼 config/） */
  pluginRoot: string;
  version: string;
  startedAt: number;
  token?: string;
  /** web 静态产物目录（packages/web/dist-web；缺席 = 纯 API 服务） */
  webDist?: string;
  /** 模型字典（模型管理面 presets/refresh 用；缺席 = 现场构造 Dictionary） */
  dictionary?: ModelDictionary;
}

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);

function splitHostPort(host: string): [string, string] {
  const index = host.lastIndexOf(":");
  if (index === -1) return [host, ""];
  return [host.slice(0, index), host.slice(index + 1)];
}

function isLoopbackHost(host: string | undefined): boolean {
  if (host === undefined) return false;
  const hostname = host.includes(":") ? splitHostPort(host)[0] : host;
  return LOOPBACK_HOSTNAMES.has(hostname.toLowerCase());
}

/** web 源解析（GET /api/web/sources 的显示面）：已配置 → 配置值；没配 → 唯一可用者；
 *  歧义 / 零可用 → null（UI 显示占位——零可用引导配 key，歧义引导选择）。
 *  与 plugin-web 执行期缺省选择同一条 sole-available 规则——此处只管显示，不替代执行语义；
 *  sdk runtime 形态有同构副本（跨形态不复用实现，同 connectProvider 先例）。 */
function resolveWebSource(
  configured: string | null,
  providers: { id: string; available: boolean }[],
): string | null {
  if (configured !== null) return configured;
  const available = providers.filter((p) => p.available);
  return available.length === 1 ? available[0].id : null;
}

/** 模型字典（config-loader Dictionary：快照 + 缓存 + 在线刷新；测试可注入桩） */
export type ModelDictionary = Pick<Dictionary, "loadCache" | "refresh" | "entries" | "lookup">;

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  // 懒挂载锁冲突（重启续聊：另一活进程持锁）→ 409，形状与 DELETE busy 拒绝一致
  app.onError((err, c) => {
    if (err instanceof SessionLockedError) {
      return c.json(
        { code: "session_busy", message: "session is locked by another live process" },
        409,
      );
    }
    throw err;
  });

  // ── 三件套之 ③：Host / Origin 校验（防恶意网页把域名解析到回环冒充访问本机服务）──
  app.use("/api/*", async (c, next) => {
    if (!isLoopbackHost(c.req.header("host"))) {
      return c.json({ error: "forbidden host" }, 403);
    }
    const origin = c.req.header("origin");
    if (origin !== undefined) {
      try {
        const parsed = new URL(origin);
        if (!LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
          return c.json({ error: "forbidden origin" }, 403);
        }
      } catch {
        return c.json({ error: "forbidden origin" }, 403);
      }
    }
    await next();
  });

  // ── 三件套之可选 token 位：HENIRA_SERVER_TOKEN 设置时启用（Bearer / ?token=）──
  app.use("/api/*", async (c, next) => {
    if (deps.token === undefined) return next();
    const header = c.req.header("authorization");
    const provided = header?.startsWith("Bearer ") ? header.slice(7) : c.req.query("token");
    if (provided !== deps.token) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  });

  // ── server ──
  app.get("/api/server/info", async (c) => {
    const settings = await readSettings(deps.globalDir);
    return c.json({ version: deps.version, startedAt: deps.startedAt, model: settings?.model });
  });

  // ── 会话注册表 ──
  app.post("/api/sessions", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { cwd?: string };
    if (body.cwd !== undefined && !isAbsoluteCwd(body.cwd)) {
      return c.json({ error: "cwd must be an absolute path" }, 400);
    }
    try {
      const entry = await deps.registry.create({ cwd: body.cwd });
      await deps.dirs.upsert(entry.cwd, entry.id); // 带目录建会话 = 自动登记（data-directory §4 权威列表）
      // 形状 = SessionSummary（协议契约）：updatedAt 缺了会让客户端排序/显示拿 undefined
      return c.json({ id: entry.id, cwd: entry.cwd, updatedAt: Date.now(), busy: false });
    } catch (err) {
      // P1-B（复审 2026-12-18）：建会话失败必须有形状——裸 500 空体无从排查；
      // 引擎回落生效后正常走不到这里，此条是其余装配失败的兜底
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[server] create session failed: ${message}`);
      return c.json({ error: message }, 500);
    }
  });

  app.get("/api/sessions", async (c) => {
    return c.json(await deps.registry.list());
  });

  app.get("/api/sessions/:id/snapshot", async (c) => {
    const id = c.req.param("id");
    const entry = deps.registry.get(id);
    if (entry !== undefined) {
      return c.json(deps.registry.snapshotOf(entry, SNAPSHOT_TAIL_ROWS));
    }
    // 子代理子会话（M5）：不在顶层 #entries（session-registry #children）——客户端断档
    // 回拉（SDK 事件泵 seq 跳号 → GET /snapshot）必须认得子会话，否则回拉 404、
    // 子会话视图永久失步（子 tab 卡「工作中」、刷新才好——interfaces #19）
    const child = deps.registry.childEntry(id);
    if (child !== undefined) {
      return c.json(deps.registry.snapshotOf(child, SNAPSHOT_TAIL_ROWS));
    }
    // 磁盘历史会话（本进程未装配）：从账本重建快照（真相兜底）
    const events = await deps.registry.ledgerEvents(id);
    if (events === undefined) return c.json({ error: "session not found" }, 404);
    const projection = rebuildProjection(events);
    const snap = projection.snapshot(id, deps.fanout.currentSeq(id), {
      tailRows: SNAPSHOT_TAIL_ROWS,
    });
    // R202/D-085：磁盘快照与已装配会话同源派生标题（不再只靠前端 rows 兜底）
    const title = deriveSessionTitle(projection.rows);
    // 磁盘会话的 goal 活态（评审批补漏）：未装配也要显示 durable 相位（armed 恒 disarmed）
    const goalBanner = goalBannerFromLedger(events);
    // 余量恢复（compaction.md §4.11）：未装配也要显示——从账本锚点重算（partial：明细不可得）
    const context = await diskContext(events);
    const state: SessionUiState = {
      ...snap.state,
      ...(goalBanner !== undefined ? { goal: goalBanner } : {}),
      ...(context !== undefined ? { context } : {}),
    };
    return c.json({
      ...snap,
      ...(title !== undefined ? { title } : {}),
      state,
    });
  });

  // ── 行翻页（长会话历史：before = rowSeq 排他游标；轮边界补齐在 sliceRowsPage 共享实现）──
  app.get("/api/sessions/:id/rows", async (c) => {
    const id = c.req.param("id");
    const beforeRaw = c.req.query("before");
    const before = beforeRaw === undefined || beforeRaw === "" ? undefined : Number(beforeRaw);
    if (before !== undefined && (!Number.isFinite(before) || before < 0)) {
      return c.json({ error: "before must be a non-negative number" }, 400);
    }
    const limitRaw = c.req.query("limit");
    const limitParsed = limitRaw === undefined ? SNAPSHOT_TAIL_ROWS : Number(limitRaw);
    const limit = Math.min(
      Math.max(Number.isFinite(limitParsed) ? Math.floor(limitParsed) : SNAPSHOT_TAIL_ROWS, 1),
      ROWS_PAGE_MAX,
    );
    const page = await deps.registry.sessionRows(id, before, limit);
    if (page === undefined) return c.json({ error: "session not found" }, 404);
    return c.json(page);
  });

  // ── 输入投递（D-045 单口：闲直跑 / 忙入队；模型/思考按次覆盖可选——每次提问绑定）──
  app.post("/api/sessions/:id/prompt", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const parsed = z
      .object({
        text: z.string().min(1),
        // 模型面文本（commands 三次修订，展示/模型面分离）：账本 user 行存 text（展示原文），
        // 模型组装用 modelText（斜杠命令 token 合成）；缺席 = text 同用于两面
        modelText: z.string().min(1).optional(),
        steer: z.boolean().optional(),
        modelId: z.string().min(1).optional(),
        reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
        // 权限模式（D-080：按每次提问绑定；缺省 = ask——fail-closed）
        permissionMode: z.enum(PERMISSION_MODES).optional(),
        // 附件引用（D-108 / attachment.md §1.1）：客户端回传 admit 产物（path 寻址；
        // name/mime 回显仅供展示）——send 前 confirm 以盘重算 bytes/digest + 聚合四帽
        attachments: z
          .array(
            z.object({
              path: z.string().min(1),
              name: z.string().min(1).optional(),
              mime: z.string().min(1).optional(),
            }),
          )
          .optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "text required" }, 400);
    // 附件核验（在 loop.send 之前；失败 = 消息不发，草稿仍可删——删除对称成立）
    let attachments: SessionAttachment[] | undefined;
    if (parsed.data.attachments !== undefined) {
      let attachmentService: AttachmentService;
      try {
        attachmentService = entry.ctx.get("attachments");
      } catch {
        return c.json({ error: "attachments unavailable", code: "ATTACHMENTS_UNAVAILABLE" }, 404);
      }
      try {
        attachments = await attachmentService.confirm(
          parsed.data.attachments as AttachmentRefInput[],
        );
      } catch (err) {
        if (err instanceof AttachmentError) {
          return c.json({ error: err.message, code: err.code }, 400);
        }
        throw err;
      }
    }
    const receipt = await entry.ctx.get("loop").send(parsed.data.text, {
      steer: parsed.data.steer,
      modelText: parsed.data.modelText,
      modelId: parsed.data.modelId,
      reasoningEffort: parsed.data.reasoningEffort,
      permissionMode: parsed.data.permissionMode,
      ...(attachments !== undefined ? { attachments } : {}),
    });
    return c.json({ queued: receipt.id !== "", id: receipt.id === "" ? null : receipt.id });
  });

  // 排队条目删除（排队卡行级操作）；条目不存在 404
  app.delete("/api/sessions/:id/queue/:entryId", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const ok = await entry.ctx.get("loop").remove(c.req.param("entryId"));
    return c.json(ok ? { ok: true } : { error: "entry not found" }, ok ? 200 : 404);
  });

  // 恢复中断冻结的队列冲刷（取队头开新回合，回合末自动续冲）；无冻结/无条目 ok:false
  app.post("/api/sessions/:id/queue/resume", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    return c.json({ ok: await entry.ctx.get("loop").resume() });
  });

  // 立即发送（抢占式）：停止当前回合并以该条开新回合（排队卡行级操作）；条目不存在 404
  app.post("/api/sessions/:id/queue/:entryId/promote", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const ok = await entry.ctx.get("loop").promote(c.req.param("entryId"));
    return c.json(ok ? { ok: true } : { error: "entry not found" }, ok ? 200 : 404);
  });

  app.post("/api/sessions/:id/steer", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const parsed = z
      .object({ entryId: z.string().min(1) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "entryId required" }, 400);
    return c.json({ ok: await entry.ctx.get("loop").steer(parsed.data.entryId) });
  });

  app.post("/api/sessions/:id/interrupt", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    await entry.ctx.get("loop").interrupt();
    return c.json({ ok: true });
  });

  // 手动压缩（compaction.md §4.10）：说明可空、上限 2 000 码点；响应四态
  // { state, reason? }（skipped / rejected 带原因）。未装压缩件 = 404。
  app.post("/api/sessions/:id/compact", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const parsed = z
      .object({ instructions: z.string().optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "invalid body" }, 400);
    if (
      parsed.data.instructions !== undefined &&
      [...parsed.data.instructions].length > COMPACTION_INSTRUCTIONS_MAX
    ) {
      return c.json({ error: "instructions too long" }, 400);
    }
    let service: CompactionService;
    try {
      service = entry.ctx.get("compaction");
    } catch {
      return c.json({ error: "compaction unavailable" }, 404);
    }
    const response = await service.request(
      parsed.data.instructions !== undefined
        ? { instructions: parsed.data.instructions }
        : undefined,
    );
    return c.json(response);
  });

  // ── 命令面（commands.md §4，D-102）────────────────────────────────
  // 用户级命令读者直读兜底（commands.md §4 七次修订 / interfaces #35）：键解析全不中
  // （顶层与父会话都未挂载的已结算子会话 / 磁盘历史会话）时直读用户级插件包目录——表与
  // 装配件同源同真（同一读者同一根），零装配成本（P1-1 口径不破）。技能区 cwd 相关，
  // 直读路缺席（挂载后客户端重拉补齐——P2-2 不缓存空表同口径）。
  let standaloneCommands: CommandService | undefined;
  const standaloneCommandsReader = async (): Promise<CommandService | undefined> => {
    if (standaloneCommands !== undefined) return standaloneCommands;
    try {
      const definition = commandsPlugin({ heniraHome: deps.dataDir });
      // 官方件 start() 零参（七次修订后无 inject——命令源与会话无关），直起即得读者
      standaloneCommands = await (definition.start as () => Promise<CommandService>)();
    } catch {
      return undefined; // plugin-commands 包缺席：命令区缺席（降级口径同缺件）
    }
    return standaloneCommands;
  };

  // GET 命令 + 技能两区一次给齐（菜单数据源，composer 预拉缓存）。**只读在册会话，
  // 不触发装配**（盲审 P1-1：requireEntry 会 attach 整机——历史会话浏览零装配成本口径，
  // session-registry attach 注释同款）；未装配 → 空表（挂载后客户端重拉）。
  // 缺 plugin-commands 件 = commands 区缺席（skills 照常）——客户端按区降级。
  app.get("/api/sessions/:id/commands", async (c) => {
    const id = c.req.param("id");
    // 键解析含子会话（commands.md §4 七次修订 + 同日整体审查补两刀 / interfaces #35）：
    // ?subagent=<runId> = 父 hint（fork 各是各）；顶层在册 → 子会话在订 → 路径找父
    // （已挂载赢/最近装配赢）；全不中 → 直读兜底（存在性闸）。不触发装配（P1-1 不变）
    const subagentHint = c.req.query("subagent");
    const entry = await deps.registry.entryForCommands(id, {
      ...(subagentHint !== undefined && subagentHint !== "" ? { parentHint: subagentHint } : {}),
    });
    if (entry === undefined) {
      // 存在性闸（整体审查 P2-1）：直读兜底只给「真实存在但未装配」的会话（历史 / 已结算
      // 子会话）——未知 id 维持旧契约空表，不得把全局表发给任意 id
      const known = (await deps.registry.ledgerEvents(id)) !== undefined;
      if (!known) return c.json({ commands: [], skills: [] });
      const reader = await standaloneCommandsReader();
      // partial = 直读残表（技能区待装配补齐）——客户端见 partial 不当完整快照缓存
      return c.json({
        commands: reader?.list() ?? [],
        skills: [],
        ...(reader !== undefined ? { partial: true } : {}),
      });
    }
    let commands: CommandInfo[] = [];
    try {
      commands = entry.ctx.get("commands").list();
    } catch {
      // plugin-commands 停用：命令区缺席（skills 区照常——两区独立降级）
    }
    let skills: SkillSummary[] = [];
    try {
      skills = await entry.ctx.get("skills").list();
    } catch {
      // plugin-skills 停用：技能区缺席（对称降级）
    }
    return c.json({ commands, skills });
  });

  // POST 展开（commands.md §4 展开通路——盲审 P1-2）：模板正文不出服务端，浏览器经
  // 此往返；未知命令 / action 命令 → 404（客户端按未命中当消息发）；plugin-commands 缺件 = 404。
  // 键解析同 GET（子会话同链；顶层历史会话亦不再 attach——展开只需用户级表，直读同源）。
  app.post("/api/sessions/:id/commands/expand", async (c) => {
    // 键解析同 GET（commands.md §4 七次修订 / interfaces #35）：子会话 id 可展开——**不走
    // attach**（子 id 误挂顶层是结构性污染）；展开后随即发送，发送侧才付子 harness 重装配成本
    const id = c.req.param("id");
    // 父 hint（commands.md §4 整体审查批）：?subagent=<runId> 捎上父 id——fork 复制同
    // runId 到多父时各是各（服务端验「该父名下确有此子账本」再取父装配）
    const subagentHint = c.req.query("subagent");
    const entry =
      id === undefined
        ? undefined
        : await deps.registry.entryForCommands(id, {
            ...(subagentHint !== undefined && subagentHint !== ""
              ? { parentHint: subagentHint }
              : {}),
          });
    const parsed = z
      .object({ name: z.string().min(1), args: z.string().optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "name required" }, 400);
    if (entry === undefined) {
      // 直读兜底（同 GET）：已结算子会话/未装配历史会话也能展开——用户级表同源；
      // 存在性闸同 GET（未知 id → 404，不得 200 展开）
      const known = (await deps.registry.ledgerEvents(id)) !== undefined;
      if (!known) return c.json({ error: "session not found" }, 404);
      const reader = await standaloneCommandsReader();
      const text = reader?.expand(parsed.data.name, parsed.data.args ?? "");
      if (text === undefined) {
        // 缺件分型（整体审查 P3-2）：reader 缺席（件停用/启动失败）≠ 命令未命中
        return c.json(
          { error: reader === undefined ? "commands unavailable" : "unknown command" },
          404,
        );
      }
      return c.json({ text });
    }
    let service: CommandService;
    try {
      service = entry.ctx.get("commands");
    } catch {
      return c.json({ error: "commands unavailable" }, 404);
    }
    const text = service.expand(parsed.data.name, parsed.data.args ?? "");
    if (text === undefined) return c.json({ error: "unknown command" }, 404);
    return c.json({ text });
  });

  // ── 长时目标 UI 操作（goal 批，interfaces goal 段）：edit / pause / resume / clear——
  // 撤目标是人类意志（clear 无模型工具）；edit 对齐 dsh GoalBar（ui-goal：条内改目标文本，
  // CAS 内部取 current ref）。goal 件缺席（停用 / 子 harness）= 404；GoalError → 409
  async function goalAction(
    c: Context,
    action: "pause" | "resume" | "clear" | "edit",
  ): Promise<Response> {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) {
      return c.json({ error: "session not found", code: "SESSION_NOT_FOUND" }, 404);
    }
    let goal: GoalService;
    try {
      goal = entry.ctx.get("goal");
    } catch {
      return c.json({ error: "goal unavailable", code: "GOAL_UNAVAILABLE" }, 404);
    }
    let patch: { text?: string; maxRounds?: number } | undefined;
    if (action === "edit") {
      // v2.0：text / maxRounds 至少给一个（预算上调入口）；两者都非法/缺席 = 400
      const parsed = z
        .object({
          text: z.string().min(1).optional(),
          maxRounds: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
        })
        .refine((value) => value.text !== undefined || value.maxRounds !== undefined)
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json({ error: "text or maxRounds required", code: "GOAL_INVALID_INPUT" }, 400);
      }
      patch = {
        ...(parsed.data.text !== undefined ? { text: parsed.data.text } : {}),
        ...(parsed.data.maxRounds !== undefined ? { maxRounds: parsed.data.maxRounds } : {}),
      };
    }
    const current = goal.get();
    if (current === undefined) {
      // M-9 损坏态：get() 与无目标同为 undefined，用 broken() 区分；损坏态 clear = 清除并重建
      const broken = goal.broken();
      if (action === "clear" && broken !== null) {
        try {
          await goal.reset("user");
          return c.json({ ok: true });
        } catch (err) {
          if (err instanceof GoalError) return c.json({ error: err.message, code: err.code }, 409);
          throw err;
        }
      }
      return c.json({ error: "no current goal", code: "GOAL_NOT_FOUND" }, 409);
    }
    try {
      const ref = { goalId: current.goalId, revision: current.revision };
      if (action === "pause") await goal.pause(ref, "user");
      else if (action === "resume") await goal.resume(ref, "user");
      else if (action === "edit") await goal.edit(ref, patch ?? {}, "user");
      else await goal.clear(ref, "user");
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof GoalError) return c.json({ error: err.message, code: err.code }, 409);
      throw err;
    }
  }
  app.post("/api/sessions/:id/goal/pause", (c) => goalAction(c, "pause"));
  app.post("/api/sessions/:id/goal/resume", (c) => goalAction(c, "resume"));
  app.post("/api/sessions/:id/goal/clear", (c) => goalAction(c, "clear"));
  app.post("/api/sessions/:id/goal/edit", (c) => goalAction(c, "edit"));

  // ── 附件三端点（D-108 / attachment.md §1.1：goal 端点桥同款——机制全在 plugin-attachments
  // 服务件，此处只做 HTTP 形状）。附件件缺席（停用 / 子 harness）= 404；
  // AttachmentError 输入类 → 400、已发送 → 409（发送后归消息永不删，attachment.md §1.4）

  /** GET content 的 Content-Type 表（缩略图 / 预览桥消费的常见格式；缺省 octet-stream） */
  const ATTACHMENT_CONTENT_MIME_BY_EXT: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    txt: "text/plain",
    md: "text/markdown",
    json: "application/json",
    pdf: "application/pdf",
  };

  /** 草稿上传（multipart）：file 模式 = 单个 file part（名任意，文件名取 Content-Disposition
   *  filename）；folder 模式 = folder 字段（文件夹名）+ 每个 file part 的 part name =
   *  文件夹内相对路径——浏览器 webkitdirectory 的 webkitRelativePath 在 multipart 序列化中
   *  不保留，part name 是唯一可带相对路径的载体。响应 = admit 产物（引用形状，客户端
   *  存着等发送时回传） */
  app.post("/api/sessions/:id/attachments", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) {
      return c.json({ error: "session not found", code: "SESSION_NOT_FOUND" }, 404);
    }
    let attachments: AttachmentService;
    try {
      attachments = entry.ctx.get("attachments");
    } catch {
      return c.json({ error: "attachments unavailable", code: "ATTACHMENTS_UNAVAILABLE" }, 404);
    }
    let body: Record<string, string | File | (string | File)[]>;
    try {
      // all: true——同键多 part 保留成数组（缺省语义是后写覆盖：数据在 parse 内部就丢了，
      // 审查批实锚）；file 模式同键多 part 由此在下方 fail-loud 400
      body = await c.req.parseBody({ all: true });
    } catch {
      return c.json({ error: "multipart body required", code: "ATTACHMENT_INVALID_INPUT" }, 400);
    }
    const folderName =
      typeof body.folder === "string" && body.folder.length > 0 ? body.folder : undefined;
    const files: { name: string; mime?: string; data: Uint8Array }[] = [];
    for (const [key, value] of Object.entries(body)) {
      if (key === "folder") continue;
      // 同键多 part = 数组（Hono parseBody 语义）——逐候选展开（审查批修正：原 find 只取
      // 第一个，多 part 静默塌缩；file 模式下由此触发下方 fail-loud 400）
      const candidates = Array.isArray(value) ? value : [value];
      for (const candidate of candidates) {
        if (!(candidate instanceof File)) continue;
        files.push({
          name: folderName !== undefined ? key : candidate.name,
          mime: candidate.type !== "" ? candidate.type : undefined,
          data: new Uint8Array(await candidate.arrayBuffer()),
        });
      }
    }
    if (files.length === 0) {
      return c.json({ error: "file part required", code: "ATTACHMENT_INVALID_INPUT" }, 400);
    }
    // file 模式只收一个 file part——多 part 静默丢弃是数据丢失（fail-loud，审查批实锚）
    if (folderName === undefined && files.length > 1) {
      return c.json(
        { error: "file mode accepts a single file part", code: "ATTACHMENT_INVALID_INPUT" },
        400,
      );
    }
    try {
      const admitted: AdmittedAttachment = await attachments.admit(
        folderName !== undefined
          ? {
              kind: "folder",
              name: folderName,
              entries: files.map((f) => ({ relPath: f.name, mime: f.mime, data: f.data })),
            }
          : {
              kind: "file",
              name: files[0].name,
              mime: files[0].mime,
              data: files[0].data,
            },
      );
      return c.json(admitted);
    } catch (err) {
      if (err instanceof AttachmentError) {
        return c.json({ error: err.message, code: err.code }, 400);
      }
      throw err;
    }
  });

  // 草稿删除（删除对称，attachment.md §1.4）：已发送归消息 → 409 永不删
  app.delete("/api/sessions/:id/attachments/:attachmentId", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) {
      return c.json({ error: "session not found", code: "SESSION_NOT_FOUND" }, 404);
    }
    let attachments: AttachmentService;
    try {
      attachments = entry.ctx.get("attachments");
    } catch {
      return c.json({ error: "attachments unavailable", code: "ATTACHMENTS_UNAVAILABLE" }, 404);
    }
    try {
      await attachments.discard(c.req.param("attachmentId"));
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof AttachmentError) {
        const status = err.code === "ATTACHMENT_SENT" ? 409 : 400;
        return c.json({ error: err.message, code: err.code }, status);
      }
      throw err;
    }
  });

  /** 内容取回（缩略图 / 预览 tab 用，attachment.md §1.5）：file 单元 → 原字节按扩展名给
   *  Content-Type；folder 单元无单一内容 → 400。读盘经服务 resolve（`attachments/`
   *  唯一写者纪律的读侧同源） */
  app.get("/api/sessions/:id/attachments/:attachmentId/content", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) {
      return c.json({ error: "session not found", code: "SESSION_NOT_FOUND" }, 404);
    }
    let attachments: AttachmentService;
    try {
      attachments = entry.ctx.get("attachments");
    } catch {
      return c.json({ error: "attachments unavailable", code: "ATTACHMENTS_UNAVAILABLE" }, 404);
    }
    const resolved = await attachments.resolve(c.req.param("attachmentId"));
    if (resolved === undefined) {
      return c.json({ error: "attachment not found", code: "ATTACHMENT_MISSING" }, 404);
    }
    if (resolved.kind === "folder") {
      return c.json(
        { error: "folder attachment has no single content", code: "ATTACHMENT_IS_FOLDER" },
        400,
      );
    }
    const data = await fs.readFile(resolved.absolutePath);
    const ext = resolved.name.includes(".")
      ? (resolved.name.split(".").pop() ?? "").toLowerCase()
      : "";
    const mime = ATTACHMENT_CONTENT_MIME_BY_EXT[ext] ?? "application/octet-stream";
    return c.body(new Uint8Array(data), 200, { "content-type": mime });
  });

  // 轮尾分叉（E4；session.md §6）：按 seq 前缀复制出新会话并装配入册，返回子会话 id；
  // atSeq 缺省 = 复制到最新；越界切点 400（ForkCutOutOfRangeError）
  app.post("/api/sessions/:id/fork", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const parsed = z
      .object({ atSeq: z.number().int().min(0).optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "atSeq invalid" }, 400);
    try {
      const childId = await deps.registry.fork(entry.id, parsed.data.atSeq);
      return childId === undefined
        ? c.json({ error: "session not found" }, 404)
        : c.json({ ok: true, id: childId });
    } catch (err) {
      if (err instanceof Error && err.name === "ForkCutOutOfRangeError") {
        return c.json({ error: "fork cut out of range" }, 400);
      }
      // 裸 500 空体无从排查（createSession 同款先例）：形状化 + 服务端留痕
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[server] fork session ${entry.id} failed: ${message}`);
      return c.json({ error: message }, 500);
    }
  });

  // ── 子代理（M5 批 1，subagent.md §13.3）：列表 / 子会话快照 / 行翻页 / 停止 ──
  // （messages 续聊端点随批 2 send_message 一并落）。子会话 id = UUID（runId）。
  const SUBAGENT_RUN_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

  const subagentsOf = async (c: Context): Promise<SubagentService | undefined> => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return undefined;
    try {
      return entry.ctx.get("subagents");
    } catch {
      return undefined; // 子代理件停用 / 自定义清单未列
    }
  };

  app.get("/api/sessions/:id/subagents", async (c) => {
    const subagents = await subagentsOf(c);
    if (subagents === undefined) return c.json({ error: "subagents unavailable" }, 404);
    const capacity = subagents.capacity();
    return c.json({
      running: capacity.running + capacity.queued,
      limit: capacity.limit,
      queued: capacity.queued,
      queueLimit: capacity.queueLimit,
      usage: subagents.familyUsage(),
      agents: subagents.list(),
    });
  });

  app.get("/api/sessions/:id/subagents/:runId/snapshot", async (c) => {
    const runId = c.req.param("runId");
    if (!SUBAGENT_RUN_ID_RE.test(runId)) return c.json({ error: "invalid runId" }, 400);
    const child = deps.registry.childEntry(runId);
    if (child !== undefined) return c.json(deps.registry.snapshotOf(child, SNAPSHOT_TAIL_ROWS));
    const parent = c.req.param("id");
    const events = await deps.registry.childLedgerEvents(parent, runId);
    if (events === undefined) return c.json({ error: "subagent not found" }, 404);
    const projection = rebuildProjection(events);
    projection.finalizeHangingCompactions();
    const snap = projection.snapshot(runId, deps.fanout.currentSeq(runId), {
      tailRows: SNAPSHOT_TAIL_ROWS,
    });
    // 余量恢复（compaction.md §4.11 / interfaces #35）：与顶层快照路（/snapshot 账本兜底分支）
    // 同款并入 diskContext——已结算子会话的余量圆环此前判空缺席（活体实锚：子 bar 无圆环）
    const context = await diskContext(events);
    const state: SessionUiState = {
      ...snap.state,
      ...(context !== undefined ? { context } : {}),
    };
    return c.json({ ...snap, state });
  });

  app.get("/api/sessions/:id/subagents/:runId/rows", async (c) => {
    const runId = c.req.param("runId");
    if (!SUBAGENT_RUN_ID_RE.test(runId)) return c.json({ error: "invalid runId" }, 400);
    const beforeRaw = c.req.query("before");
    const before = beforeRaw === undefined || beforeRaw === "" ? undefined : Number(beforeRaw);
    if (before !== undefined && (!Number.isFinite(before) || before < 0)) {
      return c.json({ error: "before must be a non-negative number" }, 400);
    }
    const limitRaw = c.req.query("limit");
    const limitParsed = limitRaw === undefined ? SNAPSHOT_TAIL_ROWS : Number(limitRaw);
    const limit = Math.min(
      Math.max(Number.isFinite(limitParsed) ? Math.floor(limitParsed) : SNAPSHOT_TAIL_ROWS, 1),
      ROWS_PAGE_MAX,
    );
    const child = deps.registry.childEntry(runId);
    if (child !== undefined) {
      return c.json(sliceRowsPage(child.projection.rows, before, limit));
    }
    const events = await deps.registry.childLedgerEvents(c.req.param("id"), runId);
    if (events === undefined) return c.json({ error: "subagent not found" }, 404);
    return c.json(sliceRowsPage(rebuildProjection(events).rows, before, limit));
  });

  app.post("/api/sessions/:id/subagents/:runId/interrupt", async (c) => {
    const runId = c.req.param("runId");
    if (!SUBAGENT_RUN_ID_RE.test(runId)) return c.json({ error: "invalid runId" }, 400);
    const subagents = await subagentsOf(c);
    if (subagents === undefined) return c.json({ error: "subagents unavailable" }, 404);
    // 按 runId 直达名册条目（2026-12-03 二修：停止的钥匙 = 孩子 id，四家同形）；
    // 旧服务件缺方法 = 回落「查名册按名字停」的老路
    if (subagents.interruptByRunId !== undefined) {
      const ok = await subagents.interruptByRunId(runId, "user");
      if (!ok) return c.json({ error: "subagent not found" }, 404);
      return c.json({ ok });
    }
    const info = subagents.list().find((agent) => agent.childSessionId === runId);
    if (info === undefined) return c.json({ error: "subagent not found" }, 404);
    const ok = await subagents.interrupt(info.name, "user");
    return c.json({ ok });
  });

  // 续聊（批 2，subagent.md §13.3）：运行中 = 插话；已结算 = 从子账本恢复开新一轮。
  // 槽满 / 工种消失等失败 → 409（客户端可重试或改用 subagent 工具路径）
  app.post("/api/sessions/:id/subagents/:runId/messages", async (c) => {
    const runId = c.req.param("runId");
    if (!SUBAGENT_RUN_ID_RE.test(runId)) return c.json({ error: "invalid runId" }, 400);
    const subagents = await subagentsOf(c);
    if (subagents === undefined) return c.json({ error: "subagents unavailable" }, 404);
    // runId 直查名字（2026-12-05 审查 ⑨）：不吃 list() 的 200 条保险闸——超闸会话照常可续。
    // 旧服务件缺方法 = 回落「查名册按名字」老路（照 interrupt 路的兼容形）
    const name =
      subagents.resolveByRunId?.(runId) ??
      subagents.list().find((agent) => agent.childSessionId === runId)?.name;
    if (name === undefined) return c.json({ error: "subagent not found" }, 404);
    const parsed = z
      .object({ text: z.string().trim().min(1), modelText: z.string().trim().min(1).optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "text required" }, 400);
    try {
      const result = await subagents.message(name, parsed.data.text, {
        ...(parsed.data.modelText !== undefined ? { modelText: parsed.data.modelText } : {}),
      });
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  // 续聊 chrome 批（2026-12-16，§3 条 9 / subagent.md 子会话视图节）：会话级改选三件——
  // 模型+思考 / 权限模式 / 手动压缩。改选写子目录 meta（下一 activation 生效，运行中不打断）；
  // 压缩打子 harness 自带的 compaction 件（子会话是同一条共享装配——余量/压缩与主会话同机制）。

  /** runId → 服务件名字（与 messages 路同一把钥匙） */
  const subagentNameOf = async (c: Context, runId: string): Promise<string | undefined> => {
    const subagents = await subagentsOf(c);
    if (subagents === undefined) return undefined;
    return (
      subagents.resolveByRunId?.(runId) ??
      subagents.list().find((agent) => agent.childSessionId === runId)?.name
    );
  };

  app.post("/api/sessions/:id/subagents/:runId/model", async (c) => {
    const runId = c.req.param("runId");
    const subagents = await subagentsOf(c);
    if (subagents === undefined) return c.json({ error: "subagents unavailable" }, 404);
    const name = await subagentNameOf(c, runId);
    if (name === undefined) return c.json({ error: "subagent not found" }, 404);
    if (subagents.selectModel === undefined) return c.json({ error: "unsupported" }, 404);
    const parsed = z
      .object({
        modelId: z.string().trim().min(1),
        reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "modelId required" }, 400);
    try {
      await subagents.selectModel(name, parsed.data.modelId, parsed.data.reasoningEffort);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  app.post("/api/sessions/:id/subagents/:runId/permission", async (c) => {
    const runId = c.req.param("runId");
    const subagents = await subagentsOf(c);
    if (subagents === undefined) return c.json({ error: "subagents unavailable" }, 404);
    const name = await subagentNameOf(c, runId);
    if (name === undefined) return c.json({ error: "subagent not found" }, 404);
    if (subagents.selectPermission === undefined) return c.json({ error: "unsupported" }, 404);
    const parsed = z
      .object({ permissionMode: z.enum(["ask", "full"]) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "permissionMode required" }, 400);
    try {
      await subagents.selectPermission(name, parsed.data.permissionMode);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });

  // 手动压缩子会话上下文：子会话不是独立挂载条目（活态源 = 注册表 childEntry）——
  // 直接取子 harness 的 compaction 件，四态响应与主会话同形
  app.post("/api/sessions/:id/subagents/:runId/compact", async (c) => {
    const runId = c.req.param("runId");
    if (!SUBAGENT_RUN_ID_RE.test(runId)) return c.json({ error: "invalid runId" }, 400);
    const child = deps.registry.childEntry(runId);
    if (child === undefined) return c.json({ error: "subagent session not mounted" }, 404);
    const parsed = z
      .object({ instructions: z.string().optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "invalid body" }, 400);
    let service: CompactionService;
    try {
      service = child.ctx.get("compaction");
    } catch {
      return c.json({ error: "compaction unavailable" }, 404);
    }
    const response = await service.request(
      parsed.data.instructions !== undefined
        ? { instructions: parsed.data.instructions }
        : undefined,
    );
    return c.json(response);
  });

  // useResource 数据泵单跳（plugins.md §4 / D-064）：所有权闸（地址 pluginId 必须 = 调用方
  // 插件且该插件声明了此 server，越权 403）在 registry——30s 超时与 200 × 1024 字符截断同层
  app.post("/api/sessions/:id/resource", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const parsed = z
      .object({ pluginId: z.string().min(1), address: z.string().min(1) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "pluginId and address required" }, 400);
    const result = await deps.registry.callResource(
      entry.id,
      parsed.data.pluginId,
      parsed.data.address,
    );
    return c.json(result.body, result.status as 200);
  });

  // ── 审批收答（settle 幂等先答者赢；行投影由账本驱动。scope:'session'/'project' = 允许范围，
  // E6/R198：decided{scope,rule} 落账 → 同命令后续调用免 ask；D-087：rejected 可带 feedback，
  // 随工具结果回给模型——tools-approval §3.1/§3.3）──
  app.post("/api/sessions/:id/approvals/:requestId", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const parsed = z
      .object({
        decision: z.enum(DECISIONS),
        scope: z.enum(["session", "project"]).optional(),
        feedback: z
          .string()
          .refine(fitsApprovalFeedback, {
            message: `feedback must be at most ${APPROVAL_FEEDBACK_MAX} characters`,
          })
          .optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        {
          error: `decision must be one of ${DECISIONS.join("/")}; feedback at most ${APPROVAL_FEEDBACK_MAX} characters`,
        },
        400,
      );
    }
    if (parsed.data.decision !== "rejected" && parsed.data.feedback !== undefined) {
      return c.json({ error: "feedback is only allowed with rejected" }, 400);
    }
    if (entry.interaction === undefined) {
      return c.json({ error: "session has no interaction surface" }, 404);
    }
    const requestId = c.req.param("requestId");
    const applied = entry.interaction.settle(requestId, {
      kind: "approval",
      requestId,
      decision: parsed.data.decision,
      ...(parsed.data.scope !== undefined ? { scope: parsed.data.scope } : {}),
      ...(parsed.data.feedback !== undefined ? { feedback: parsed.data.feedback } : {}),
    });
    if (!applied && entry.interaction.knows?.(requestId) !== true) {
      // 从不存在（服务重启收口/重启前死亡）：404 让前端判别「当已解决」，
      // 不假成功——假成功会让幽灵卡永远留在界面上（R175 重启收口）
      return c.json({ error: "approval not found" }, 404);
    }
    return c.json({ applied });
  });

  // ── 权限规则视图（R198）：会话级 = 账本折叠，项目/全局 = 配置文件——权限菜单撤销入口的
  // 数据源（无独立可变状态，P1 对偶）。键解析含子会话（2026-12-16 拍板「读子自己的账本」）：
  // 顶层 get/attach 照旧；runId → childEntry 在订子会话（允许区/撤销落子账本——delegation
  // 种子 + 子会话自己的 decided）；未挂载已结算子会话缺席（审批视图要装配态，404 由客户端
  // 允许区优雅降级）──
  app.get("/api/sessions/:id/permissions", async (c) => {
    const entry =
      deps.registry.get(c.req.param("id")) ??
      deps.registry.childEntry(c.req.param("id")) ??
      (await requireEntry(c, deps));
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const allowance = sessionAllowance(entry.ctx.get("session").events());
    const config = entry.ctx.get("config");
    const snapshot: PermissionSnapshot = {
      session: { rules: allowance.rules, tools: [...allowance.tools] },
      project: [...(await config.projectPermissionRules())],
      global: [...(await config.permissionRules())],
    };
    return c.json(snapshot);
  });

  // ── 撤销本会话允许（R198/R199）：撤销是设置动作不是审批记录——可发生在回合之外（store 闸豁免）。
  // body 缺省/{} = 清空；{tool} = 该工具（含其命令规则）；{rule} = 精确一条；二者互斥。──
  app.post("/api/sessions/:id/permissions/session/revoke", async (c) => {
    // 键解析同 GET（子会话拍板「读子自己的账本」）：撤销落子账本
    const entry =
      deps.registry.get(c.req.param("id")) ??
      deps.registry.childEntry(c.req.param("id")) ??
      (await requireEntry(c, deps));
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const text = await c.req.text().catch(() => "");
    let body: unknown = {};
    if (text.trim() !== "") {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        return c.json({ error: "invalid JSON body" }, 400);
      }
    }
    const parsed = z
      .object({
        tool: z.string().min(1).optional(),
        rule: sessionRevokeRuleSchema.optional(),
      })
      .safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid revoke body (tool or rule)" }, 400);
    if (parsed.data.tool !== undefined && parsed.data.rule !== undefined) {
      return c.json({ error: "tool and rule are mutually exclusive" }, 400);
    }
    const data: { scope: "session"; tool?: string; rule?: PermissionRule } = { scope: "session" };
    if (parsed.data.tool !== undefined) data.tool = parsed.data.tool;
    if (parsed.data.rule !== undefined) data.rule = parsed.data.rule;
    await entry.ctx.get("session").append({ type: "approval/revoked", data });
    return c.json({ ok: true });
  });

  // ── 持久规则管理（R199）：项目清单/详情/删除 + 全局规则/删除。项目身份只认
  //    projects.json 的 id；规则文件读写住 config-loader（坏文件 409，绝不覆盖）──
  app.get("/api/permissions/projects", async (c) => {
    return c.json(await listPermissionProjects(deps, c.req.query("sessionId") || undefined));
  });

  app.get("/api/permissions/projects/:id", async (c) => {
    const view = await projectPermissionView(deps, c.req.param("id"));
    if (view === undefined) return c.json({ error: "project not found" }, 404);
    return c.json(view);
  });

  app.post("/api/permissions/projects/:id/remove", async (c) => {
    const parsed = z
      .object({ rule: permissionRuleSchema })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "rule is required" }, 400);
    try {
      const result = await removeProjectPermissionRule(deps, c.req.param("id"), parsed.data.rule);
      if (result === undefined) return c.json({ error: "project not found" }, 404);
      return c.json({ ok: true, removed: result.removed });
    } catch (err) {
      const mapped = corruptRulesResponse(c, err);
      if (mapped !== undefined) return mapped;
      throw err;
    }
  });

  app.get("/api/permissions/global", async (c) => {
    return c.json(await globalPermissionView(deps));
  });

  app.post("/api/permissions/global/remove", async (c) => {
    const parsed = z
      .object({ rule: permissionRuleSchema })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "rule is required" }, 400);
    try {
      const result = await removeGlobalPermissionRule(deps, parsed.data.rule);
      return c.json({ ok: true, removed: result.removed });
    } catch (err) {
      const mapped = corruptRulesResponse(c, err);
      if (mapped !== undefined) return mapped;
      throw err;
    }
  });

  // ── 提问收答（R184；与审批同款幂等先答者赢语义）。body = {answers:[{id,selected[],custom?}]}
  // 或 {cancelled:true}——取消给工具 Error 结果、回合继续（dsh ASK_CANCELLED 行为层）──
  app.post("/api/sessions/:id/questions/:requestId", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const answerSchema = z.object({
      id: z.string().min(1),
      selected: z.array(z.string()),
      custom: z.string().optional(),
    });
    const parsed = z
      .union([
        z.object({ answers: z.array(answerSchema).min(1).max(4) }),
        z.object({ cancelled: z.literal(true) }),
      ])
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "body must be {answers:[...]} or {cancelled:true}" }, 400);
    }
    if (
      "answers" in parsed.data &&
      parsed.data.answers.some(
        (a) => a.custom !== undefined && [...a.custom].length > QUESTION_CUSTOM_MAX,
      )
    ) {
      return c.json(
        { error: `custom answer too long (max ${QUESTION_CUSTOM_MAX} characters)` },
        400,
      );
    }
    const requestId = c.req.param("requestId");
    const answer =
      "cancelled" in parsed.data
        ? ({ kind: "question", requestId, cancelled: true } as const)
        : ({ kind: "question", requestId, answers: parsed.data.answers } as const);
    if (entry.interaction === undefined) {
      return c.json({ error: "session has no interaction surface" }, 404);
    }
    const applied = entry.interaction.settle(requestId, answer);
    if (!applied && entry.interaction.knows?.(requestId) !== true) {
      // 从不存在（重启收口/已失效）：404 让前端判别「当已解决」，不假成功（R175 同款）
      return c.json({ error: "question not found" }, 404);
    }
    return c.json({ applied });
  });

  // ── 会话工作区文件（UI 门面 listDir；只限会话工作区，隐藏项不返）──
  app.get("/api/sessions/:id/files", async (c) => {
    const entry = await requireEntry(c, deps);
    if (entry === undefined) return c.json({ error: "session not found" }, 404);
    const relative = c.req.query("path") ?? "";
    const root = path.resolve(entry.cwd);
    const target = path.resolve(root, relative);
    if (!isWithin(root, target)) {
      return c.json({ error: "path escapes session workspace" }, 400); // 路径围栏
    }
    let dirents: import("node:fs").Dirent[];
    try {
      dirents = await fs.readdir(target, { withFileTypes: true });
    } catch {
      return c.json({ error: "not readable" }, 400);
    }
    const entries = [];
    for (const dirent of dirents) {
      if (dirent.name.startsWith(".")) continue; // 隐藏项不返
      const stat = await fs.stat(path.join(target, dirent.name)).catch(() => undefined);
      entries.push({
        name: dirent.name,
        kind: dirent.isDirectory() ? ("dir" as const) : ("file" as const),
        size: dirent.isFile() ? stat?.size : undefined,
        mtime: stat?.mtimeMs,
      });
    }
    return c.json(entries);
  });

  // ── 工作区文件读取（R190 预览缝：读取权威 = 会话 + 路径，不锚定工具行）──
  // 围栏语义同 /files：相对路径按会话 cwd 解析、绝对路径必须在 cwd 内；
  // realpath 复核防符号链接逃逸。文本 utf8（超上限截断），二进制 base64（超上限拒绝）。
  app.get("/api/sessions/:id/file", async (c) => {
    const id = c.req.param("id");
    const cwd = await deps.registry.sessionCwd(id);
    if (cwd === undefined) return c.json({ error: "session not found" }, 404);
    const requested = c.req.query("path");
    if (requested === undefined || requested.trim() === "") {
      return c.json({ error: "path is required" }, 400);
    }
    const root = path.resolve(cwd);
    const target = path.resolve(root, requested);
    if (!isWithin(root, target)) {
      return c.json({ error: "path escapes session workspace" }, 400);
    }
    let stat: import("node:fs").Stats;
    try {
      stat = await fs.stat(target);
    } catch {
      return c.json({ error: "file not found" }, 404);
    }
    if (!stat.isFile()) return c.json({ error: "not a file" }, 400);
    // 符号链接逃逸：词法围栏后再按真实路径复核（root 与 target 都取 canonical）
    const realRoot = await fs.realpath(root).catch(() => root);
    const realTarget = await fs.realpath(target).catch(() => undefined);
    if (realTarget === undefined) return c.json({ error: "file not found" }, 404);
    if (!isWithin(realRoot, realTarget)) {
      return c.json({ error: "path escapes session workspace" }, 400);
    }
    // 读取上限只管输出、不管读入（R191 自审）：超限文件只读前缀——先 8KB 嗅探，
    // 二进制残缺不可用直接拒绝（不把大文件整块拉进内存），文本只读 1 MiB 并标截断。
    let bytes: Buffer | undefined;
    try {
      if (stat.size > WORKSPACE_FILE_MAX_BYTES) {
        const head = await readHead(realTarget, 8000);
        if (looksBinary(head)) {
          return c.json({ error: "file too large to preview" }, 400);
        }
        const prefix = await readHead(realTarget, WORKSPACE_FILE_MAX_BYTES);
        const body: WorkspaceFileContent = {
          path: realTarget,
          encoding: "utf8",
          content: decodeUtf8Prefix(prefix, WORKSPACE_FILE_MAX_BYTES),
          size: stat.size,
          truncated: true,
        };
        return c.json(body);
      }
      bytes = await fs.readFile(realTarget);
    } catch {
      return c.json({ error: "not readable" }, 400);
    }
    if (bytes === undefined) return c.json({ error: "not readable" }, 400);
    const binary = looksBinary(bytes);
    // 二进制只给完整字节（残缺 PDF/图片不可用）；文本按上限截断
    if (binary && bytes.byteLength > WORKSPACE_FILE_MAX_BYTES) {
      return c.json({ error: "file too large to preview" }, 400);
    }
    const body: WorkspaceFileContent = binary
      ? {
          path: realTarget,
          encoding: "base64",
          content: bytes.toString("base64"),
          size: bytes.byteLength,
        }
      : {
          path: realTarget,
          encoding: "utf8",
          content: decodeUtf8Prefix(bytes, WORKSPACE_FILE_MAX_BYTES),
          size: bytes.byteLength,
          ...(bytes.byteLength > WORKSPACE_FILE_MAX_BYTES ? { truncated: true } : {}),
        };
    return c.json(body);
  });

  // ── 删会话（data-directory §7：删账本目录整棵；busy 拒绝——先中断再删）──
  app.delete("/api/sessions/:id", async (c) => {
    const id = c.req.param("id");
    const entry = deps.registry.get(id);
    if (entry?.projection.state.busy === true) {
      return c.json(
        { code: "session_busy", message: "session is busy; abort it before deletion" },
        409,
      );
    }
    let deleted: boolean;
    try {
      deleted = await deps.registry.deleteSession(id);
    } catch (err) {
      // 同删目录：失败必须有形状（Windows EBUSY/EPERM 偶发——detail 进 UI 与 serve 终端）
      console.error(`[server] DELETE /api/sessions/${id} failed`, err);
      return c.json(
        { error: "delete failed", detail: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
    if (!deleted) return c.json({ error: "session not found" }, 404);
    return c.json({ ok: true });
  });

  // ── 登记工作目录（data-directory §4 projects.json；D-060）──
  app.get("/api/dirs", async (c) => {
    return c.json(await deps.dirs.list());
  });

  app.post("/api/dirs", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { cwd?: string };
    if (typeof body.cwd !== "string" || body.cwd.trim() === "") {
      return c.json({ error: "cwd is required" }, 400);
    }
    if (!isAbsoluteCwd(body.cwd)) return c.json({ error: "cwd must be an absolute path" }, 400);
    const resolved = path.resolve(body.cwd);
    const stat = await fs.stat(resolved).catch(() => undefined);
    if (stat === undefined)
      return c.json({ error: "path does not exist or is not accessible" }, 400);
    if (!stat.isDirectory()) return c.json({ error: "path exists but is not a directory" }, 400);
    const dir = await deps.dirs.upsert(resolved);
    deps.fanout.sessionsChanged(); // 目录列表事实变（R176）
    return c.json({ ok: true, dir });
  });

  // busy 拒绝走 200 + {ok:false, blocked}（批操作语义，与删会话 409 双轨）
  app.delete("/api/dirs/:id", async (c) => {
    const id = c.req.param("id");
    const dir = await deps.dirs.get(id);
    if (dir === undefined) return c.json({ ok: true }); // 未知 id 幂等
    const blocked = [...deps.registry.sessions()]
      .filter((e) => sameCwd(e.cwd, dir.cwd) && e.projection.state.busy)
      .map((e) => e.id);
    if (blocked.length > 0) return c.json({ ok: false, blocked });
    // key 只从登记条目取（registry 侧形态闸兜底）——账本树+检查点树+登记条目三处同删（§7）
    try {
      await deps.registry.removeProject(dir.key);
      await deps.dirs.remove(id);
    } catch (err) {
      // 删除失败必须有形状（Windows EBUSY/EPERM 偶发——裸 500 无从排查；detail 进 UI 与 serve 终端）
      console.error(`[server] DELETE /api/dirs/${id} failed`, err);
      return c.json(
        { error: "delete failed", detail: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
    deps.fanout.sessionsChanged(); // 目录与辖下会话列表事实变（R176）
    return c.json({ ok: true });
  });

  // ── 全局目录浏览（新增目录弹窗数据源；共享实现住 plugin-session browseDirectories，
  //      回环+token 中间件之上，D-060 信任边界 ADR）──
  app.get("/api/dirs/browse", async (c) => {
    try {
      return c.json(await browseDirectories(c.req.query("path")));
    } catch {
      return c.json({ error: "directory does not exist or is not accessible" }, 404);
    }
  });

  // ── 设置页（data-directory §2.3：程序写 settings.json；凭据只写不读 D-030）──
  app.get("/api/settings", async (c) => {
    return c.json((await readSettings(deps.globalDir)) ?? { version: 1 as const });
  });

  app.put("/api/settings", async (c) => {
    const parsed = z
      .object({
        model: z.string().min(1).optional(),
        // 新会话默认权限模式（D-080：会话内可单独切换并随会话记忆）
        permissionMode: z.enum(PERMISSION_MODES).optional(),
        ui: z
          .object({
            theme: z.string().optional(),
            locale: z.string().optional(),
            preview: z
              .object({
                file: z.enum(["panel", "modal"]).optional(),
                image: z.enum(["panel", "modal"]).optional(),
              })
              .optional(),
          })
          .optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid settings patch" }, 400);
    return c.json(await writeSettings(deps.globalDir, parsed.data));
  });

  // ── 会话绑定界面状态（D-063：全局 state/ui.json + 每会话 <sessionDir>/ui-state.json；
  //    状态不进事件账本（P9-1 同 queue 先例）；服务端只验证不解释——整份收发 + 64KB 上限，
  //    形状归 web 宿主；删会话随整树走）──
  app.get("/api/ui-state", async (c) => {
    return c.json(await readGlobalUiState(deps.dataDir));
  });

  app.put("/api/ui-state", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { lastSessionId?: unknown } | null;
    if (
      body === null ||
      typeof body !== "object" ||
      !("lastSessionId" in body) ||
      !(typeof body.lastSessionId === "string" || body.lastSessionId === null)
    ) {
      return c.json({ error: "invalid ui state" }, 400);
    }
    await writeGlobalUiState(deps.dataDir, { lastSessionId: body.lastSessionId });
    return c.json({ ok: true });
  });

  app.get("/api/sessions/:id/ui-state", async (c) => {
    const dir = await deps.registry.resolveSessionDir(c.req.param("id"));
    if (dir === undefined) return c.json({ error: "session not found" }, 404);
    return c.json(await readSessionUiState(dir));
  });

  app.put("/api/sessions/:id/ui-state", async (c) => {
    const dir = await deps.registry.resolveSessionDir(c.req.param("id"));
    if (dir === undefined) return c.json({ error: "session not found" }, 404);
    const body: unknown = await c.req.json().catch(() => null);
    const check = validateSessionUiState(body);
    if (!check.ok) return c.json({ error: check.reason }, 400);
    await writeSessionUiState(dir, body as SessionUiState);
    return c.json({ ok: true });
  });

  // ── 模型管理面（选择器清单 / 管理分组 / 厂商选择页共用一套数据层）──
  // 数据源 = credentials.json 厂商 id ∪ models.json 目录条目；快照厂商模型表来自
  // config-loader 字典（快照 + 缓存 + 在线刷新），自定义厂商 = models.json 显式 models 清单。
  let dictionaryReady: Promise<ModelDictionary> | undefined;
  const getDictionary = (): Promise<ModelDictionary> => {
    dictionaryReady ??= (async () => {
      const dict = deps.dictionary ?? new Dictionary(deps.globalDir, fetch);
      await dict.loadCache();
      return dict;
    })();
    return dictionaryReady;
  };

  /** 磁盘快照的余量恢复（compaction.md §4.11）：模型取账本最近一条 request/header，
   *  窗口取字典（models.json override 走不到——挂载后 loop 会按 config 重算覆盖）。
   *  无请求头（从未请求过）或无锚点时返回 undefined——快照不带 context，余量入口不显示 */
  async function diskContext(events: SessionEvent[]): Promise<ContextReading | undefined> {
    let modelId: string | undefined;
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index];
      if (event?.type !== "request/header") continue;
      const value = (event.data as { model?: unknown }).model;
      if (typeof value === "string" && value !== "") {
        modelId = value;
        break;
      }
    }
    if (modelId === undefined) return undefined;
    const slash = modelId.indexOf("/");
    if (slash <= 0) return undefined;
    const capabilities = (await getDictionary()).lookup(
      modelId.slice(0, slash),
      modelId.slice(slash + 1),
    );
    const measured = restoreContextReading({
      events,
      surface: deriveSurface(events),
      model: modelId,
      modelConfig: {
        ...(capabilities.contextWindow !== undefined
          ? { contextWindow: capabilities.contextWindow }
          : {}),
        ...(capabilities.maxOutputTokens !== undefined
          ? { maxOutputTokens: capabilities.maxOutputTokens }
          : {}),
      },
    });
    return measured;
  }

  /** 厂商全集（凭据在册 ∪ models.json 在册）+ 两表原文——连接态与管理分组共用 */
  const providerUnion = async (): Promise<{
    credIds: string[];
    ids: string[];
    modelsFile: ModelsFile;
  }> => {
    const [credIds, modelsFile] = await Promise.all([
      listCredentialProviders(deps.globalDir),
      readModelsFile(deps.globalDir),
    ]);
    return {
      credIds,
      ids: [...new Set([...credIds, ...Object.keys(modelsFile.providers ?? {})])],
      modelsFile,
    };
  };

  /** 单厂商模型条目（含开关态）：快照全表 ∪ 显式 models，hidden = 关 */
  const modelEntries = (
    id: string,
    modelsFile: ModelsFile,
  ): Array<{
    id: string;
    name?: string;
    contextWindow?: number;
    vision?: boolean;
    reasoning?: boolean;
    reasoningOptions?: ReasoningOption[];
    enabled: boolean;
  }> => {
    const override = modelsFile.providers?.[id];
    const dict = SNAPSHOT[id];
    const explicit = Object.keys(override?.models ?? {});
    const all =
      dict === undefined ? explicit : [...new Set([...explicit, ...Object.keys(dict.models)])];
    const hidden = new Set(override?.hidden ?? []);
    return all.map((model) => {
      const sm = dict?.models[model];
      return {
        id: model,
        name: override?.models?.[model]?.label ?? sm?.name,
        contextWindow: sm?.contextWindow,
        ...(sm?.vision === true ? { vision: true } : {}),
        ...(sm?.reasoning === true ? { reasoning: true } : {}),
        ...(sm?.reasoningOptions !== undefined ? { reasoningOptions: sm.reasoningOptions } : {}),
        enabled: !hidden.has(model),
      };
    });
  };

  app.get("/api/models", async (c) => {
    // 选择器清单（模型目录收敛批）：key + baseUrl 齐备的厂商才出现——断开（摘 key）即从
    // 选择器消失、缺地址（必然跑不通）不出现；条目带显示名/上下文窗/徽章位。
    // 思考档批（2026-11-19）：模型条目带 reasoningOptions（models.dev 档位集合真源）——
    // UI 档位按数据驱动；provider 级 reasoning 保留作形状/兜底提示
    const { credIds, modelsFile } = await providerUnion();
    const providers: Record<
      string,
      {
        name?: string;
        baseUrl?: string;
        reasoning?: ReasoningCapability;
        models: Array<{
          id: string;
          name?: string;
          contextWindow?: number;
          vision?: boolean;
          reasoning?: boolean;
          reasoningOptions?: ReasoningOption[];
        }>;
      }
    > = {};
    for (const id of new Set([...credIds, ...Object.keys(modelsFile.providers ?? {})])) {
      const entry = modelsFile.providers?.[id];
      // 闸门：缺地址（必然跑不通）不可选；已知厂商还需 key 在册（断开即摘除）——
      // 自定义厂商 key 可选（无 key 也算连接，既有语义）
      if (entry?.baseUrl === undefined) continue;
      if (!credIds.includes(id) && SNAPSHOT[id] !== undefined) continue;
      const baseUrl = entry.baseUrl;
      providers[id] = {
        name: entry.label ?? SNAPSHOT[id]?.name, // 用户显示名优先（与管理页同口径——收敛批审查 2026-11-19）
        baseUrl,
        reasoning: reasoningCapability(id), // 思考参数形状提示（UI 档位兜底依据）
        models: modelEntries(id, modelsFile)
          .filter((m) => m.enabled)
          .map((m) => ({
            id: m.id,
            name: m.name,
            contextWindow: m.contextWindow,
            vision: m.vision,
            reasoning: m.reasoning,
            reasoningOptions: m.reasoningOptions,
          })),
      };
    }
    return c.json({ providers });
  });

  // 管理分组（模型管理页主视图）：连接态 + 显示名 + 模型条目（含开关/上下文窗/显示名）
  app.get("/api/providers", async (c) => {
    const { credIds, ids, modelsFile } = await providerUnion();
    const list = ids.map((id) => {
      const dict = SNAPSHOT[id];
      const override = modelsFile.providers?.[id];
      return {
        id,
        name: override?.label ?? dict?.name ?? id,
        baseUrl: override?.baseUrl,
        reasoning: reasoningCapability(id),
        connected:
          credIds.includes(id) || (dict === undefined && modelsFile.providers?.[id] !== undefined),
        models: modelEntries(id, modelsFile),
      };
    });
    list.sort((a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name));
    return c.json({ providers: list });
  });

  // 厂商选择页预设全表（config-loader 字典：快照 + 本地缓存合并视图；无密钥）
  app.get("/api/models.presets", async (c) => {
    const dict = await getDictionary();
    const presets: Record<
      string,
      { name?: string; models: Record<string, { name?: string; contextWindow?: number }> }
    > = {};
    for (const [id, p] of Object.entries(dict.entries())) {
      presets[id] = {
        name: p.name,
        models: Object.fromEntries(
          Object.entries(p.models).map(([mid, m]) => [
            mid,
            { name: m.name, contextWindow: m.contextWindow },
          ]),
        ),
      };
    }
    return c.json({ presets });
  });

  // 在线刷新模型目录（models.dev；失败 = 保留快照/缓存现状，P2 观测由调用方呈现）
  app.post("/api/models.presets/refresh", async (c) => {
    const dict = await getDictionary();
    return c.json({ ok: await dict.refresh() });
  });

  // 连接已知厂商（只填 key；Henira 无 env 兜底——key 必填，D-030 只进 credentials.json）
  app.put("/api/providers/:id/connect", async (c) => {
    const parsed = z
      .object({ key: z.string().min(1) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "key required" }, 400);
    const id = c.req.param("id");
    await writeCredential(deps.globalDir, id, parsed.data.key);
    // 目录种子（模型目录收敛批）：已知厂商缺 baseUrl 时从快照 endpoint 补——连接即可跑，
    // 用户永不手写地址（引擎仍只认 models.json，P9-4 不破）
    const modelsFile = await readModelsFile(deps.globalDir);
    const entry = modelsFile.providers?.[id] ?? {};
    const endpoint = SNAPSHOT[id]?.endpoint;
    if (entry.baseUrl === undefined && endpoint !== undefined) {
      await writeModelsFile(deps.globalDir, {
        ...modelsFile,
        providers: { ...(modelsFile.providers ?? {}), [id]: { ...entry, baseUrl: endpoint } },
      });
    }
    return c.json({ ok: true }); // GET 无对应端点（D-030：明文永不回读）
  });

  // 开关显隐（models.json hidden 清单；开 = 移出清单，关 = 加入）
  app.put("/api/providers/:id/models/:model/enabled", async (c) => {
    const parsed = z
      .object({ enabled: z.boolean() })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "enabled boolean required" }, 400);
    const id = c.req.param("id");
    const model = c.req.param("model");
    if (model.trim() === "") return c.json({ error: "model required" }, 400);
    const modelsFile = await readModelsFile(deps.globalDir);
    const entry = modelsFile.providers?.[id] ?? {};
    const hidden = new Set(entry.hidden ?? []);
    if (parsed.data.enabled) hidden.delete(model);
    else hidden.add(model);
    await writeModelsFile(deps.globalDir, {
      ...modelsFile,
      providers: {
        ...(modelsFile.providers ?? {}),
        [id]: { ...entry, hidden: [...hidden].sort() },
      },
    });
    return c.json({ ok: true });
  });

  // 自定义 OpenAI 兼容厂商（models.json 显式 models 清单 + 可选 key；请求头引擎不消费不收）
  app.post("/api/providers/custom", async (c) => {
    const parsed = z
      .object({
        label: z.string().optional(),
        baseUrl: z.string().url(),
        key: z.string().min(1).optional(),
        models: z
          .array(z.object({ model: z.string().min(1), label: z.string().optional() }))
          .min(1),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "baseUrl + at least one model required" }, 400);
    const { label, baseUrl, key, models } = parsed.data;
    const slug =
      (label ?? "provider")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "provider";
    const id = `user-${slug}-${randomBytes(2).toString("hex")}`;
    if (key !== undefined) await writeCredential(deps.globalDir, id, key);
    const modelsFile = await readModelsFile(deps.globalDir);
    await writeModelsFile(deps.globalDir, {
      ...modelsFile,
      providers: {
        ...(modelsFile.providers ?? {}),
        [id]: {
          ...(label === undefined ? {} : { label }),
          baseUrl,
          models: Object.fromEntries(
            models.map((m) => [m.model, m.label === undefined ? {} : { label: m.label }]),
          ),
        },
      },
    });
    return c.json({ ok: true, id });
  });

  // 断开厂商：credentials.json 摘键（值从不回读）；models.json 分档——已知厂商只清显隐
  // （baseUrl/label 是承重配置，永不碰——2026-11-19 教训：整条删毁过用户手写地址）；
  // 自定义厂商（user-*，面板自建）整条删
  app.delete("/api/providers/:id", async (c) => {
    const id = c.req.param("id");
    await removeCredential(deps.globalDir, id);
    const modelsFile = await readModelsFile(deps.globalDir);
    if (modelsFile.providers?.[id] !== undefined) {
      const providers = { ...modelsFile.providers };
      if (SNAPSHOT[id] === undefined) {
        delete providers[id];
      } else {
        const rest = { ...providers[id] };
        delete rest.hidden;
        if (Object.keys(rest).length === 0) delete providers[id];
        else providers[id] = rest;
      }
      await writeModelsFile(deps.globalDir, { ...modelsFile, providers });
    }
    return c.json({ ok: true });
  });

  app.put("/api/credentials/:provider", async (c) => {
    const parsed = z
      .object({ key: z.string().min(1) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "key required" }, 400);
    await writeCredential(deps.globalDir, c.req.param("provider"), parsed.data.key);
    return c.json({ ok: true }); // GET 无对应端点（D-030：明文永不回读）
  });

  // ── 界面资产（D-059 语言包/主题包）：清单 + 只读伺服（同 ui/ 静态路由纪律：只读版本目录、禁穿越）──
  app.get("/api/ui-assets", async (c) => {
    return c.json(await scanUiAssets(deps.pluginRoot));
  });

  // ── 插件清单（批 C：plugins.md §5 状态模型；官方件 + 目录件；指纹供 UI 轮询重装）──
  app.get("/api/plugins", async (c) => {
    return c.json(await deps.registry.pluginSnapshot());
  });

  // ── 安装口（M7 ③ / D-105 决定 2；D-112 批 1 三路）：两消费者之一（设置页「添加插件」
  //    按钮；另一消费者 = 会话内 plugin_manager 工具经 pluginAdmin 缝共用同一实现）。
  //    body.kind 二路：缺省 / "local-directory" = 本地目录（AI 直写 / 手工放）；
  //    "npm-package" = npm 包名或 git 地址（第二来源：@henira/* scope / 第三方名 /
  //    github: 简写 / GitHub 网页链接；version 只接 npm 名路，git 形态钉版本走 spec 内 #ref）。
  //    拷贝进 plugins/<id>/（非 link）；回执权威 application + nextStep 静态码表
  //    （失败也 200 带回执——模型/页面读 application 分支，不猜 HTTP 码）。
  app.post("/api/plugins/install", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      kind?: unknown;
      source?: unknown;
      name?: unknown;
      version?: unknown;
    };
    if (body.kind === "npm-package") {
      if (typeof body.name !== "string" || body.name.trim() === "") {
        return c.json({ error: "invalid name (npm package name or git source required)" }, 400);
      }
      if (body.version !== undefined && typeof body.version !== "string") {
        return c.json({ error: "invalid version" }, 400);
      }
      return c.json(
        await deps.registry.installPluginFromNpm(
          body.name.trim(),
          typeof body.version === "string" ? body.version : undefined,
        ),
      );
    }
    if (typeof body.source !== "string" || body.source.trim() === "") {
      return c.json(
        {
          error:
            'invalid source (absolute local directory path required, or kind:"npm-package" + name — an npm package name or git source like github:user/repo)',
        },
        400,
      );
    }
    return c.json(await deps.registry.installPluginFromDirectory(body.source.trim()));
  });

  // ── 恢复默认（D-112 批 1 决定 4 缺件恢复路）：外圈 21 件逐件 npm 装缺件（在盘不动）。
  //    消费者 = SDK client（设置页恢复按钮批 4 接线）──
  app.post("/api/plugins/restore-defaults", async (c) => {
    return c.json(await deps.registry.restoreDefaultPlugins());
  });

  // ── 更新检查（D-112 批 4 更新徽章数据源）：盘上外圈官方件 vs registry latest——
  //    TTL 缓存内直接回缓存，?refresh=1 强制重查（设置页「检查更新」钮）──
  app.get("/api/plugins/updates", async (c) => {
    return c.json(await deps.registry.pluginUpdates({ refresh: c.req.query("refresh") === "1" }));
  });

  // ── engines.henira 豁免开关（D-112 批 4 UI 入口）：设置页安装失败路「忽略版本检查
  //    仍要安装」写这里——用户主动豁免，门本身不退（AI 撞门照旧报用户）──
  app.put("/api/plugins/:id/engine-waiver", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { waived?: unknown };
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) || typeof body.waived !== "boolean") {
      return c.json({ error: "invalid plugin id or waived" }, 400);
    }
    await deps.registry.setEngineWaiver(id, body.waived);
    return c.json({ ok: true });
  });

  // ── 插件管理面（批 C，plugins.md §6.4）：启停 / 卸载（壳核心一律拒绝）。
  //    版本切换端点已退役（D-112：换版本 = 卸载重装一 id 一份，版本钉收敛）──
  app.put("/api/plugins/:id/enabled", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: unknown };
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) || typeof body.enabled !== "boolean") {
      return c.json({ error: "invalid plugin id or enabled" }, 400);
    }
    const ok = await deps.registry.setPluginEnabled(id, body.enabled);
    if (!ok) return c.json({ error: "plugin not found or official (not toggleable)" }, 404);
    return c.json({ ok: true });
  });

  app.delete("/api/plugins/:id", async (c) => {
    const id = c.req.param("id");
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
      return c.json({ error: "invalid plugin id" }, 400);
    }
    const result = await deps.registry.removePlugin(id);
    if (result === "official") return c.json({ error: "official plugin is not removable" }, 403);
    if (result === "missing") return c.json({ error: "plugin not found" }, 404);
    return c.json({ ok: true });
  });

  // ── 插件数据区（D-029）：展示占用 / 显式删除（卸载默认保留；不做文件浏览）──
  app.get("/api/plugins/:id/data", async (c) => {
    const id = c.req.param("id");
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
      return c.json({ error: "invalid plugin id" }, 400);
    }
    return c.json(await deps.registry.pluginDataUsage(id));
  });

  app.delete("/api/plugins/:id/data", async (c) => {
    const id = c.req.param("id");
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
      return c.json({ error: "invalid plugin id" }, 400);
    }
    try {
      const result = await deps.registry.removePluginData(id);
      if (result === "missing") return c.json({ error: "plugin data not found" }, 404);
      return c.json({ ok: true });
    } catch (error) {
      return c.json(
        { error: "delete failed", detail: error instanceof Error ? error.message : String(error) },
        500,
      );
    }
  });

  // ── web 源设置（D-096：搜索源 / 抓取源下拉数据源 + 写入口）──
  // 读 = 已配置值（settings.plugins."plugin-web".options）+ provider 清单与可用性
  //（任一已挂载会话的 web 服务；凭据在场 = available）+ resolved（UI 显示用的解析值）；
  // 写 = options 整对象替换（新会话生效）
  app.get("/api/web/sources", async (c) => {
    const settings = await readSettings(deps.globalDir);
    const options = (settings?.plugins?.["plugin-web"]?.options ?? {}) as {
      searchProvider?: unknown;
      fetchProvider?: unknown;
    };
    const sources = await deps.registry.webSources();
    const list = { search: sources?.search ?? [], fetch: sources?.fetch ?? [] };
    const configured = {
      searchProvider: typeof options.searchProvider === "string" ? options.searchProvider : null,
      fetchProvider: typeof options.fetchProvider === "string" ? options.fetchProvider : null,
    };
    return c.json({
      configured,
      resolved: {
        searchProvider: resolveWebSource(configured.searchProvider, list.search),
        fetchProvider: resolveWebSource(configured.fetchProvider, list.fetch),
      },
      search: list.search,
      fetch: list.fetch,
    });
  });

  app.put("/api/plugins/:id/options", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as { options?: unknown } | null;
    if (
      body === null ||
      typeof body !== "object" ||
      body.options === null ||
      typeof body.options !== "object" ||
      Array.isArray(body.options)
    ) {
      return c.json({ error: "invalid plugin options" }, 400);
    }
    const ok = await deps.registry.setPluginOptions(id, body.options as Record<string, unknown>);
    if (!ok) return c.json({ error: "plugin not found" }, 404);
    return c.json({ ok: true });
  });

  const SAFE_SEG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
  app.get("/api/ui-assets/:id/:version/:kind/:file", async (c) => {
    const { id, version, kind, file } = c.req.param();
    if (
      !SAFE_SEG.test(id) ||
      !SAFE_SEG.test(version) ||
      !SAFE_SEG.test(file) ||
      (kind !== "locales" && kind !== "themes")
    ) {
      return c.json({ error: "invalid asset path" }, 400);
    }
    const root = path.resolve(deps.pluginRoot);
    // 一盘一份（D-112 批 2）：文件住 <root>/<id>/<kind>/<file>——url 的 :version 段退为
    // 当前版本标签（清单版本），不再参与路径
    const resolved = path.resolve(root, id, kind, file);
    if (!resolved.startsWith(root + path.sep)) return c.json({ error: "invalid asset path" }, 400);
    try {
      const body = await fs.readFile(resolved);
      const mime =
        kind === "locales" ? "application/json; charset=utf-8" : "text/css; charset=utf-8";
      return c.body(new Uint8Array(body), 200, { "Content-Type": mime });
    } catch {
      return c.json({ error: "asset not found" }, 404);
    }
  });

  // ── 第三方 UI 共享实例 shim（批 C，plugins.md §4 :227 import map 口子）──
  app.get("/api/ui-shims/:file", (c) => {
    const shim = lookupUiShim(c.req.param("file"));
    if (shim === undefined) return c.json({ error: "shim not found" }, 404);
    return c.body(shim, 200, { "content-type": "text/javascript; charset=utf-8" });
  });

  // ── 插件文件伺服（批 C：ui 入口 + 同目录相对依赖；只读版本目录、禁穿越）──
  const UI_FILE_MIME: Record<string, string> = {
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".txt": "text/plain; charset=utf-8",
  };
  app.get("/api/ui-assets/:id/:version/file/*", async (c) => {
    const id = c.req.param("id");
    const version = c.req.param("version");
    // Hono 通配参数在「中间段后的 *」不可靠：按 path 前缀切片，逐段解码校验
    const prefix = `/api/ui-assets/${id}/${version}/file/`;
    const raw = c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : "";
    let segments: string[];
    try {
      segments = raw.split("/").map((segment) => decodeURIComponent(segment));
    } catch {
      return c.json({ error: "invalid asset path" }, 400);
    }
    if (
      !SAFE_SEG.test(id) ||
      !SAFE_SEG.test(version) ||
      raw === "" ||
      segments.length === 0 ||
      segments.some((s) => !SAFE_SEG.test(s))
    ) {
      return c.json({ error: "invalid asset path" }, 400);
    }
    // 一盘一份（D-112 批 2）：ui 入口住包根（url :version 段退为标签，不参与路径）
    const versionDir = path.resolve(deps.pluginRoot, id);
    const resolved = path.resolve(versionDir, ...segments);
    if (!resolved.startsWith(versionDir + path.sep)) {
      return c.json({ error: "invalid asset path" }, 400);
    }
    const mime = UI_FILE_MIME[path.extname(resolved).toLowerCase()];
    if (mime === undefined) return c.json({ error: "unsupported asset type" }, 404);
    try {
      const body = await fs.readFile(resolved);
      const headers: Record<string, string> = { "Content-Type": mime };
      // §4 安全规则：html/svg 以文档形式伺服时带 CSP sandbox（ESM 模块与宿主同源，不在此列）
      if (mime.startsWith("text/html") || mime === "image/svg+xml") {
        headers["Content-Security-Policy"] = "sandbox";
      }
      return c.body(new Uint8Array(body), 200, headers);
    } catch {
      return c.json({ error: "asset not found" }, 404);
    }
  });

  // ── SSE 事件流（唯一事件口）──
  app.get("/api/events", (c) => {
    return streamSSE(c, async (stream) => {
      const queue: ServerFrame[] = [];
      let overflow = false;
      let wake: (() => void) | undefined;
      const unsubscribe = deps.fanout.subscribe(c, (frame) => {
        if (queue.length >= QUEUE_CAP) {
          overflow = true; // 溢出 = 本订阅者断开（volatile：客户端重连重拉快照）
          wake?.();
          throw new Error("subscriber queue overflow");
        }
        queue.push(frame);
        wake?.();
      });
      const heartbeat = setInterval(() => {
        void stream.write(": heartbeat\n\n").catch(() => {});
      }, HEARTBEAT_MS);
      const abort = (): void => {
        overflow = true;
        wake?.();
      };
      c.req.raw.signal.addEventListener("abort", abort, { once: true });
      try {
        await stream.writeSSE({ data: JSON.stringify(deps.fanout.connectedFrame()) });
        // 帧序：connected → 在订会话快照帧 → 增量混排（订阅先于快照，不丢中途增量）
        for (const entry of deps.registry.sessions()) {
          await stream.writeSSE({
            data: JSON.stringify({
              kind: "snapshot",
              sessionId: entry.id,
              // 连接快照帧与 GET /snapshot 同窗口化（60）——不一致则 store 里 hasOlder 派生
              // 恒 false（64 行全量 → totalRows==rows.length），翻页永不触发（真浏览器实证）
              snapshot: deps.registry.snapshotOf(entry, SNAPSHOT_TAIL_ROWS),
            } satisfies ServerFrame),
          });
        }
        while (true) {
          while (queue.length > 0) {
            await stream.writeSSE({ data: JSON.stringify(queue.shift() as ServerFrame) });
          }
          if (overflow || c.req.raw.signal.aborted) break;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        clearInterval(heartbeat);
        c.req.raw.signal.removeEventListener("abort", abort);
        unsubscribe();
      }
    });
  });

  // ── web 静态托管（同源 SPA；dist-web 缺席 = 纯 API 服务；必须最后注册——通配路由）──
  const webDist = deps.webDist;
  if (webDist !== undefined) {
    const indexFile = path.join(webDist, "index.html");
    if (existsSync(indexFile)) {
      const MIME: Record<string, string> = {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript",
        ".css": "text/css",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ico": "image/x-icon",
      };
      app.get("*", async (c) => {
        if (c.req.path.startsWith("/api/")) {
          return c.json({ error: "not found" }, 404); // 未知 API 端点绝不 fallback 成页面（401/404 语义保真）
        }
        const rel = c.req.path === "/" ? "index.html" : c.req.path.slice(1);
        const file = path.join(webDist, path.normalize(rel));
        if (!file.startsWith(webDist)) return c.notFound(); // 路径围栏
        try {
          const body = await fs.readFile(file);
          // import map 注入（批 C：第三方 UI 件共享宿主 React 的唯一口子）——只改 index.html
          if (path.extname(file) === ".html") {
            return c.body(injectImportMap(body.toString("utf8")), 200, {
              "content-type": MIME[".html"],
            });
          }
          return c.body(body, 200, {
            "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
          });
        } catch {
          const index = await fs.readFile(indexFile, "utf8"); // SPA fallback
          return c.body(injectImportMap(index), 200, { "content-type": MIME[".html"] });
        }
      });
    }
  }

  return app;
}

/** 写路径会话入口：在订直取；磁盘历史会话懒挂载（重启续聊）——锁冲突 SessionLockedError 冒泡 */
async function requireEntry(c: Context, deps: AppDeps) {
  const id = c.req.param("id");
  if (id === undefined) return undefined;
  return deps.registry.get(id) ?? (await deps.registry.attach(id));
}

/** 磁盘历史会话的 goal 活态重建（评审批补漏）：未装配会话的快照同样要带 durable 相位——
 *  从账本宽容重读（最后一条非 clear 快照 + 其后 goal-round 进场计数）；armed 不猜：
 *  重启不复活，activation 恒 disarmed——与挂载问询同口径（session-registry 同款）。
 *  机制侧严格校验归 plugin-goal fold（挂载后以其为准），此处只为显示。 */
function goalBannerFromLedger(events: readonly SessionEvent[]): GoalBanner | undefined {
  let current: NonNullable<GoalChangeEventData["goal"]> | undefined;
  let rounds = 0;
  for (const event of events) {
    if (event.type === "goal/reset") {
      // M-9 重建点：清掉此前 goal 域（旧账保留；挂载后以 plugin-goal 严格 fold 为准）
      current = undefined;
      rounds = 0;
    } else if (event.type === "goal/change") {
      const data = event.data as GoalChangeEventData;
      if (data.op === "clear") {
        current = undefined;
        rounds = 0;
      } else if (data.goal !== undefined) {
        current = data.goal;
        rounds = data.roundsStarted;
      }
    } else if (event.type === "user/message" && current !== undefined) {
      if ((event.data as { source?: string }).source === "goal-round") rounds += 1;
    }
  }
  if (current === undefined) return undefined;
  return {
    goalId: current.goalId,
    revision: current.revision,
    phase: current.phase,
    text: current.text,
    roundsStarted: rounds,
    maxRounds: current.maxRounds,
    ...(current.blockedReason !== undefined ? { blockedReason: current.blockedReason } : {}),
    activation: "disarmed",
  };
}

/** 绝对路径判据（win32 盘符形或 posix 根形） */
function isAbsoluteCwd(cwd: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(cwd) || cwd.startsWith("/") || cwd.startsWith("\\");
}

/** 路径围栏：target 等于 root 或在其子树内（词法判据；符号链接另经 realpath 复核）。
 *  win32 路径大小写不敏感（R191 自审：盘符大小写不同的合法路径不得误拒）。 */
function isWithin(root: string, target: string): boolean {
  if (process.platform === "win32") {
    const r = root.toLowerCase();
    const t = target.toLowerCase();
    return t === r || t.startsWith(r + path.sep);
  }
  return target === root || target.startsWith(root + path.sep);
}

/** 只读文件前 maxBytes 字节（分片循环，短读安全；预览前缀/二进制嗅探用，不整读大文件） */
async function readHead(filePath: string, maxBytes: number): Promise<Buffer> {
  const handle = await fs.open(filePath, "r");
  try {
    const chunk = Buffer.alloc(maxBytes);
    let total = 0;
    while (total < maxBytes) {
      const { bytesRead } = await handle.read(chunk, total, maxBytes - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    return chunk.subarray(0, total);
  } finally {
    await handle.close();
  }
}
