// 命令面（commands.md §3 / D-102 的可复用运行时）：从 composer-state 抽出的三段——
// 命令目录拉取/缓存（缓存键含会话作用域）、菜单状态机（词段触发 / 过滤 / 高亮 / 否决 /
// 段替换回填）、提交侧合成（/compact 特判 → slash token 查表展开 → action 执行 /
// 技能转提示句 / 展示·模型面分离）。主会话（composer-state）与子会话续聊（subagent.tsx
// 续聊输入面）接同一 hook 同一条链；发送终点住调用方——composeForSubmit 只产出意图
//（plain / send / consumed / failed），不触网发送。

import { COMPACT_COMMAND, type CommandInfo, type SkillSummary } from "@henira/protocol";
import type { CommandMenuItem, ComposerInputFace, WebPartContext } from "@henira/ui-foundation";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activeSlashSegment, composeExpandedMessage, parseSlashTokens } from "./slash-tokens.js";

/** 目录快照（client.commands 的命令 + 技能两区数据） */
interface CommandCatalogData {
  commands: CommandInfo[];
  skills: SkillSummary[];
}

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
 *  返回 undefined = 不是压缩命令。（原 composer-state 实现，composer-state 转出口——
 *  index.ts 公共面与既有测试导入不动） */
export function parseCompactCommand(text: string): { instructions?: string } | undefined {
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (match?.[1]?.toLowerCase() !== COMPACT_COMMAND.slice(1)) return undefined;
  const instructions = match[2]?.trim();
  return instructions === undefined || instructions === "" ? {} : { instructions };
}

/** composeForSubmit 的意图产出（发送终点住调用方）：
 *  plain    = 无 slash token（或旧宿主缺 commands）——整条当文本原样发；
 *  send     = 展示/模型面分离（text = 用户原文；modelText = 合成文本，无合成需求时缺省）；
 *  consumed = 纯 action 剔除后无剩余文本 / 压缩命令已交 onCompact 执行——不发送；
 *  failed   = 目录拉取失败——按未命中口径整条当文本发（盲审 P1-3），调用方按 plain 处理。
 *  consumed.draftSettled = true（compact 支线）：onCompact 已接管草稿（清空 / 被拒回填提交
 *  原文）——调用方不要再动草稿，否则清空会覆盖回填（时序竞态实锚 2026-12-16）。 */
export type CommandComposeResult =
  | { kind: "plain" }
  | { kind: "send"; text: string; modelText?: string }
  | { kind: "consumed"; draftSettled?: boolean }
  | { kind: "failed" };

export interface CommandFaceInput {
  ctx: WebPartContext;
  /** 菜单/目录/展开的会话作用域：主会话 = ctx.sessionId；子会话视图传 runId——各自一张
   *  目录表（缓存键含它，切键重置）；client.commands / expandCommand 照传同一作用域 */
  sessionId: string | null;
  /** 父会话 id（子会话视图传 ctx.sessionId；主会话不传）：commands 请求经 `?subagent=`
   *  把父捎上——fork 复制同 runId 到多父时各是各（commands.md §4 整体审查批） */
  parentSessionId?: string | null;
  /** 输入面读写面（composer-state inputRef 同款形状）：回填与「完整名回车」判定的 DOM 真源 */
  inputRef: RefObject<ComposerInputFace | null>;
  /** 草稿（调用方状态真源；face 缺席窗内的兜底回填走 setDraftState） */
  draft: string;
  /** face 缺席兜底路径（composer-state 同款）：纯 state 落草稿（不经 DOM、不经 updateUiState
   *  以外通道——持久化由 persistDraft 显式缝决定，见下） */
  setDraftState(text: string): void;
  /** 兜底回填后的持久化缝（整体审查 P3-5 修法）：主会话传「写 uiState」（行为不变）；
   *  **子会话不传**——子草稿留视图本地，绝不写进父 uiState（face 缺席窄窗的兜底路径
   *  此前顺手 updateUiState 会把子草稿漏进父会话）。缺席 = 只落本地。 */
  persistDraft?(text: string): void;
  /** action 门面。**身份必须稳定（调用方 useMemo）**：内联闭包每渲染新身份 → menuItems
   *  memo 每渲染重算 → 高亮重置 effect 每渲染触发 = 箭头键死锁（2026-12-16 活体实锚，§3.7） */
  actionFace(name: string): (() => void) | undefined;
  /** 提供才认 /compact（D-092）；缺席 = /compact 当普通文本（走 token 查表 / 当消息发）。
   *  **实现须接管草稿**：受理即清空、被拒 / 失败回填 submitted（P3-5 同款：不是合成文本）——
   *  composeForSubmit 对该支线返回 consumed.draftSettled，调用方不再清草稿（清空会覆盖回填）。 */
  onCompact?(instructions: string | undefined, submitted: string): void;
}

