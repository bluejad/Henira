// 输入座位运行时（R183）：草稿/按次模型绑定/发送失败的唯一真源，产出 ComposerApi 注入
// composer.* 子树（ComposerDock 构造；bar 与四席共用）。状态从 Composer 上移——排队卡
// （composer.dock）与座位件都要读写草稿/焦点，不能再长在 bar 私有 state 里。
// 与 R182 相同：接管期间 bar 保持挂载（display:none），草稿/DOM 态不丢；草稿随会话走
// （D-063：宿主加载好的 uiState 到位后按会话回填一次，此后本地态直跑，输入经 updateUiState
// 交宿主合并防抖落盘）。模型目录重拉三触发：mount / 设置关闭 / 设置内写操作广播。
// D-092：手动压缩只从输入框出去——提交函数识别首词 /compact（与消息同一个 submit，终点换成
// 压缩入队）；宿主 prefill 请求（面板「压缩」/ 横幅「重试」交来的命令）在这里回填草稿，只回填不发送。

import {
  COMPACT_COMMAND,
  COMPACTION_INSTRUCTIONS_MAX,
  type CommandInfo,
  type PermissionMode,
  type ReasoningEffort,
  type Row,
  type SkillSummary,
} from "@henira/protocol";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type {
  CommandMenuItem,
  ComposerApi,
  ComposerInputFace,
  ModelCatalog,
  PrefillRequest,
  SettingsSection,
  WebPartContext,
} from "../types.js";
import { activeSlashSegment, composeExpandedMessage, parseSlashTokens } from "./slash-tokens.js";

const EMPTY_ROWS: readonly Row[] = [];
const EMPTY_CATALOG: ModelCatalog = {};

/** action 命令 → 宿主门面硬表（commands.md §5；v1 仅 /plugin → openSettings("plugins")。
 *  openSettings 挂 WebPartContext 直属（官方 web 宿主 host.ts 组装）；缺席宿主 =
 *  该 action 命令在菜单与查表两处过滤不渲染/不执行——能力协商住客户端投影） */
export function actionCommandFace(ctx: WebPartContext): (name: string) => (() => void) | undefined {
  return (name) => {
    if (name === "plugin" && ctx.openSettings !== undefined) {
      return () => ctx.openSettings?.("plugins");
    }
    return undefined;
  };
}

/** 手动压缩命令（D-092）：去首尾空白后首词为 COMPACT_COMMAND（大小写不敏感），其后为说明
 *  （可空）。只认整条输入的首词——正文里出现的 `/compact` 不是命令，照常当消息发。
 *  返回 undefined = 不是压缩命令。 */
