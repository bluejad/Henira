// 斜杠 token 解析纯函数（commands.md §3 三次修订）：输入框 `/` 词段触发 + 提交 token 扫描。
// 形状规则直译 [dsh] ui-input-trigger detect.ts boundaryOk（词边界 + `//` 与 `:/` URL 豁免）；
// 查表判定住调用方（composer-state 持命令/技能两区目录）——本模块零依赖、零 React/DOM。

export interface SlashSegment {
  /** 词段起点（`/` 的下标）。 */
  readonly start: number;
  /** 词段终点（= 光标位）。 */
  readonly end: number;
  /** `/` 之后、光标之前的过滤词（原样大小写；折叠住调用方）。 */
  readonly query: string;
}

const WHITESPACE = /\s/u;

/**
 * 光标处的活 `/` 词段（commands.md §3.1）。词段 = 光标向前到最近空白之间的连续非空白段，
 * 以 `/` 开头；词首边界 = 行首或空白（[dsh] boundaryOk：词字符后不开）。URL 豁免同
 * [dsh]：`//` 双斜杠不开、`:/`（scheme 分隔，`https:/…`）不开——`/` 保持普通字符。
 * @param draft - 整条草稿。
 * @param caret - 光标偏移。
 */
export function activeSlashSegment(draft: string, caret: number): SlashSegment | undefined {
  if (caret <= 0 || caret > draft.length) return undefined;
  let i = caret - 1;
  while (i >= 0 && !WHITESPACE.test(draft[i]!)) i--;
  const start = i + 1;
  const word = draft.slice(start, caret);
  if (!word.startsWith("/")) return undefined;
  if (word.startsWith("//")) return undefined;
  if (i >= 0 && draft[i] === ":" && i - 1 >= 0 && !WHITESPACE.test(draft[i - 1]!)) return undefined;
  return { start, end: caret, query: word.slice(1) };
}

export interface SlashToken {
  /** token 起点（`/` 的下标）。 */
  readonly start: number;
  /** 名字终点（参数段起点）。 */
  readonly nameEnd: number;
  /** 小写折叠后的名字。 */
  readonly name: string;
  /** 参数段终点（= 下一个 token 起点或串尾；定位住 composeExpandedMessage）。 */
  argsEnd: number;
}

export interface TokenSpanRange {
  /** token 起点（`/` 的下标）。 */
  readonly start: number;
  /** token 终点（名字段末；不含参数段）。 */
  readonly end: number;
}

/**
 * 全草稿 token 染色段（commands.md §3 条 9 四次修订）：parseSlashTokens 同一正则的纯位置
 * 投影——输入面装饰（composer-input）与用户行气泡（rows.renderUserText）共用本函数，
 * 形状规则单一来源，杜绝「输入框」与「气泡」染色口径漂移。**只定位形状，不查表**——
 * 视觉层误染无害，识别以提交查表为准（rows.tsx 同款口径）。
 */
export function tokenSpans(text: string): TokenSpanRange[] {
  const spans: TokenSpanRange[] = [];
  for (const m of text.matchAll(TOKEN_PATTERN)) {
    const slash = (m.index ?? 0) + m[1]!.length;
    spans.push({ start: slash, end: slash + m[2]!.length });
  }
  return spans;
}

const TOKEN_PATTERN = /(^|[\s])(\/[A-Za-z0-9][A-Za-z0-9-]*)/gu;

/**
 * 全草稿命令 token 扫描（commands.md §3 提交 0）：独立 `/名` token——前边界 = 行首或空白，
 * 名字 = `/` 后字母/数字开头、字母数字连字符（`/etc/hosts` 的 `/hosts` 前是词字符，不产生
 * 第二个 token）。只定位形状，**查表判定住调用方**；args 段先统一置为「到串尾」，
 * composeExpandedMessage 按命中序列收紧到「下一个命中 token 起点」（链式参数归属）。
 */
