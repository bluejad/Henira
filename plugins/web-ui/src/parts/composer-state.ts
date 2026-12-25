// 输入座位运行时（R183）：草稿/按次模型绑定/发送失败的唯一真源，产出 ComposerApi 注入
// composer.* 子树（ComposerDock 构造；bar 与四席共用）。状态从 Composer 上移——排队卡
// （composer.dock）与座位件都要读写草稿/焦点，不能再长在 bar 私有 state 里。
// 与 R182 相同：接管期间 bar 保持挂载（display:none），草稿/DOM 态不丢；草稿随会话走
// （D-063：宿主加载好的 uiState 到位后按会话回填一次，此后本地态直跑，输入经 updateUiState
// 交宿主合并防抖落盘）。模型目录重拉三触发：mount / 设置关闭 / 设置内写操作广播。
// D-092：手动压缩只从输入框出去——提交函数识别首词 /compact（与消息同一个 submit，终点换成
// 压缩入队）；宿主 prefill 请求（面板「压缩」/ 横幅「重试」交来的命令）在这里回填草稿，只回填不发送。
// 命令面（commands.md §3 / D-102）住 command-face（useCommandFace，复用批）：目录缓存 /
// 菜单状态机 / 提交合成三段抽成可复用 hook（子会话续聊同链）；本件只接主会话作用域与压缩支线。

import {
  COMPACTION_INSTRUCTIONS_MAX,
  type PermissionMode,
  type ReasoningEffort,
  type Row,
} from "@henira/protocol";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type {
  CommandMenuItem,
  ComposerApi,
  ComposerAttachment,
  ComposerInputFace,
  ModelCatalog,
  PrefillRequest,
  SettingsSection,
  WebPartContext,
} from "../types.js";
import { actionCommandFace, useCommandFace } from "./command-face.js";

// 手动压缩命令解析（D-092）住 command-face（命令面同段）；composer-state 转出口——
// index.ts 公共面与既有导入不动。
export { parseCompactCommand } from "./command-face.js";

const EMPTY_ROWS: readonly Row[] = [];
const EMPTY_CATALOG: ModelCatalog = {};

/** 附件上传入参（HeniraClientLike.uploadAttachment 第二参的同构本地形——避免条件类型体操） */
type ComposerUploadInput =
  | { kind: "file"; file: File }
  | { kind: "folder"; name: string; entries: { relPath: string; file: File }[] };

/** 重试素材（D-108 审查批）：单文件存 File、文件夹存整单元——error 态重试按原形状重传
 *  （审查实锚：文件夹单元原来只认单 File，重试钮点了静默无操作） */
type ComposerRetrySource = File | Extract<ComposerUploadInput, { kind: "folder" }>;

/** 压缩提交被拒的原因文案键（D-092；键集沿用 context.compact*——与余量面板同一批词） */
function compactRejectKey(reason: string | undefined): string {
  switch (reason) {
    case "compaction-in-progress":
      return "context.compactBusy";
    case "compaction-unavailable":
      return "context.compactUnavailable";
    case "instructions-too-long":
      return "context.compactTooLong";
    case "interrupted":
      return "context.compactInterrupted";
    case "no-model":
      return "context.compactNoModel";
    default:
      return "context.compactFailed";
  }
}

/** 运行时 = ComposerApi 去掉交互面（审批/提问由 ComposerDock 的乐观集合与 chain owner 提供） */
export type ComposerRuntime = Omit<
  ComposerApi,
  | "pendingApproval"
  | "approvalQueueTotal"
  | "onApprovalDecided"
  | "onApprovalFailed"
  | "pendingQuestion"
  | "questionQueueTotal"
  | "onQuestionDecided"
  | "onQuestionFailed"