export function parseCompactCommand(text: string): { instructions?: string } | undefined {
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (match?.[1]?.toLowerCase() !== COMPACT_COMMAND.slice(1)) return undefined;
  const instructions = match[2]?.trim();
  return instructions === undefined || instructions === "" ? {} : { instructions };
}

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

  // ── 命令目录（commands.md §3 / D-102）：会话激活即预热（提交路径需要表就绪）；
  // 空结果 / 拉取失败不缓存（未装配会话回空表是真话，挂载后重拉——盲审 P2-2）；
  // client.commands 缺席（旧宿主）= 恒 null（菜单不弹、提交按消息发——能力缺席）。
  // 命名：commandCatalog（catalog 已被模型目录 ModelCatalog 占用，composer.model 席）──
  const [commandCatalog, setCommandCatalog] = useState<{
    commands: CommandInfo[];
    skills: SkillSummary[];
  } | null>(null);
  const commandCatalogRef = useRef<{ commands: CommandInfo[]; skills: SkillSummary[] } | null>(
    null,
  );
  const commandCatalogInFlight = useRef<Promise<void> | undefined>(undefined);
  const ensureCatalog = useCallback((): Promise<void> => {
    const sessionId = ctx.sessionId;
    if (ctx.client.commands === undefined || sessionId === null) {
      return Promise.resolve(); // 旧宿主：能力缺席；无会话：无可拉
    }
    if (commandCatalogRef.current !== null) return Promise.resolve(); // 已有快照（含空表）——不缓存空表所以 null 重拉
    commandCatalogInFlight.current ??= ctx.client
      .commands(sessionId)
      .then((data) => {
        if (data.commands.length > 0 || data.skills.length > 0) {
          commandCatalogRef.current = data; // 非空成功快照：缓存
          setCommandCatalog(data);
          return;
        }
        // 空表 = 未装配会话（GET 只读在册不装配，盲审 P1-1）或真无命令——**不缓存**
        //（挂载后服务端即有真表，缓存空表 = 死路，盲审 P2-2）；state 置空表驱动「无匹配」兜底
        commandCatalogRef.current = null;
        setCommandCatalog({ commands: [], skills: [] });
        commandCatalogInFlight.current = undefined;
      })
      .catch(() => {
        // 拉取失败同空表口径（盲审 P2-3 转正）：ref 置回 null 允许重拉
        commandCatalogRef.current = null;
        setCommandCatalog({ commands: [], skills: [] });
        commandCatalogInFlight.current = undefined;
      });
    return commandCatalogInFlight.current;
  }, [ctx]);
  useEffect(() => {
    // 预热（盲审 P1-3）：会话挂载/切换即拉——提交 `/deploy x` 不等菜单开过
    commandCatalogRef.current = null;
    commandCatalogInFlight.current = undefined;
    setCommandCatalog(null);
    if (ctx.sessionId !== null) void ensureCatalog();
  }, [ctx.sessionId, ensureCatalog, ctx]);

  useEffect(() => {
    // `/` 起手时表仍空 → 补拉（commands.md §3「每次需要时重拉」）：预热撞上装配窗口
    //（硬刷新进已有会话，GET 只读在册 → 未装配空表是真话）后，空表态若无出口则
    // 「无匹配命令」永久死路——2026-12-16 活体实锤；提交路径已有对称补拉（submit 段）
    if (draft.startsWith("/") && ctx.sessionId !== null && commandCatalogRef.current === null) {
      void ensureCatalog();
    }
  }, [draft, ensureCatalog, ctx]);

  // 菜单态：draft 以 / 开头即候选开启（触发面 = 提交面，盲审 P1-6 收紧）；过滤大小写折叠
  // 匹配 name + description（commands.md §3）。action 过滤（无门面宿主不渲染，P2-5）。
  // actionFace 身份必须稳定（useMemo）：内联调用每渲染新闭包 → menuItems memo 每渲染重算
  // → 高亮重置 effect 每渲染触发 = 箭头键死锁在第 0 行（2026-12-16 活体实锚，§3.7）
  const actionFace = useMemo(() => actionCommandFace(ctx), [ctx]);
  // 光标位置（commands.md §3.1 三次修订：词段触发面依光标解析——任意位置 `/词段` 可弹）
  const [caret, setCaret] = useState(0);
  const syncCaret = useCallback((pos: number): void => setCaret(pos), []);
  const slashSegment = useMemo(() => activeSlashSegment(draft, caret), [draft, caret]);
  const menuItems = useMemo<CommandMenuItem[]>(() => {
    const data = commandCatalog;
    if (data === null) return [];
    const query = slashSegment !== undefined ? slashSegment.query : "";
    const q = query.toLowerCase();
    const firstToken = q.split(/\s/)[0] ?? "";
    const items: CommandMenuItem[] = [];
    for (const command of data.commands) {
      if (command.kind === "action" && actionFace(command.name) === undefined) continue;
      if (
        q !== "" &&
        !command.name.toLowerCase().startsWith(firstToken) &&
        !command.description.toLowerCase().includes(q)
      ) {
        continue;
      }
      items.push({
        kind: "command",
        name: command.name,
        description: command.description,
        isAction: command.kind === "action",
        ...(command.argumentHint !== undefined ? { argumentHint: command.argumentHint } : {}),
      });
    }
    for (const skill of data.skills) {
      if (q !== "" && !skill.name.toLowerCase().startsWith(firstToken)) continue;
      const description =
        [...skill.description].length > 500
          ? `${[...skill.description].slice(0, 500).join("")}…`
          : skill.description;
      items.push({ kind: "skill", name: skill.name, description });
    }
    return items;
  }, [commandCatalog, draft, slashSegment, actionFace]);
  // Esc/点外否决位（盲审 P1-2）：closeMenu 只否决本次起手，**草稿一字不动**（设计 §3.3
  // 「草稿不动」——原实现清掉整条草稿 = 用户输入丢失）；draft 离开 / 起手（或切会话）时复位
  const [menuDismissed, setMenuDismissed] = useState(false);
  useEffect(() => {
    // 任何输入变化 = 新起手意图（Esc 否决后重新敲命令要能再弹——真浏览器 e2e 实锚：
    // "/dep" Esc 后敲 "/plugin" 菜单不再弹 = 死菜单）；closeMenu 不改 draft 所以否决稳定
    setMenuDismissed(false);
  }, [draft]);
  useEffect(() => {
    setMenuDismissed(false);
  }, [ctx.sessionId]);
  const menuOpen = slashSegment !== undefined && commandCatalog !== null && !menuDismissed;
  const [highlight, setHighlight] = useState(0);
  useEffect(() => {
    setHighlight(0); // 过滤变化 → 高亮回第一行
  }, [menuItems]);
  const moveHighlight = useCallback(
    (delta: number): void => {
      setHighlight((current) => {
        const count = menuItems.length;
        if (count === 0) return 0;
        return (((current + delta) % count) + count) % count;
      });
    },
    [menuItems],
  );
  const closeMenu = useCallback((): void => {
    // Esc / 点外 = 否决本次起手（commands.md §3.3「草稿不动」——盲审 P1-2：原实现清掉
    // 整条草稿 = 用户输入丢失）；草稿保持，菜单不再弹，draft 离开 / 起手或切会话时复位
    setMenuDismissed(true);
  }, []);
  /** 段替换回填（commands.md §3.4 三次修订）：以 replacement 替换光标处 `/词段`，光标两侧
   *  文字保留（[dsh] TokenSpan 消费同构）；§3 条 9 底座批：经 ComposerInputFace 选区替换
   *  （真浏览器 execCommand 并入撤销栈，回落手拼 + input 派发），草稿/光标由 input 事件回灌。
   *  面缺席兜底（挂载窗）：纯 state 路径照旧。 */
  const applySegmentBackfill = useCallback(
    (replacement: string): void => {
      const face = inputRef.current;
      const source = face?.getText() ?? draft;
      const caretNow = face?.getCaret() ?? caret;
      const seg = activeSlashSegment(source, caretNow) ?? slashSegment;
      const start = seg?.start ?? 0;
      const end = seg?.end ?? source.length;
      if (face !== null) {
        face.replaceRange(start, end, replacement); // input 事件回灌 setDraft/setCaret（DOM 真源）
        setCaret(start + replacement.length); // state 光标同步落位（DOM 光标由替换内核准）
        return;
      }
      const next = source.slice(0, start) + replacement + source.slice(end);
      const caretNext = start + replacement.length;
      setDraftState(next);
      ctx.updateUiState?.({ draft: next });
      setCaret(caretNext);
    },
    [draft, caret, slashSegment, ctx],
  );
  /** 按 item 执行选中（鼠标点选走这个——高亮指针属于键盘流，两者共享同一执行体） */
  const acceptItem = useCallback(
    (item: CommandMenuItem): void => {
      // 统一段替换回填（commands.md §3.4 三次修订）：prompt / action / 技能一律 `/名 + 空格`，
      // 只替换光标处词段、两侧文字保留（[dsh] TokenSpan 消费同构）；技能提示句组装移到提交时。
      applySegmentBackfill(`/${item.name} `);
      inputRef.current?.el.focus();
    },
    [applySegmentBackfill, ctx],
  );
  const acceptHighlighted = useCallback((): boolean => {
    const item = menuItems[highlight];
    if (item === undefined) return false; // 无匹配：Enter 照常提交（走未命中路径）
    if (item.kind === "command") {
      // 完整命令名已敲完（裸名或带参）→ Enter 走提交（prompt 展开直发 / action 立即执行）
      // ——[dsh] argued-enter 与 D-092 /compact 同款；只有部分名（/dep）才回填补全（真浏览器
      // 活体实锚：完整名回车被回填拦下 = 提交丢失）。**草稿读 DOM 实时值**（inputRef）——
      // state 闭包在 fill→Enter 同步派发下过期（活体竞态实锚），DOM 是唯一真源
      const typed = (inputRef.current?.getText() ?? draft).trim().toLowerCase();
      const full = `/${item.name.toLowerCase()}`;
      if (typed === full || typed.startsWith(`${full} `)) return false;
    }
    acceptItem(item);
    return true;
  }, [menuItems, highlight, draft, acceptItem]);
  const completeHighlighted = useCallback((): boolean => {
    const item = menuItems[highlight];
    if (item === undefined || item.kind !== "command") return false;
    applySegmentBackfill(`/${item.name} `);
    return true;
  }, [menuItems, highlight, applySegmentBackfill]);

  const submit = useCallback(
    (text?: string, opts?: { steer?: boolean }): void => {
      // 草稿读 DOM 实时值优先（inputRef）——程序化 fill→submit 同步派发下 state 闭包过期
      //（commands 活体竞态实锚）；正常打字两者恒等
      const submitted = (text ?? inputRef.current?.getText() ?? draft).trim();
      if (submitted === "" || ctx.sessionId === null) return;
      // 接管兜底：未答交互（审批/提问）在位时输入栏虽隐藏，键盘/程序化触发也不得越过
      //（可见态由 ComposerDock 管）。判据来自 answered 过滤结果——乐观已答不再拦
      //（卡已离场、输入栏已回来，拦 = 发送被静默吞掉，审查 P2）
      if (interactionPending) return;
      setSendFailed(false);
      setSendErrorText(undefined);
      setSendNotice(undefined);
      const clearDraft = (): void => {
        setDraftState("");
        ctx.updateUiState?.({ draft: "" }); // 持久层同步清空（否则重启还原出旧草稿）
      };
      const restoreDraft = (message?: string): void => {
        // 失败回填草稿（用户不丢输入）+ 行内可见提示（不静默，R125）；message 缺省回落
        // composer.sendFailed 文案（消息 / 压缩命令同一套）
        setDraftState(submitted);
        ctx.updateUiState?.({ draft: submitted });
        setSendFailed(true);
        setSendErrorText(message);
      };
      // 首词 /compact = 手动压缩（D-092）：与消息同一个提交函数，只是终点换成压缩入队——
      // 仍进同一条队列，忙时照常排队。steer 对压缩无意义，忽略。
      const compact = parseCompactCommand(submitted);
      if (compact !== undefined) {
        if (ctx.client.compact === undefined) {
          restoreDraft(ctx.t("context.compactUnavailable"));
          return;
        }
        const instructions = compact.instructions;
        if (instructions !== undefined && [...instructions].length > COMPACTION_INSTRUCTIONS_MAX) {
          restoreDraft(ctx.t("context.compactTooLong")); // 提交前拦下，不等 REST 400
          return;
        }
        clearDraft();
        void ctx.client
          .compact(ctx.sessionId, instructions)
          .then((result) => {
            if (result.state !== "rejected") return; // 已受理：进度看排队卡 / 压缩行（skipped 走活态）
            restoreDraft(ctx.t(compactRejectKey(result.reason)));
          })
          .catch(() => {
            restoreDraft(ctx.t("context.compactFailed"));
          });
        return;
      }
      // 斜杠 token 扫描（commands.md §3 三次修订，触发面同批放宽）：全草稿独立 `/名` token
      // 查命令表/技能表——prompt 内联替换 / action 执行剔除 / 技能转提示句；未识别原样保留。
      // 判定 = 形状 + 查表两步（§3 提交 0）。缓存冷 await 强等待（[dsh] ensureReady 同构，
      // 盲审 P1-3）；目录缺席按未命中口径整条当文本发。旧宿主（缺 expandCommand）= expand
      // 恒 undefined → prompt token 原样（能力缺席口径不变）。
      const sessionId = ctx.sessionId; // 同步头已判非 null——闭包内收窄（TS）
      const { commands: fetchCommands, expandCommand } = ctx.client;
      if (fetchCommands !== undefined && parseSlashTokens(submitted).length > 0) {
        void (async (): Promise<void> => {
          if (commandCatalogRef.current === null) await ensureCatalog();
          const data = commandCatalogRef.current;
          if (data === null || sessionId === null) {
            // 目录缺席（拉取失败）：按未命中口径整条当文本发（盲审 P1-3 拉取失败口径）
            clearDraft();
            void ctx.client
              .prompt(sessionId, submitted, {
                steer: opts?.steer || undefined,
                modelId: model !== "" ? model : undefined,
                reasoningEffort: effort ?? undefined,
                permissionMode: permission ?? defaultPermission,
              })
              .catch(() => {
                restoreDraft();
              });
            return;
          }
          const composed = await composeExpandedMessage(submitted, {
            commands: data.commands.map((c) => ({ name: c.name, kind: c.kind })),
            skills: data.skills,
            expand: async (name, args) => {
              if (expandCommand === undefined) return undefined;
              try {
                return (await expandCommand(sessionId, name, args)).text;
              } catch {
                return undefined; // 404 / 网络：该 token 按未命中原样保留（§3 提交 0）
              }
            },
            runAction: (name) => {
              const face = actionFace(name);
              if (face === undefined) return false; // 无门面：按未命中（§5 能力协商，盲审 P2-5）
              face();
              return true;
            },
            skillSentence: (name, args) => {
              const base = ctx.t("commandMenu.skillDraft").replace("{name}", name);
              return args === "" ? base : `${base}\n\n${args}`;
            },
          });
          if (composed === null) {
            // 纯 action 且剔除后无剩余文本：动作已执行，不发送（§3 提交 action 分支）
            clearDraft();
            return;
          }
          clearDraft();
          // 展示/模型面分离（commands §3 提交 2″）：text = 用户原文（账本 user 行渲染 +
          // token 高亮），modelText = 合成文本（derive 组装优先）；无合成需求时缺省
          void ctx.client
            .prompt(sessionId, submitted, {
              ...(composed.text !== submitted ? { modelText: composed.text } : {}),
              steer: opts?.steer || undefined,
              modelId: model !== "" ? model : undefined,
              reasoningEffort: effort ?? undefined,
              permissionMode: permission ?? defaultPermission,
            })
            .catch(() => {
              restoreDraft(); // 恢复原始草稿（不是合成文本，盲审 P3-5 同款）
            });
        })();
        return;
      }
      clearDraft();
      void ctx.client
        .prompt(ctx.sessionId, submitted, {
          steer: opts?.steer || undefined, // E1：忙时 Ctrl+Enter = 插话入队（下一 step 边界进场）
          modelId: model !== "" ? model : undefined,
          reasoningEffort: effort ?? undefined,
          // 权限模式按次携带（D-080）：显式记忆 → 设置默认 → ask（fail-closed）
          permissionMode: permission ?? defaultPermission,
        })
        .catch(() => {
          restoreDraft();
        });
    },
    [ctx, draft, model, effort, permission, defaultPermission, interactionPending],
  );

  const stop = useCallback((): void => {
    if (ctx.sessionId !== null) void ctx.client.interrupt(ctx.sessionId);
  }, [ctx]);

  return useMemo<ComposerRuntime>(
    () => ({
      sessionId: ctx.sessionId,
      draft,
      setDraft,
      setCaret: syncCaret,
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
      commandMenu: {
        open: menuOpen,
        items: menuItems,
        highlight,
        moveHighlight,
        acceptHighlighted,
        acceptItem,
        completeHighlighted,
        closeMenu,
      },
    }),
    [
      ctx.sessionId,
      draft,
      setDraft,
      syncCaret,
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
      menuOpen,
      menuItems,
      highlight,
      moveHighlight,
      acceptHighlighted,
      acceptItem,
      completeHighlighted,
      closeMenu,
    ],
  );
}