export interface CommandFace {
  menuItems: readonly CommandMenuItem[];
  menuOpen: boolean;
  /** Esc / 点外否决本次起手（草稿一字不动——commands.md §3.3；draft 离开 / 起手或切作用域复位） */
  closeMenu(): void;
  highlight: number;
  moveHighlight(delta: number): void;
  /** 选中：prompt 回填 `/名 `、action 立即执行、技能回填提示句；返回 false = 未消费
   *  （完整名回车 → 放行提交） */
  acceptHighlighted(): boolean;
  /** Tab 补全：仅命令行回填 `/名 ` */
  completeHighlighted(): boolean;
  /** 鼠标点选：按传入 item 执行（与 acceptHighlighted 共享执行体） */
  acceptItem(item: CommandMenuItem): void;
  /** 光标同步（词段触发面依光标解析——composer.tsx onCaret / api.setCaret 接线口） */
  setCaret(pos: number): void;
  /** 提交合成（commands.md §3 提交 0–2″）：见 CommandComposeResult。**plain 与 compact 支线
   *  同步返回**（原提交语义：plain 直发 / 压缩清草稿是同步动作，调用方不得强加微任务延迟）；
   *  仅 token 展开真需要查表 await 时才返回 Promise。 */
  composeForSubmit(submitted: string): CommandComposeResult | Promise<CommandComposeResult>;
  /** 提交合成的同步消费器（两处调用方同一形状）：同步结果立即应用，Promise 结果 then 应用 */
  settleCompose(submitted: string, apply: (result: CommandComposeResult) => void): void;
}