> & {
  /** 命令菜单态（commands.md §3 / D-102）：draft 以 / 开头即开；键盘在 composer.tsx 的
   *  输入面 onKeyDown 路由（↑↓/Enter/Tab/Esc 菜单优先，composer-input 件） */
  commandMenu: {
    open: boolean;
    items: CommandMenuItem[];
    highlight: number;
    moveHighlight(delta: number): void;
    /** 选中：prompt 回填 `/名 `、action 立即执行、技能回填提示句；无选中行 = false（Enter 走提交） */
    acceptHighlighted(): boolean;
    /** 鼠标点选：按传入 item 执行（与 acceptHighlighted 共享执行体） */
    acceptItem(item: CommandMenuItem): void;
    /** Tab 补全：仅命令行回填 `/名 ` */
    completeHighlighted(): boolean;
    /** Esc 关闭 = 清掉起手斜杠 */
    closeMenu(): void;
  };
};

/** @param interactionPending 未答交互在位（审批或提问；ComposerDock 的 answered 过滤后判据）
 *  ——提交让位。已点击决定、settle 尚未回传的交互不算（卡已离场、输入栏已回来，提交不该被
 *  静默吞——审查 P2 修复；R184 提问并入同一判据）。 */
export function useComposerRuntime(
  ctx: WebPartContext,
  interactionPending: boolean,
): ComposerRuntime {
  const [draft, setDraftState] = useState("");
  const [sendFailed, setSendFailed] = useState(false);
  const [sendErrorText, setSendErrorText] = useState<string | undefined>(undefined);
  const [sendNotice, setSendNotice] = useState<string | undefined>(undefined);

  // 手动压缩被跳过的即时回执（D-092）：历史不足要到消费时才知道，受理响应早已返回——走宿主
  // 活态 SessionState.compactionNotice。按 id 变化提示一次；快照里带来的旧回执（刷新 / 重开 /
  // 切会话）不重放；回执退场（下一次压缩开始）与切会话（回执属会话，不跟人走——2026-11-27
  // 用户纠偏：旧实现切走不清，提示跟着到别的会话）时一并收起，连同 sendFailed / sendErrorText
  // （同属上一会话的行内反馈）。
  const compactionNoticeId = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).state.compactionNotice?.id,
    () => undefined,
  );
  const shownNotice = useRef<{ session: string | null; id: string | undefined }>({
    session: ctx.sessionId,
    id: compactionNoticeId,
  });
  useEffect(() => {
    if (shownNotice.current.session !== ctx.sessionId) {
      shownNotice.current = { session: ctx.sessionId, id: compactionNoticeId };
      setSendNotice(undefined);
      setSendFailed(false);
      setSendErrorText(undefined);
      return;
    }
    if (compactionNoticeId === shownNotice.current.id) return;
    shownNotice.current.id = compactionNoticeId;
    setSendNotice(compactionNoticeId === undefined ? undefined : ctx.t("context.compactSkipped"));
  }, [compactionNoticeId, ctx.sessionId, ctx]);
  const [model, setModelState] = useState("");
  const [effort, setEffortState] = useState<ReasoningEffort | null>(null);
  // 权限模式（D-080）：显式会话记忆（null = 本会话未设）+ settings 新会话默认，兜底 ask
  const [permission, setPermissionState] = useState<PermissionMode | null>(null);
  const [defaultPermission, setDefaultPermission] = useState<PermissionMode>("ask");
  const [catalog, setCatalog] = useState<ModelCatalog>(EMPTY_CATALOG);
  const inputRef = useRef<ComposerInputFace | null>(null);

  // 草稿随会话走（D-063）：uiState 到位后按会话回填一次；此后本地态直跑（逐键渲染全树
  // 不可取），输入经 updateUiState 交宿主合并防抖落盘。同一会话内缓存已与本地同步，不再回灌。
  const draftSyncedFor = useRef<string | null>(null);
  useEffect(() => {
    if (ctx.uiState === undefined) return; // 未加载 / 宿主未实装——保持现状
    if (ctx.sessionId === draftSyncedFor.current) return;
    // 首会话回填保护：boot 往返（建会话 + 拉 uiState）未完时用户可能已打字——空草稿回填
    // 会把它抹掉（真浏览器 e2e 慢机抓出：fill 后发送钮永久置灰）。保住输入并立即归属
    // 当前会话；此后按会话切换照旧整份回填（切换窗内输入仍按新会话处理）。
    if (draftSyncedFor.current === null && draft !== "") {
      draftSyncedFor.current = ctx.sessionId;
      ctx.updateUiState?.({ draft });
    } else {
      draftSyncedFor.current = ctx.sessionId;
      setDraftState(ctx.uiState.draft ?? "");
    }
    // 模型/思考会话级记忆（权威在每次请求携带）
    if (ctx.uiState.model !== undefined) setModelState(ctx.uiState.model);
    setEffortState(ctx.uiState.reasoningEffort ?? null);
  }, [ctx.sessionId, ctx.uiState, draft, ctx.updateUiState]);

  // 权限模式随会话走（D-080，与草稿/模型同一条）：显式记忆优先；uiState 未到 = 先按默认
  //（fail-closed，绝不把上一会话的 full 带进新会话）
  const permissionSyncedFor = useRef<string | null>(null);
  useEffect(() => {
    if (ctx.sessionId === permissionSyncedFor.current) return;
    if (ctx.uiState === undefined) {
      setPermissionState(null);
      return; // 不标记已同步——uiState 到位后这条还会再跑一次
    }
    permissionSyncedFor.current = ctx.sessionId;
    setPermissionState(ctx.uiState.permissionMode ?? null);
  }, [ctx.sessionId, ctx.uiState]);

  // 两个稳定维度分开订阅（busy 布尔 / rows 数组引用）——不取整个快照对象
  // （store 契约只保证行数组引用稳定；getSnapshot 每次新对象会让 useSyncExternalStore 死循环）
  const busy = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).state.busy,
    () => false,
  );
  const rows = useSyncExternalStore(
    ctx.store.subscribe,
    () => ctx.store.getSession(ctx.sessionId).rows,
    () => EMPTY_ROWS,
  );

  // 模型/思考控件（宿主方法齐备才接；缺任一则模型席不渲染控件）
  const settingsReady = ctx.client.getSettings !== undefined && ctx.client.listModels !== undefined;
  // 全局默认模型兜底：仅本地还没有值时（会话级记忆优先——settings.model 是全局缺省不是绑定）；
  // 每会话重跑一次——切到无绑定的会话时兜底回填
  useEffect(() => {
    if (!settingsReady || ctx.sessionId === null) return; // 未选中不拉默认（拉了也无从发送）
    void ctx.client
      .getSettings?.()
      .then((s) => {
        if (s.model !== undefined) {
          setModelState((prev) => (prev === "" ? (s.model as string) : prev));
        }
        // 新会话默认权限（D-080）：settings 是兜底默认，显式会话记忆仍压过它
        if (s.permissionMode !== undefined) setDefaultPermission(s.permissionMode);
      })
      .catch(() => {});
  }, [ctx.client, settingsReady, ctx.sessionId]);
  // 厂商能力表（模型席档位置灰依据；清单同时下传 ModelSelect 免二次拉取）。目录重拉三触发：
  // mount / 设置关闭（下段）/ **设置内写操作广播**（modelCatalogVersion 自增——断开当场回落，
  // 不用等弹窗关，2026-11-19 用户纠偏）
  // biome-ignore lint/correctness/useExhaustiveDependencies: modelCatalogVersion 是纯重拉触发信号（版本号只供依赖比较，体内不消费——断开/连接/开关后目录即时刷新）
  useEffect(() => {
    if (!settingsReady) return;
    let alive = true;
    void ctx.client
      .listModels?.()
      .then((modelCatalog) => {
        if (alive) setCatalog(modelCatalog.providers);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [ctx.client, settingsReady, ctx.modelCatalogVersion]);
  // 设置弹窗关上（非 null → null）重拉目录——模型管理里新连/开关的厂商立即可选，免整页刷新
  const prevSettingsSection = useRef<SettingsSection | null>(null);
  useEffect(() => {
    const prev = prevSettingsSection.current;
    prevSettingsSection.current = ctx.settingsSection ?? null;
    if (!settingsReady || prev === null || ctx.settingsSection !== null) return;
    void ctx.client
      .listModels?.()
      .then((modelCatalog) => {
        setCatalog(modelCatalog.providers);
      })
      .catch(() => {});
    // 设置关闭：权限默认值同样重拉（权限页改默认 → 无显式记忆的会话即时跟随）
    void ctx.client
      .getSettings?.()
      .then((s) => {
        if (s.permissionMode !== undefined) setDefaultPermission(s.permissionMode);
      })
      .catch(() => {});
  }, [ctx.client, settingsReady, ctx.settingsSection]);

  const setDraft = useCallback(
    (text: string): void => {
      setDraftState(text);
      ctx.updateUiState?.({ draft: text }); // 宿主合并防抖落盘（D-063）
    },
    [ctx],
  );

  const focus = useCallback((): void => {
    inputRef.current?.el.focus();
  }, []);

  const registerInput = useCallback((face: ComposerInputFace | null): void => {
    inputRef.current = face;
  }, []);

  // 交给输入框（host.prefill → ctx.prefillRequest，D-092）：只回填不发送。请求常驻 ctx 直到被
  // 消费——处理完（回填，或因已有草稿跳过）调 ack() 让宿主清除。草稿为空才回填并聚焦：已有
  // 草稿不覆盖（入口要提示得自己先看 draft）。同一请求对象只处理一次：ack 后、宿主清除前的
  // 重渲里请求仍在 ctx 上，回填引发的草稿变化不得让它二次生效。
  const handledPrefill = useRef<PrefillRequest | undefined>(undefined);
  useEffect(() => {
    const request = ctx.prefillRequest;
    if (request === undefined || handledPrefill.current === request) return;
    handledPrefill.current = request;
    request.ack();
    if (draft.trim() !== "") return;
    setDraft(request.text);
    inputRef.current?.el.focus();
  }, [ctx, draft, setDraft]);

  const setModel = useCallback(
    (next: string): void => {
      setModelState(next);
      ctx.updateUiState?.({ model: next }); // 会话级绑定记忆（全局默认归设置弹窗·模型管理页）
    },
    [ctx],
  );

  const setEffort = useCallback(
    (next: ReasoningEffort): void => {
      setEffortState(next);
      ctx.updateUiState?.({ reasoningEffort: next }); // 会话级记忆
    },
    [ctx],
  );

  const setPermission = useCallback(
    (next: PermissionMode): void => {
      setPermissionState(next);
      ctx.updateUiState?.({ permissionMode: next }); // 会话级记忆（D-080，同模型/思考档）
    },
    [ctx],
  );

  const clearDraft = useCallback((): void => {
    setDraftState("");
    ctx.updateUiState?.({ draft: "" }); // 持久层同步清空（否则重启还原出旧草稿）
  }, [ctx]);

  const restoreDraft = useCallback(
    (text: string, message?: string): void => {
      // 失败回填草稿（用户不丢输入）+ 行内可见提示（不静默，R125）；message 缺省回落
      // composer.sendFailed 文案（消息 / 压缩命令同一套）
      setDraftState(text);
      ctx.updateUiState?.({ draft: text });
      setSendFailed(true);
      setSendErrorText(message);
    },
    [ctx],
  );

  // ── 命令面（commands.md §3 / D-102，复用批）：目录缓存（键含会话作用域）/ 菜单状态机 /
  // 提交合成三段住 useCommandFace（command-face.ts——子会话续聊同链）。本件接主会话作用域
  //（sessionId = ctx.sessionId）与压缩支线（D-092）：onCompact 拿说明 + 提交原文，终点换成
  // 压缩入队——仍进同一条队列，忙时照常排队；被拒 / 失败回填提交原文（P3-5 同款）。steer
  // 对压缩无意义（命令面不传）。──
  const actionFace = useMemo(() => actionCommandFace(ctx), [ctx]);
  const onCompact = useCallback(
    (instructions: string | undefined, submitted: string): void => {
      if (ctx.sessionId === null) return;
      if (ctx.client.compact === undefined) {
        restoreDraft(submitted, ctx.t("context.compactUnavailable"));
        return;
      }
      if (instructions !== undefined && [...instructions].length > COMPACTION_INSTRUCTIONS_MAX) {
        restoreDraft(submitted, ctx.t("context.compactTooLong")); // 提交前拦下，不等 REST 400
        return;
      }
      clearDraft();
      void ctx.client
        .compact(ctx.sessionId, instructions)
        .then((result) => {
          if (result.state !== "rejected") return; // 已受理：进度看排队卡 / 压缩行（skipped 走活态）
          restoreDraft(submitted, ctx.t(compactRejectKey(result.reason)));
        })
        .catch(() => {
          restoreDraft(submitted, ctx.t("context.compactFailed"));
        });
    },
    [ctx, clearDraft, restoreDraft],
  );
  // ── 附件草稿（D-108 批 3）：上传生命周期 uploading→ready/error 住本座（座位共享态，
  //   bar 附件行与发送键同源）；File 留 ref 供重试；发送只带 ready 引用并清场，有上传
  //   未完拦截提交（先传后发）。宿主缺 uploadAttachment = 全入口禁用（结构化可选降级）──
  //   持久化（2026-12-25 补齐批，用户「文字记住了附件也要记住」）：ready 引用随
  //   uiState.draftAttachments 落盘（与文字草稿同一条会话绑定态），切会话 / 刷新按目标
  //   会话整份回填。瞬态（uploading/error）不进表——File 本体不落盘（[zcode]
  //   composerAttachmentUploadStore 同语义「renderer 内存态：File/object URL 不落盘」），
  //   切走即弃：XHR 完成更新不中已换列表 = 无害空转，盘上已落副本成孤儿归附件 GC。
  const [attachmentDraft, setAttachmentDraft] = useState<ComposerAttachment[]>([]);
  const attachmentFilesRef = useRef(new Map<string, ComposerRetrySource>());
  const attachmentSyncedFor = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: ctx.uiState 到位/切换即回填（draftSyncedFor 同款守卫；setState/ref 稳定无需入表）
  useEffect(() => {
    if (ctx.uiState === undefined) return; // 未加载 / 宿主未实装——保持现状（同草稿 D-063）
    if (ctx.sessionId === attachmentSyncedFor.current) return;
    const first = attachmentSyncedFor.current === null;
    attachmentSyncedFor.current = ctx.sessionId;
    attachmentFilesRef.current.clear(); // 换会话 = File 素材全部失效（重试只属本会话）
    const persisted = ctx.uiState.draftAttachments ?? [];
    if (first && persisted.length === 0) return; // boot 首会话无持久附件——本地态（boot 窗口上传项）保持
    setAttachmentDraft((current) => {
      if (!first) {
        // 会话切换：整份按目标会话回填（本地残留属上一会话——宿主切会话已把 uiState 置
        // undefined，本分支只在目标文档到位后到达）
        return persisted.map((ref) => ({ ...ref, state: "ready" as const, progress: 1 }));
      }
      // boot 窗口本地已有项（uiState 未到时已在传）：保留瞬态，持久表补差（同 id 不重）
      const ids = new Set(current.map((a) => a.id));
      return [
        ...current,
        ...persisted
          .filter((ref) => !ids.has(ref.id))
          .map((ref) => ({ ...ref, state: "ready" as const, progress: 1 })),
      ];
    });
  }, [ctx.sessionId, ctx.uiState]);

  // ready 集变化即双写 uiState（宿主顶层合并 + 500ms 防抖落盘）：上传 ready / 删除 /
  // 发送清场 / 恢复回填全走这一处。宿主 updateUiState 每次都 render()——序列化比对没变
  // 就不写，防「每渲染一写」死循环；恢复回填写回同集 = 幂等无害
  const persistedKeyRef = useRef("");
  useEffect(() => {
    if (ctx.uiState === undefined) return;
    const ready = attachmentDraft.filter((a) => a.state === "ready" && a.path !== undefined);
    const entries = ready.map((a) => ({
      id: a.id,
      name: a.name,
      ...(a.mime !== undefined ? { mime: a.mime } : {}),
      bytes: a.bytes,
      path: a.path as string,
      ...(a.files !== undefined ? { files: a.files } : {}),
    }));
    const key = JSON.stringify(entries);
    if (key === persistedKeyRef.current) return;
    persistedKeyRef.current = key;
    ctx.updateUiState?.({ draftAttachments: entries });
  }, [attachmentDraft, ctx.uiState, ctx.updateUiState]);

  const uploadUnit = useCallback(
    (localId: string, input: ComposerUploadInput) => {
      const sessionId = ctx.sessionId;
      const upload = ctx.client.uploadAttachment;
      if (sessionId === null || upload === undefined) return;
      upload
        .call(ctx.client, sessionId, input, (fraction) => {
          setAttachmentDraft((list) =>
            list.map((a) => (a.id === localId ? { ...a, progress: fraction } : a)),
          );
        })
        .then((admitted) => {
          attachmentFilesRef.current.delete(localId);
          setAttachmentDraft((list) =>
            list.map((a) =>
              a.id === localId
                ? {
                    ...a,
                    id: admitted.id,
                    name: admitted.name,
                    mime: admitted.mime,
                    bytes: admitted.bytes,
                    files: admitted.files,
                    path: admitted.path,
                    state: "ready",
                    progress: 1,
                  }
                : a,
            ),
          );
        })
        .catch((err: unknown) => {
          setAttachmentDraft((list) =>
            list.map((a) =>
              a.id === localId
                ? {
                    ...a,
                    state: "error",
                    error: err instanceof Error ? err.message : undefined,
                  }
                : a,
            ),
          );
        });
    },
    [ctx],
  );

  const addFiles = useCallback(
    (files: readonly File[]) => {
      const upload = ctx.client.uploadAttachment;
      if (ctx.sessionId === null || upload === undefined || files.length === 0) return;
      const entries: ComposerAttachment[] = [];
      const pending: { localId: string; file: File }[] = [];
      for (const file of files) {
        const localId = `local-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
        entries.push({
          id: localId,
          name: file.name,
          mime: file.type !== "" ? file.type : undefined,
          bytes: file.size,
          state: "uploading",
        });
        pending.push({ localId, file });
      }
      setAttachmentDraft((list) => [...list, ...entries]);
      for (const item of pending) {
        attachmentFilesRef.current.set(item.localId, item.file);
        uploadUnit(item.localId, { kind: "file", file: item.file });
      }
    },
    [ctx.client.uploadAttachment, ctx.sessionId, uploadUnit],
  );

  const addFolderFiles = useCallback(
    (files: readonly File[]) => {
      const upload = ctx.client.uploadAttachment;
      if (ctx.sessionId === null || upload === undefined || files.length === 0) return;
      // webkitRelativePath 首段 = 文件夹名；其余段 = 文件夹内相对路径（multipart part name）
      const first = files[0];
      const rel = (
        typeof first.webkitRelativePath === "string" && first.webkitRelativePath !== ""
          ? first.webkitRelativePath
          : first.name
      ).split("/");
      const folderName = rel.length > 1 ? rel[0] : first.name;
      const entries: ComposerAttachment[] = [
        {
          id: `local-${Date.now()}-folder`,
          name: folderName,
          bytes: files.reduce((n, f) => n + f.size, 0),
          files: files.length,
          state: "uploading",
        },
      ];
      const localId = entries[0].id;
      setAttachmentDraft((list) => [...list, ...entries]);
      const folderInput: Extract<ComposerUploadInput, { kind: "folder" }> = {
        kind: "folder",
        name: folderName,
        entries: files.map((file) => {
          const parts =
            typeof file.webkitRelativePath === "string" && file.webkitRelativePath !== ""
              ? file.webkitRelativePath.split("/")
              : [file.name];
          return { relPath: parts.slice(1).join("/") || file.name, file };
        }),
      };
      attachmentFilesRef.current.set(localId, folderInput);
      uploadUnit(localId, folderInput);
    },
    [ctx.client.uploadAttachment, ctx.sessionId, uploadUnit],
  );

  const removeAttachment = useCallback(
    (id: string) => {
      const target = attachmentDraft.find((a) => a.id === id);
      if (target === undefined || target.state === "uploading") return; // 上传中不可删（盘上尚无副本）
      setAttachmentDraft((list) => list.filter((a) => a.id !== id));
      if (
        target.state === "ready" &&
        ctx.client.deleteAttachment !== undefined &&
        ctx.sessionId !== null
      ) {
        // 删除对称（D-108）：ready = 盘上有副本——同步删；409（已发送）理论不可达（草稿态）
        void ctx.client.deleteAttachment(ctx.sessionId, id).catch(() => {});
      }
    },
    [attachmentDraft, ctx],
  );

  const retryAttachment = useCallback(
    (id: string) => {
      const source = attachmentFilesRef.current.get(id);
      const target = attachmentDraft.find((a) => a.id === id);
      if (source === undefined || target === undefined || target.state !== "error") return;
      setAttachmentDraft((list) =>
        list.map((a) =>
          a.id === id ? { ...a, state: "uploading", progress: 0, error: undefined } : a,
        ),
      );
      uploadUnit(id, source instanceof File ? { kind: "file", file: source } : source);
    },
    [attachmentDraft, uploadUnit],
  );

  const attachmentsUploading = attachmentDraft.some((a) => a.state === "uploading");

  const commandFace = useCommandFace({
    ctx,
    sessionId: ctx.sessionId,
    inputRef,
    draft,
    setDraftState,
    persistDraft: setDraft, // 兜底回填含 uiState 持久化（D-063；子会话视图不传——P3-5 缝）
    actionFace,
    onCompact,
  });

  const submit = useCallback(
    (text?: string, opts?: { steer?: boolean }): void => {
      // 草稿读 DOM 实时值优先（inputRef）——程序化 fill→submit 同步派发下 state 闭包过期
      //（commands 活体竞态实锚）；正常打字两者恒等
      const submitted = (text ?? inputRef.current?.getText() ?? draft).trim();
      if (submitted === "" || ctx.sessionId === null) return;
      // 先传后发（D-108）：有附件仍在上传 = 提交被拦（发送键同步禁用——键盘 Enter 同口径）
      if (attachmentDraft.some((a) => a.state === "uploading")) return;
      // 接管兜底：未答交互（审批/提问）在位时输入栏虽隐藏，键盘/程序化触发也不得越过
      //（可见态由 ComposerDock 管）。判据来自 answered 过滤结果——乐观已答不再拦
      //（卡已离场、输入栏已回来，拦 = 发送被静默吞掉，审查 P2）
      if (interactionPending) return;
      setSendFailed(false);
      setSendErrorText(undefined);
      setSendNotice(undefined);
      const sessionId = ctx.sessionId; // 同步头已判非 null——闭包内收窄（TS）
      const sendPrompt = (modelText?: string): void => {
        clearDraft();
        void ctx.client
          .prompt(sessionId, submitted, {
            // 展示/模型面分离（commands §3 提交 2″）：text = 用户原文（账本 user 行渲染 +
            // token 高亮），modelText = 合成文本（derive 组装优先）；无合成需求时缺省
            ...(modelText !== undefined ? { modelText } : {}),
            steer: opts?.steer || undefined, // E1：忙时 Ctrl+Enter = 插话入队（下一 step 边界进场）
            modelId: model !== "" ? model : undefined,
            reasoningEffort: effort ?? undefined,
            // 权限模式按次携带（D-080）：显式记忆 → 设置默认 → ask（fail-closed）
            permissionMode: permission ?? defaultPermission,
            // 附件引用（D-108）：ready 引用随消息发送；uploading 已被提交闸拦下
            ...(attachmentDraft.some((a) => a.state === "ready")
              ? {
                  attachments: attachmentDraft
                    .filter((a): a is ComposerAttachment & { path: string } => a.state === "ready")
                    .map((a) => ({ path: a.path, name: a.name, mime: a.mime })),
                }
              : {}),
          })
          .then(() => {
            // 发送成功：ready 附件归消息所有——清场（盘上副本不删；失败保留，随草稿重发）
            setAttachmentDraft((list) => list.filter((a) => a.state !== "ready"));
          })
          .catch(() => {
            restoreDraft(submitted); // 恢复原始草稿（不是合成文本，盲审 P3-5 同款）
          });
      };
      // 命令面合成（commands.md §3）：consumed = 纯 action（清草稿）/ 压缩已执行（草稿由
      // onCompact 接管——清空 / 被拒回填，调用方不再动）；send = 合成文本走模型面直发；
      // plain / failed（目录缺席按未命中，P1-3 口径）= 整条当文本发。plain / 压缩支线同步
      // 应用（原提交语义），token 展开异步应用。
      commandFace.settleCompose(submitted, (result) => {
        if (result.kind === "consumed") {
          if (result.draftSettled !== true) clearDraft();
          return;
        }
        sendPrompt(result.kind === "send" ? result.modelText : undefined);
      });
    },
    [
      attachmentDraft,
      clearDraft,
      commandFace,
      ctx,
      defaultPermission,
      draft,
      effort,
      interactionPending,
      model,
      permission,
      restoreDraft,
    ],
  );

  const stop = useCallback((): void => {
    if (ctx.sessionId !== null) void ctx.client.interrupt(ctx.sessionId);
  }, [ctx]);

  return useMemo<ComposerRuntime>(
    () => ({
      sessionId: ctx.sessionId,
      draft,
      setDraft,
      setCaret: commandFace.setCaret,
      focus,
      busy,
      isEmpty: rows.length === 0,
      sendFailed,
      sendErrorText,
      sendNotice,
      model,
      setModel,
      effort,
      setEffort,
      permission: permission ?? defaultPermission,
      setPermission,
      catalog,
      settingsReady,
      submit,
      stop,
      registerInput,
      attachments: attachmentDraft,
      attachmentsUploading,
      addFiles,
      addFolderFiles,
      removeAttachment,
      retryAttachment,
      commandMenu: {
        open: commandFace.menuOpen,
        items: [...commandFace.menuItems],
        highlight: commandFace.highlight,
        moveHighlight: commandFace.moveHighlight,
        acceptHighlighted: commandFace.acceptHighlighted,
        acceptItem: commandFace.acceptItem,
        completeHighlighted: commandFace.completeHighlighted,
        closeMenu: commandFace.closeMenu,
      },
    }),
    [
      ctx.sessionId,
      draft,
      setDraft,
      commandFace,
      focus,
      busy,
      rows.length,
      sendFailed,
      sendErrorText,
      sendNotice,
      model,
      setModel,
      effort,
      setEffort,
      permission,
      defaultPermission,
      setPermission,
      catalog,
      settingsReady,
      submit,
      stop,
      registerInput,
      attachmentDraft,
      attachmentsUploading,
      addFiles,
      addFolderFiles,
      removeAttachment,
      retryAttachment,
    ],
  );
}