export function parseSlashTokens(text: string): SlashToken[] {
  const tokens: SlashToken[] = [];
  for (const m of text.matchAll(TOKEN_PATTERN)) {
    const slash = (m.index ?? 0) + m[1]!.length;
    tokens.push({
      start: slash,
      nameEnd: slash + m[2]!.length,
      name: m[2]!.slice(1).toLowerCase(),
      argsEnd: text.length,
    });
  }
  for (let i = 0; i < tokens.length; i++) {
    tokens[i]!.argsEnd = i + 1 < tokens.length ? tokens[i + 1]!.start : text.length;
  }
  return tokens;
}

export interface ComposeDeps {
  /** 命令表（含 kind）；查表判定真源。 */
  commands: readonly { name: string; kind: "prompt" | "action" }[];
  /** 技能表（名字集合判定）。 */
  skills: readonly { name: string }[];
  /** prompt 命令展开（REST expand；undefined = 服务端未命中 → token 原样保留）。 */
  expand: (name: string, args: string) => Promise<string | undefined>;
  /** action 执行（openSettings 门面）；返回 false = 门面缺席（该 token 按未命中保留原样）。 */
  runAction: (name: string) => boolean;
  /** 技能提示句组装（locale 住调用方）。 */
  skillSentence: (name: string, args: string) => string;
}

/**
 * 提交编排（commands.md §3 提交 0–2′）：逐 token 查表 → prompt 展开内联替换 / action 执行
 * 并剔除 / 技能转提示句内联替换 → 合成整条消息。同一命令名只展开第一个；未识别 token 原样
 * 保留。返回 null = 全部 token 都是 action 且剔除后无剩余文本（不发送，action 已执行）。
 */
export async function composeExpandedMessage(
  text: string,
  deps: ComposeDeps,
): Promise<{ text: string; actions: readonly string[] } | null> {
  const tokens = parseSlashTokens(text);
  if (tokens.length === 0) return { text, actions: [] };
  const commandNames = new Map(deps.commands.map((c) => [c.name.toLowerCase(), c.kind] as const));
  const skillNames = new Set(deps.skills.map((s) => s.name.toLowerCase()));
  const seen = new Set<string>();
  const actions: string[] = [];
  // 命中 token 的 args 上界 = 下一个「命中」token 的起点（链式参数归属，未命中 token 的
  // 文字归上一命中 token 的参数段——文档口径）。
  const hits = tokens.filter((t) => commandNames.has(t.name) || skillNames.has(t.name));
  for (let i = 0; i < hits.length; i++) {
    const token = hits[i]!;
    if (seen.has(token.name)) continue;
    seen.add(token.name);
    token.argsEnd = i + 1 < hits.length ? hits[i + 1]!.start : text.length;
  }
  // 从后往前替换，避免位置偏移；同一命令名只展开第一次出现（后续同名 token 原样保留）。
  let composed = text;
  for (let i = hits.length - 1; i >= 0; i--) {
    const token = hits[i]!;
    if (hits.findIndex((t) => t.name === token.name) !== i) continue;
    const kind = commandNames.get(token.name);
    if (kind === "action") {
      // action 无参数语义：只剔除 token 本身，其后的文字是用户句子的一部分，保留；
      // 门面缺席（返回 false）= 按未命中处理，token 原样保留当文字（§5 能力协商）
      if (!deps.runAction(token.name)) continue;
      actions.push(token.name);
      composed = composed.slice(0, token.start) + composed.slice(token.nameEnd);
      continue;
    }
    const args = composed.slice(token.nameEnd, token.argsEnd).trim();
    let replacement: string;
    if (kind === "prompt") {
      const expanded = await deps.expand(token.name, args);
      if (expanded === undefined) continue; // 服务端未命中：原样保留
      replacement = expanded;
    } else {
      replacement = deps.skillSentence(token.name, args);
    }
    // 参数段吃掉的尾随空白以一个分隔空格归还（合成末尾统一 trim 兜底）
    composed = composed.slice(0, token.start) + replacement + " " + composed.slice(token.argsEnd);
  }
  const trimmed = composed.trim();
  if (trimmed === "") return actions.length > 0 ? null : { text: composed, actions };
  return { text: trimmed, actions };
}
