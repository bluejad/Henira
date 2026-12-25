// 输入面（commands.md §3 条 9 四次修订，2026-12-16 项目所有者拍板）：textarea → contenteditable
// 富文本**单层**装饰渲染。`/token` = 文档内真 span（.henira-user-token，形状源 =
// slash-tokens.tokenSpans——与用户行气泡同一函数），选区高亮 / 框选复制 / IME 组合全走浏览器
// 原生；镜像垫层（textarea 透明字 + absolute 垫层）废除——那是结构性两层，框选时浏览器强制
// 画出选中文字 → 叠成两层，token 加粗变宽 → 垫层逐字漂移（本件替换它的动因）。
// **文本模型仍是纯字符串**：草稿/排队/持久化/modelText 合成链零改动；DOM 只在输入时是真源，
// 提交/菜单回填经 ComposerInputFace（types.ts 契约）读写。
// 坑位照抄 [dsh] ui-conversation input/editor（file:line 出处见 commands.md §3 条 9）：
// ① IME 组合期 DOM 零重写（keymap.ts 组合态跳过同构——重写会打断拼音）；② 菜单回填走选区
// insertText，并入浏览器撤销栈（runtime.ts HISTORY_MERGE_TAG 行为层同构；无选区环境回落
// 手拼 + 派发 input）；③ 粘贴只收 text/plain 并剥 U+FFFC / 私用区占位（runtime.ts:41-47
// 同构——占位符伪造会错位 token 坐标）；④ 等值回填短路（runtime.ts:220 同构——外部草稿
// 与 DOM 等值时零 DOM 写入）；⑤ 装饰重建只在 token 布局变化时发生且按偏移恢复光标
// （DecoratorPortals「文本增删不整体重挂」的单层简化版）；⑥ 换行投影（六次修订）：浏览器
// 把换行物化为 <br>/块级包裹，纯 textContent 读不到 → 草稿静默丢行 → 重建物理合并（「token
// 跳行」）——投影层按 DOM 计换行（br=1、块级边界=1），重建统一物化回 \n 文本节点。
// 挂账（50-open）：图片/文件上传、批注、命令 chip 化任一进场时评估整迁 Lexical。

import type { ComposerInputFace } from "@henira/ui-foundation";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { tokenSpans } from "./slash-tokens.js";

const INPUT_MAX_HEIGHT = 160; // ZCode max-h-40（CSS 同值；autoGrow 上限）

/** 粘贴剥除（[dsh] runtime.ts:41-47 同构）：对象替换符 U+FFFC 与私用区——伪造 token 坐标用 */
const PLACEHOLDER_RE = /[\uFFFC\uE000-\uF8FF]/gu;

/** 块级元素标签——投影为换行边界（浏览器编辑 / 富文本拖放会把行物化为 div/p 包裹） */
const BLOCK_TAGS = new Set(["DIV", "P"]);

/** 投影片段：文本节点 / `<br>`（=1 个 `\n`）/ 块级边界（虚拟 `\n`）。
 *  浏览器编辑引擎把换行物化为 `<br>`（execCommand `insertText` 的 `\n` 同）、拖放物化为
 *  块级包裹——纯 textContent 读不到它们 → 换行从草稿里静默丢失 → 下一次装饰重建把行
 *  物理合并、token 按合并后坐标落位（「token 跳行」，六次修订动因）。投影是偏移换算
 *  的唯一底座（[dsh] projection.ts 折算 LineBreakNode/段落 gap 为 `\n` 的单层同构）。 */
interface TextPiece {
  /** 文本节点 / br 元素 / 虚拟边界宿主（= 容器自身） */
  node: Node;
  text: string;
  /** 在投影文本中的起点 */
  start: number;
  isBoundary: boolean;
  /** piece 在 parent.childNodes 的序号（光标落位用） */
  childIndex: number;
}