export function useCommandFace(input: CommandFaceInput): CommandFace {
  const { ctx, sessionId, inputRef, draft, actionFace, setDraftState } = input;
  // 依赖稳定键（整体审查 P3-2）：宿主每次 render 重建 ctx 对象，整对象进 deps =
  // 每键重拉目录；client 引用是宿主外层闭包（稳定身份）——用它当「宿主能力面」的键
  const client = ctx.client;
  // 回调体取最新输入（dropdown.useDismiss closeRef 同款）：身份稳定、闭包不陈旧
  const latest = useRef(input);
  latest.current = input;

  // 光标位置（commands.md §3.1 三次修订：词段触发面依光标解析——任意位置 `/词段` 可弹）
  const [caret, setCaretState] = useState(0);
  const setCaret = useCallback((pos: number): void => setCaretState(pos), []);

  // ── 命令目录（commands.md §3 / D-102）：作用域激活即预热（提交路径需要表就绪）；
  // 空结果 / 拉取失败不缓存（未装配会话回空表是真话，挂载后重拉——盲审 P2-2）；
  // client.commands 缺席（旧宿主）= 恒 null（菜单不弹、提交按消息发——能力缺席）。
  // 缓存键含 sessionId：主/子会话各自一张表，切键重置（composer-state 单键版多键推广）。──
  const [commandCatalog, setCommandCatalog] = useState<CommandCatalogData | null>(null);
  const cacheRef = useRef<{ key: string | null; data: CommandCatalogData | null }>({
    key: sessionId,
    data: null,
  });
  const inFlightRef = useRef<{ key: string; promise: Promise<void> } | undefined>(undefined);
  // 请求代次（整体审查 P3-1）：同键回切/重拉时旧请求晚到不得覆盖新快照
  const generationRef = useRef(0);
  // 命令起手沿检测（2026-12-22）：每次从无 slash 词段 → 有 的上升沿作废目录缓存重拉。
  // 非空快照此前整段会话缓存不更新——装完插件菜单永远旧表（服务端读者件已刷新也无人
  // 来取，活体实锚）；每次起手一拍 GET 换永远新表（commands.md §3「每次需要时重拉」
  // 的完整体）。切作用域由预热 effect 归零。
  const hadSlashRef = useRef(false);
  const ensureCatalog = useCallback((): Promise<void> => {
    const { ctx: current, sessionId: sid, parentSessionId: parent } = latest.current;
    if (current.client.commands === undefined || sid === null) {
      return Promise.resolve(); // 旧宿主：能力缺席；无作用域：无可拉
    }
    if (cacheRef.current.key === sid && cacheRef.current.data !== null) {
      return Promise.resolve(); // 已有快照（含空表口径）——不缓存空表所以 null 重拉
    }
    const pending = inFlightRef.current;
    if (pending !== undefined && pending.key === sid) return pending.promise;
    cacheRef.current = { key: sid, data: null };
    const generation = ++generationRef.current;
    const promise = current.client
      .commands(sid, ...(parent !== undefined && parent !== null ? [{ parentHint: parent }] : []))
      .then((data) => {
        // 途中切作用域 / 已有更新代次：丢弃，新键自有重拉
        if (cacheRef.current.key !== sid || generationRef.current !== generation) return;
        if (data.partial === true) {
          // 直读兜底残表（技能区待会话装配补齐——整体审查 P1-2）：展示但**不缓存** →
          // 下次 ensure（/ 词段起手或提交）重拉；装配完成后即得两区完整表
          cacheRef.current = { key: sid, data: null };
          setCommandCatalog({ commands: data.commands, skills: data.skills });
          inFlightRef.current = undefined;
          return;
        }
        if (data.commands.length > 0 || data.skills.length > 0) {
          cacheRef.current = { key: sid, data }; // 非空成功快照：缓存
          setCommandCatalog(data);
          return;
        }
        // 空表 = 未装配会话（GET 只读在册不装配，盲审 P1-1）或真无命令——**不缓存**
        //（挂载后服务端即有真表，缓存空表 = 死路，盲审 P2-2）；state 置空表驱动「无匹配」兜底
        cacheRef.current = { key: sid, data: null };
        setCommandCatalog({ commands: [], skills: [] });
        inFlightRef.current = undefined;
      })
      .catch(() => {
        if (cacheRef.current.key !== sid || generationRef.current !== generation) return;
        // 拉取失败同空表口径（盲审 P2-3 转正）：置回 null 允许重拉
        cacheRef.current = { key: sid, data: null };
        setCommandCatalog({ commands: [], skills: [] });
        inFlightRef.current = undefined;
      });
    inFlightRef.current = { key: sid, promise };
    return promise;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: client 进 deps = 宿主能力面变化（换宿主实例）才重置；体内经 latest ref 读取
  useEffect(() => {
    // 预热（盲审 P1-3）：作用域挂载/切换即拉——提交 `/deploy x` 不等菜单开过；切键重置
    generationRef.current += 1; // 旧代次请求作废（整体审查 P3-1）
    cacheRef.current = { key: sessionId, data: null };
    inFlightRef.current = undefined;
    hadSlashRef.current = false; // 起手沿归零（新作用域首敲 `/` 也是上升沿）
    setCommandCatalog(null);
    if (sessionId !== null) void ensureCatalog();
  }, [sessionId, ensureCatalog, client]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: client 进 deps 同上（体内经 latest ref 读取）
  useEffect(() => {
    // `/` 起手时表仍空 → 补拉（commands.md §3「每次需要时重拉」）：预热撞上装配窗口
    //（硬刷新进已有会话，GET 只读在册 → 未装配空表是真话）后，空表态若无出口则
    // 「无匹配命令」永久死路——2026-12-16 活体实锤；提交路径已有对称补拉（composeForSubmit）
    // 词段触发（三次修订）下任意位置的 `/词段` 也要补拉——旧判据只认整稿 `/` 起手；
    // 另：命令起手上升沿（无词段 → 有词段）作废缓存重拉——非空快照此前整段会话缓存
    // 不更新，装完插件菜单永远旧表（2026-12-22 活体实锚），每次起手一拍 GET 换永远新表
    const hasSlash = activeSlashSegment(draft, caret) !== undefined;
    const rising = hasSlash && !hadSlashRef.current;
    hadSlashRef.current = hasSlash;
    if (hasSlash && sessionId !== null && (rising || cacheRef.current.data === null)) {
      if (rising) {
        generationRef.current += 1; // 旧代次作废（整体审查 P3-1 同口径）
        cacheRef.current = { key: sessionId, data: null };
        inFlightRef.current = undefined;
      }
      void ensureCatalog();
    }
  }, [draft, caret, ensureCatalog, sessionId, client]);

  // 菜单态：draft 以 / 开头即候选开启（触发面 = 提交面，盲审 P1-6 收紧）；过滤大小写折叠
  // 匹配 name + description（commands.md §3）。action 过滤（无门面宿主不渲染，P2-5）。
  // actionFace 身份必须稳定（调用方 useMemo）——见 CommandFaceInput.actionFace 注。
  const slashSegment = useMemo(() => activeSlashSegment(draft, caret), [draft, caret]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: draft 进 deps 是原 composer-state 行为（draft 变化即重算出新引用 → 高亮复位 effect 触发回第一行；体内经 slashSegment 间接消费）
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
  // 「草稿不动」——原实现清掉整条草稿 = 用户输入丢失）；draft 离开 / 起手（或切作用域）时复位
  const [menuDismissed, setMenuDismissed] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: draft 变化本身即触发信号（任何输入变化 = 新起手意图，体内零读取——原 composer-state 同款）
  useEffect(() => {
    // 任何输入变化 = 新起手意图（Esc 否决后重新敲命令要能再弹——真浏览器 e2e 实锚：
    // "/dep" Esc 后敲 "/plugin" 菜单不再弹 = 死菜单）；closeMenu 不改 draft 所以否决稳定
    setMenuDismissed(false);
  }, [draft]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId 变化本身即触发信号（切作用域复位否决位，体内零读取——原 composer-state 同款）
  useEffect(() => {
    setMenuDismissed(false);
  }, [sessionId]);
  const menuOpen = slashSegment !== undefined && commandCatalog !== null && !menuDismissed;
  const [highlight, setHighlight] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: menuItems 引用变化本身即触发信号（过滤变化 → 高亮回第一行，体内零读取——原 composer-state 同款）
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
    // 整条草稿 = 用户输入丢失）；草稿保持，菜单不再弹，draft 离开 / 起手或切作用域时复位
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
        face.replaceRange(start, end, replacement); // input 事件回灌草稿/光标（DOM 真源）
        setCaretState(start + replacement.length); // state 光标同步落位（DOM 光标由替换内核准）
        return;
      }
      const next = source.slice(0, start) + replacement + source.slice(end);
      const caretNext = start + replacement.length;
      setDraftState(next);
      latest.current.persistDraft?.(next); // 显式缝：主会话写 uiState；子会话缺席不持久
      setCaretState(caretNext);
    },
    [draft, caret, slashSegment, inputRef, setDraftState],
  );
  /** 按 item 执行选中（鼠标点选走这个——高亮指针属于键盘流，两者共享同一执行体） */
  const acceptItem = useCallback(
    (item: CommandMenuItem): void => {
      // 统一段替换回填（commands.md §3.4 三次修订）：prompt / action / 技能一律 `/名 + 空格`，
      // 只替换光标处词段、两侧文字保留（[dsh] TokenSpan 消费同构）；技能提示句组装移到提交时。
      applySegmentBackfill(`/${item.name} `);
      inputRef.current?.el.focus();
    },
    [applySegmentBackfill, inputRef],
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
  }, [menuItems, highlight, draft, acceptItem, inputRef]);
  const completeHighlighted = useCallback((): boolean => {
    const item = menuItems[highlight];
    if (item === undefined || item.kind !== "command") return false;
    applySegmentBackfill(`/${item.name} `);
    return true;
  }, [menuItems, highlight, applySegmentBackfill]);

  const composeForSubmit = useCallback(
    (submitted: string): CommandComposeResult | Promise<CommandComposeResult> => {
      // 首词 /compact = 手动压缩（D-092）：先于命令表判定（表里没有 compact 也不影响）——
      // 终点（压缩入队）住 onCompact，本面只识别与转交。缺席 onCompact = /compact 当普通文本。
      // 同步段：onCompact 转交与 plain 判定都是同步动作（原提交语义——压缩清草稿 / plain
      // 直发不进微任务），只有 token 展开查表才落 async 段。
      const { onCompact } = latest.current;
      if (onCompact !== undefined) {
        const compact = parseCompactCommand(submitted);
        if (compact !== undefined) {
          onCompact(compact.instructions, submitted);
          return { kind: "consumed", draftSettled: true }; // onCompact 已接管草稿（清 / 被拒回填）
        }
      }
      // 斜杠 token 扫描（commands.md §3 三次修订，触发面同批放宽）：全草稿独立 `/名` token
      // 查命令表/技能表——prompt 内联替换 / action 执行剔除 / 技能转提示句；未识别原样保留。
      // 判定 = 形状 + 查表两步（§3 提交 0）。缓存冷 await 强等待（[dsh] ensureReady 同构，
      // 盲审 P1-3）；目录缺席按未命中口径整条当文本发。旧宿主（缺 expandCommand）= expand
      // 恒 undefined → prompt token 原样（能力缺席口径不变）。
      const { commands: fetchCommands, expandCommand } = ctx.client;
      if (fetchCommands === undefined || parseSlashTokens(submitted).length === 0) {
        return { kind: "plain" };
      }
      return (async (): Promise<CommandComposeResult> => {
        if (sessionId !== null && cacheRef.current.data === null) await ensureCatalog();
        const data = cacheRef.current.key === sessionId ? cacheRef.current.data : null;
        if (data === null || sessionId === null) {
          return { kind: "failed" }; // 目录缺席（拉取失败）：调用方按未命中整条当文本发（P1-3）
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
          return { kind: "consumed" }; // 纯 action 且剔除后无剩余文本：已执行，不发送（§3 提交 action 分支）
        }
        // 展示/模型面分离（commands §3 提交 2″）：text = 用户原文（账本 user 行渲染 +
        // token 高亮），modelText = 合成文本（derive 组装优先）；无合成需求时缺省
        return composed.text === submitted
          ? { kind: "send", text: submitted }
          : { kind: "send", text: submitted, modelText: composed.text };
      })();
    },
    [actionFace, ctx, ensureCatalog, sessionId],
  );
  /** 同步消费器：plain / compact 支线的同步结果立即应用（原提交的同步语义），token 展开
   *  的 Promise 结果 then 应用——调用方同一形状接入，不用各自判分支。 */
  const settleCompose = useCallback(
    (submitted: string, apply: (result: CommandComposeResult) => void): void => {
      const pending = composeForSubmit(submitted);
      if (pending instanceof Promise) void pending.then(apply);
      else apply(pending);
    },
    [composeForSubmit],
  );

  return useMemo<CommandFace>(
    () => ({
      menuItems,
      menuOpen,
      closeMenu,
      highlight,
      moveHighlight,
      acceptHighlighted,
      completeHighlighted,
      acceptItem,
      setCaret,
      composeForSubmit,
      settleCompose,
    }),
    [
      menuItems,
      menuOpen,
      closeMenu,
      highlight,
      moveHighlight,
      acceptHighlighted,
      completeHighlighted,
      acceptItem,
      setCaret,
      composeForSubmit,
      settleCompose,
    ],
  );
}