/** 按投影顺序收集片段 */
function collectPieces(el: HTMLElement): { pieces: TextPiece[]; text: string } {
  const pieces: TextPiece[] = [];
  let text = "";
  const visitChild = (parent: Element, index: number): void => {
    const node = parent.childNodes[index];
    if (node === null) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? "";
      pieces.push({ node, text: t, start: text.length, isBoundary: false, childIndex: index });
      text += t;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const child = node as Element;
    if (child.tagName === "BR") {
      pieces.push({
        node: child,
        text: "\n",
        start: text.length,
        isBoundary: true,
        childIndex: index,
      });
      text += "\n";
      return;
    }
    if (BLOCK_TAGS.has(child.tagName) && text.length > 0) {
      // 块级边界 = 虚拟换行（落位 = 父容器第 childIndex 个子节点处）
      pieces.push({
        node: parent,
        text: "\n",
        start: text.length,
        isBoundary: true,
        childIndex: index,
      });
      text += "\n";
    }
    for (let i = 0; i < child.childNodes.length; i++) visitChild(child, i);
  };
  for (let i = 0; i < el.childNodes.length; i++) visitChild(el, i);
  return { pieces, text };
}

/** 节点投影长（元素锚偏移累加用） */
function projectedLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent?.length ?? 0;
  if (node.nodeType !== Node.ELEMENT_NODE) return 0;
  const child = node as Element;
  if (child.tagName === "BR") return 1;
  let acc = 0;
  const kids = child.childNodes;
  for (let i = 0; i < kids.length; i++) {
    const kid = kids[i]!;
    if (
      i > 0 &&
      acc > 0 &&
      kid.nodeType === Node.ELEMENT_NODE &&
      BLOCK_TAGS.has((kid as Element).tagName)
    ) {
      acc += 1; // 块级边界
    }
    acc += projectedLength(kid);
  }
  return acc;
}

/** DOM 真源纯文本（换行投影：br / 块级边界都计 1 个 \n——草稿字符串与显示逐字对应） */
function nodeText(el: HTMLElement): string {
  return collectPieces(el).text;
}

/** 选区锚点 → 字符串偏移（选区不在场/不在本件内 → null，调用方自行兜底）。
 *  根元素锚点 = 无精确文本光标（空文档占位 / selectNodeContents 折叠态 / jsdom 陈旧锚）
 *  → 折算文末：真浏览器用户选区恒锚在文本节点或行内元素上 */
function caretFromSelection(el: HTMLElement): number | null {
  const sel = window.getSelection();
  if (sel === null || sel.rangeCount === 0 || sel.anchorNode === null) return null;
  if (!el.contains(sel.anchorNode)) return null;
  const text = nodeText(el);
  if (sel.anchorNode === el) return text.length;
  if (sel.anchorNode.nodeType === Node.TEXT_NODE) {
    const { pieces } = collectPieces(el);
    for (const p of pieces) {
      if (!p.isBoundary && p.node === sel.anchorNode) return p.start + sel.anchorOffset;
    }
    return text.length;
  }
  // 元素锚（br / span / 块的父，offset = 子序）：累加前序兄弟投影长
  let acc = 0;
  const kids = (sel.anchorNode as Element).childNodes;
  const n = Math.min(sel.anchorOffset, kids.length);
  for (let i = 0; i < n; i++) {
    const kid = kids[i]!;
    if (
      i > 0 &&
      acc > 0 &&
      kid.nodeType === Node.ELEMENT_NODE &&
      BLOCK_TAGS.has((kid as Element).tagName)
    ) {
      acc += 1;
    }
    acc += projectedLength(kid);
  }
  return acc;
}

/** 字符串偏移 → 光标落位（越界折叠到文末；落在换行边界上 = 行尾/行首） */
function placeCaret(el: HTMLElement, pos: number): void {
  const sel = window.getSelection();
  if (sel === null) return;
  const { pieces, text } = collectPieces(el);
  const target = Math.max(0, Math.min(pos, text.length));
  const range = document.createRange();
  let placed = false;
  if (pieces.length === 0) {
    range.selectNodeContents(el);
  } else {
    for (const p of pieces) {
      const end = p.start + p.text.length;
      if (p.isBoundary) {
        if (target === p.start) {
          range.setStart(p.node, p.childIndex); // 边界前 = 上一行尾
          placed = true;
          break;
        }
        continue; // 边界后 = 下一 piece 的 start，交给它
      }
      if (target >= p.start && target <= end) {
        range.setStart(p.node, target - p.start);
        placed = true;
        break;
      }
    }
    if (!placed) {
      const lastText = [...pieces].reverse().find((p) => !p.isBoundary);
      if (lastText !== undefined) range.setStart(lastText.node, lastText.text.length);
      else range.selectNodeContents(el);
    }
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** 字符串偏移 → 选区区间（replaceRange 真浏览器路径用；落位失败 = false） */
function selectSpan(el: HTMLElement, start: number, end: number): boolean {
  const sel = window.getSelection();
  if (sel === null) return false;
  const { pieces, text } = collectPieces(el);
  const from = Math.max(0, Math.min(start, text.length));
  const to = Math.max(from, Math.min(end, text.length));
  if (pieces.length === 0) {
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  }
  const range = document.createRange();
  let placedFrom = false;
  let placedTo = false;
  for (const p of pieces) {
    const pEnd = p.start + p.text.length;
    if (!placedFrom) {
      if (p.isBoundary) {
        if (from === p.start) {
          range.setStart(p.node, p.childIndex);
          placedFrom = true;
        } else if (from === pEnd) {
          range.setStart(p.node, p.childIndex + 1);
          placedFrom = true;
        }
      } else if (from >= p.start && from <= pEnd) {
        range.setStart(p.node, from - p.start);
        placedFrom = true;
      }
    }
    if (placedFrom && !placedTo) {
      if (p.isBoundary) {
        if (to === p.start) {
          range.setEnd(p.node, p.childIndex);
          placedTo = true;
        } else if (to === pEnd) {
          range.setEnd(p.node, p.childIndex + 1);
          placedTo = true;
        }
      } else if (to >= p.start && to <= pEnd) {
        range.setEnd(p.node, to - p.start);
        placedTo = true;
      }
    }
    if (placedFrom && placedTo) break;
  }
  if (!placedFrom) return false;
  if (!placedTo) range.setEnd(el, el.childNodes.length); // 尾边界兜底：根末尾
  sel.removeAllRanges();
  sel.addRange(range);
  return true;
}

/** 装饰重建：交替 文本节点 / .henira-user-token span（形状源 tokenSpans，与气泡同款） */
function decorate(el: HTMLElement, text: string): void {
  const frag = document.createDocumentFragment();
  let pos = 0;
  for (const span of tokenSpans(text)) {
    if (span.start > pos) frag.append(text.slice(pos, span.start));
    const token = document.createElement("span");
    token.className = "henira-user-token";
    token.textContent = text.slice(span.start, span.end);
    frag.append(token);
    pos = span.end;
  }
  if (pos < text.length) frag.append(text.slice(pos));
  el.replaceChildren(frag);
}

/** 装饰签名（只含 token 布局——纯文本打字不触发重建，撤销栈/光标/组合态零扰动） */
function spansSignature(text: string): string {
  return tokenSpans(text)
    .map((s) => `${s.start}:${s.end}`)
    .join(",");
}

export interface ComposerInputProps {
  /** 草稿字符串（外部真源：会话恢复 / 菜单回填 / 发送清空 / 失败回填都经它落 DOM） */
  readonly draft: string;
  /** 占位文案（三态由调用方算好；:empty::before 渲染） */
  readonly placeholder: string;
  /** 测试锚点（缺省 composer-input；复用方换自己的锚点） */
  readonly testId?: string;
  /** 追加类名（复用方挂自己的锚点/字号档——子会话续聊框等） */
  readonly className?: string;
  /** 读写面登记（composer-state 持有——提交/回填的 DOM 真源口） */
  readonly registerInput: (face: ComposerInputFace | null) => void;
  /** DOM 输入 → 草稿/光标同步（input 与组合结束都走它；调用方 = api.setDraft + api.setCaret） */
  readonly onText: (text: string, caret: number) => void;
  /** 光标移动跟踪（selectionchange；调用方 = api.setCaret——词段触发面依光标解析） */
  readonly onCaret: (caret: number) => void;
  /** 键盘路由（菜单 ↑↓/Enter/Tab/Esc + 提交；在 composer.tsx——本件只补 Shift+Enter 换行） */
  readonly onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
}

export function ComposerInput({
  draft,
  placeholder,
  testId,
  className,
  registerInput,
  onText,
  onCaret,
  onKeyDown,
}: ComposerInputProps): ReactNode {
  const elRef = useRef<HTMLDivElement | null>(null);
  const composingRef = useRef(false); // IME 组合期 DOM 零重写（①）
  const sigRef = useRef<string | null>(null); // 上次装饰签名（等值短路 ④）

  /** 高度自适应（ZCode 行为层：多行增高、上限出滚动条） */
  const autoGrow = useCallback((el: HTMLElement): void => {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_HEIGHT)}px`;
  }, []);

  /** 整稿落 DOM（外部草稿回填：恢复/清空/失败回填/挂载首回填——非撤销路径，允许整树替换） */
  const applyDraftToDom = useCallback(
    (text: string): void => {
      const el = elRef.current;
      if (el === null) return;
      decorate(el, text);
      sigRef.current = spansSignature(text);
      placeCaret(el, text.length);
      autoGrow(el);
    },
    [autoGrow],
  );

  /** 选区处插入文本：真浏览器 execCommand（并入撤销栈、原生派发 input）；回落手拼 + 派发 */
  const insertAtSelection = useCallback(
    (el: HTMLElement, text: string): void => {
      const sel = window.getSelection();
      const usable =
        sel !== null &&
        sel.rangeCount > 0 &&
        sel.anchorNode !== null &&
        el.contains(sel.anchorNode);
      if (usable) {
        try {
          if (document.execCommand("insertText", false, text)) return; // 原生 input 事件已派发
        } catch {
          // jsdom / 非常规环境：无 execCommand——走回落
        }
      }
      const source = nodeText(el);
      const at = usable ? (caretFromSelection(el) ?? source.length) : source.length; // 无选区落文末（③）
      decorate(el, source.slice(0, at) + text + source.slice(at));
      sigRef.current = spansSignature(nodeText(el));
      placeCaret(el, at + text.length);
      autoGrow(el);
      el.dispatchEvent(new Event("input", { bubbles: true })); // 对齐真源同步（React onInput 捕获）
    },
    [autoGrow],
  );

  // 读写面登记（卸载时注销——接管/重挂窗期提交不得摸旧 DOM）
  useEffect(() => {
    const el = elRef.current;
    if (el === null) return;
    const face: ComposerInputFace = {
      el,
      getText: () => nodeText(el),
      getCaret: () => caretFromSelection(el) ?? nodeText(el).length,
      setCaret: (pos) => placeCaret(el, pos),
      replaceRange: (start, end, text) => {
        const source = nodeText(el);
        const from = Math.max(0, Math.min(start, source.length));
        const to = Math.max(from, Math.min(end, source.length));
        if (selectSpan(el, from, to)) {
          try {
            if (document.execCommand("insertText", false, text)) return; // 原生 input 已派发
          } catch {
            // 回落
          }
        }
        decorate(el, source.slice(0, from) + text + source.slice(to));
        sigRef.current = spansSignature(nodeText(el));
        placeCaret(el, from + text.length);
        autoGrow(el);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      },
    };
    registerInput(face);
    return () => registerInput(null);
  }, [registerInput, autoGrow]);

  // 装饰对账（effect 与 compositionEnd 共用）：外部变化 → 整稿落 DOM；等值但 token 布局
  // 变了（打字进出 token 区）→ 定点重建 + 光标按偏移还原。字符串相等即短路——④ 等值回填
  // 零 DOM 写入。IME 组合期整段跳过（①）——重写 DOM 会打断拼音组合。
  const syncDecoration = useCallback((): void => {
    const el = elRef.current;
    if (el === null || composingRef.current) return;
    const text = nodeText(el);
    if (text !== draft) {
      applyDraftToDom(draft);
      return;
    }
    const sig = spansSignature(text);
    if (sig !== sigRef.current) {
      const caret = caretFromSelection(el) ?? text.length;
      decorate(el, text);
      sigRef.current = sig;
      placeCaret(el, caret);
    }
  }, [draft, applyDraftToDom]);

  useEffect(() => {
    syncDecoration();
  });

  // 光标跟踪（selectionchange；不抢焦点外事件——词段触发面只在输入面活跃时跟随）
  useEffect(() => {
    const onSelectionChange = (): void => {
      const el = elRef.current;
      if (el === null || document.activeElement !== el) return;
      const caret = caretFromSelection(el);
      if (caret !== null) onCaret(caret);
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, [onCaret]);

  const handleInput = useCallback((): void => {
    const el = elRef.current;
    if (el === null) return;
    const text = nodeText(el);
    if (text === "") {
      // 浏览器删除全部内容后可能留 <br>（:empty 占位与下次装饰都依赖真空根）
      el.replaceChildren();
    }
    onText(text, caretFromSelection(el) ?? text.length);
    autoGrow(el);
  }, [onText, autoGrow]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>): void => {
      onKeyDown(e); // 菜单路由 + 提交（preventDefault 已设则不再插换行）
      if (e.defaultPrevented || e.key !== "Enter" || !e.shiftKey || e.nativeEvent.isComposing) {
        return;
      }
      // Shift+Enter = 文本换行（模型是字符串，\n 进草稿；原生默认会插 div/br 破坏文本模型）
      e.preventDefault();
      const el = elRef.current;
      if (el !== null) insertAtSelection(el, "\n");
    },
    [onKeyDown, insertAtSelection],
  );

  const handlePaste = useCallback(
    (e: ClipboardEvent<HTMLDivElement>): void => {
      e.preventDefault();
      const text = e.clipboardData.getData("text/plain").replace(PLACEHOLDER_RE, "");
      const el = elRef.current;
      if (text !== "" && el !== null) insertAtSelection(el, text);
    },
    [insertAtSelection],
  );

  return (
    // biome-ignore lint/a11y/useSemanticElements: 行内装饰无对应语义元素（textarea 做不到，正是换底座的原因）
    <div
      ref={elRef}
      className={
        className === undefined ? "henira-composer-input" : `henira-composer-input ${className}`
      }
      // contenteditable textbox：无 HTML 语义元素可替，WAI-ARIA 认可的编辑器例外；显式角色承载 aria-*
      contentEditable
      role="textbox"
      aria-multiline="true"
      aria-placeholder={placeholder}
      data-placeholder={placeholder}
      data-testid={testId ?? "composer-input"}
      tabIndex={0} // contenteditable 本就按 tab 序聚焦；显式 0 供 a11y 静态可判
      onInput={handleInput}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
        const el = elRef.current;
        if (el !== null) {
          const text = nodeText(el);
          onText(text, caretFromSelection(el) ?? text.length);
        }
        syncDecoration(); // 组合结束立即对账（draft 等值时 React 不重渲，effect 不会跑）
      }}
    />
  );
}
