// @vitest-environment jsdom
// markdown 渲染测试（M4 批 A 提交 2）：markdownNode 的行为矩阵——标题/代码块/GFM 表格/
// 链接/内联图渲染；raw HTML 不渲染（消毒默认）；未闭合围栏=代码块（settled grammar
// is the streaming one）；根容器 .henira-md（样式挂点，嵌入方零依赖）。

import type {
  ReplyFencePart,
  ReplyFenceProps,
  SlotPart,
  WebPartContext,
} from "@henira/ui-foundation";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { markdownChildren, markdownNode, tokenizeCode } from "./markdown.js";

afterEach(cleanup);

describe("markdownNode（host.renderMarkdown 实现体）", () => {
  it("根容器 .henira-md；标题分级渲染", () => {
    const { container } = render(markdownNode("# 大标题\n\n## 小标题"));
    expect(container.querySelector(".henira-md")).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("大标题");
    expect(container.querySelector("h2")?.textContent).toBe("小标题");
  });

  it("闭合代码围栏 → pre>code，语言类落在 code 上", () => {
    const { container } = render(markdownNode("```js\nconsole.log(1);\n```"));
    expect(container.querySelector("pre code")).not.toBeNull();
  });

  it("预装语言代码块 shiki 高亮（伪文件名头部条 + token 着色 span 异步在场——语言包懒加载后 swap）", async () => {
    const { container } = render(markdownNode("```python\ndef f():\n    return 1\n```"));
    expect(container.querySelector(".henira-code")).not.toBeNull();
    expect(container.querySelector(".henira-code-lang")?.textContent).toBe("python");
    expect(container.querySelector(".henira-code-filename")?.textContent).toBe("python");
    await waitFor(() => expect(container.querySelector("code span[style]")).not.toBeNull());
  });

  it("换行切换钮：默认不换行（data-code-wrap=false），点击折行再切回（E4——每块独立 state）", () => {
    const { container } = render(markdownNode("```js\nconst x = 1;\n```"));
    const block = container.querySelector(".henira-code");
    expect(block?.getAttribute("data-code-wrap")).toBe("false");
    const btn = container.querySelector<HTMLButtonElement>(".henira-code-wrap");
    expect(btn?.getAttribute("aria-pressed")).toBe("false");
    if (btn === null) throw new Error("wrap button missing");
    fireEvent.click(btn);
    expect(block?.getAttribute("data-code-wrap")).toBe("true");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(btn);
    expect(block?.getAttribute("data-code-wrap")).toBe("false");
  });

  it("表外语言降纯文本不炸（懒加载登记表外静默保持无高亮）", async () => {
    const { container } = render(markdownNode("```nosuchlang\nhello\n```"));
    expect(container.querySelector(".henira-code-lang")?.textContent).toBe("nosuchlang");
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector("code span[style]")).toBeNull();
    expect(container.querySelector("pre code")?.textContent).toContain("hello");
  });

  it("streaming 标志抑制代码高亮（增量臂经 markdownChildren 消费的活机制；markdownNode 生产入口恒 settled——审查 P3-1）", () => {
    const { container } = render(markdownChildren("```python\nprint(1)\n```", { streaming: true }));
    expect(container.querySelector(".henira-code-lang")?.textContent).toBe("python");
    expect(container.querySelector("code span[style]")).toBeNull();
    expect(container.querySelector("pre code")?.textContent).toContain("print(1)");
  });

  it("未闭合围栏 = 代码块渲染（settled 臂语法容错——settled grammar is the streaming one；流式臂同语义另有增量臂层覆盖）", () => {
    const { container } = render(markdownNode("先说话\n\n```js\nconsole.log(1);"));
    expect(container.querySelector("pre code")).not.toBeNull();
    expect(container.querySelector("p")?.textContent).toBe("先说话");
  });

  it("GFM 表格渲染（表头/行），<4 列填满消息列（tableFill）", () => {
    const { container } = render(markdownNode("| a | b |\n|---|---|\n| 1 | 2 |"));
    const table = container.querySelector("table");
    expect(table).not.toBeNull();
    expect(table?.classList.contains("henira-table-fill")).toBe(true);
    expect(container.querySelectorAll("th")).toHaveLength(2);
    expect(container.querySelectorAll("td")).toHaveLength(2);
  });

  it("宽表专组件（E4）：≥4 列进横滚容器（tabIndex + hover 显横滚的 overflow 切换本体）", () => {
    const { container } = render(
      markdownNode("| a | b | c | d |\n|---|---|---|---|\n| 1 | 2 | 3 | 4 |"),
    );
    const scroll = container.querySelector(".henira-table-scroll");
    expect(scroll).not.toBeNull();
    expect(scroll?.getAttribute("tabindex")).toBe("0");
    expect(scroll?.querySelector("table")).not.toBeNull();
    expect(container.querySelector(".henira-table-fill")).toBeNull();
  });

  it("链接与内联图渲染", () => {
    const { container } = render(markdownNode("[文档](https://henira.dev) 与 ![图](x.png)"));
    expect(container.querySelector("a")?.getAttribute("href")).toBe("https://henira.dev");
    expect(container.querySelector("img")?.getAttribute("src")).toBe("x.png");
  });

  it("onImageClick（R188）：图片包成按钮，点击回调收到 src/alt", () => {
    const clicks: Array<{ src: string; alt?: string }> = [];
    const { container } = render(
      markdownNode("![图](x.png)", { onImageClick: (image) => clicks.push(image) }),
    );
    const button = container.querySelector("button.henira-md-image");
    expect(button).not.toBeNull();
    fireEvent.click(button as HTMLElement);
    expect(clicks).toEqual([{ src: "x.png", alt: "图" }]);
  });

  it("tokenizeCode（R188 差异高亮）：逐行 token；未知语言降 undefined", async () => {
    const lines = await tokenizeCode("const x = 1;", "typescript");
    expect(lines?.[0]?.map((t) => t.content).join("")).toBe("const x = 1;");
    expect(await tokenizeCode("x", "nosuchlang")).toBeUndefined();
  });

  it("外链新标签打开；相对链接不把宿主应用导航走（R177）", () => {
    const { container } = render(
      markdownNode("[外链](https://henira.dev) [相对](docs/a.md) [锚点](#top)"),
    );
    const links = [...container.querySelectorAll("a")];
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(links[0]?.getAttribute("rel")).toContain("noopener");
    expect(links[1]?.getAttribute("target")).toBeNull();
    const relative = new MouseEvent("click", { bubbles: true, cancelable: true });
    links[1]?.dispatchEvent(relative);
    expect(relative.defaultPrevented).toBe(true); // 相对链接禁止整页导航
    const anchor = new MouseEvent("click", { bubbles: true, cancelable: true });
    links[2]?.dispatchEvent(anchor);
    expect(anchor.defaultPrevented).toBe(false); // 锚点保留（页内定位）
  });

  it("GFM 任务列表：勾选框只读且主题化（R177）", () => {
    const { container } = render(markdownNode("- [x] 已完成\n- [ ] 待办"));
    const boxes = [...container.querySelectorAll("input[type=checkbox]")];
    expect(boxes).toHaveLength(2);
    expect(boxes[0]?.hasAttribute("disabled")).toBe(true);
    expect(boxes[0]?.className).toContain("henira-task-checkbox");
    expect(boxes[0]?.hasAttribute("checked")).toBe(true);
    expect(boxes[1]?.hasAttribute("checked")).toBe(false);
  });

  it("raw HTML 不渲染（消毒默认）——img/script 标签不出现", () => {
    const { container } = render(
      markdownNode('<img src=x onerror="alert(1)">\n\n<script>1</script>'),
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
  });

  it("删除线（GFM）", () => {
    const { container } = render(markdownNode("~~旧的~~"));
    expect(container.querySelector("del")?.textContent).toBe("旧的");
  });
});

/** 测试用认领件（模块级：避免 lint noComponentHookFactories 把内联箭头当组件工厂） */
function ReplaceClaim(props: ReplyFenceProps) {
  return createElement("div", {
    "data-fence-claimed": props.lang,
    "data-fence-code": props.code,
    "data-fence-meta": props.meta,
    "data-fence-streaming": String(props.streaming === true),
    "data-fence-session": props.ctx.sessionId ?? "",
  });
}

function WrapClaim(props: ReplyFenceProps) {
  return createElement("div", { "data-fence-claimed": "wrap" }, props.children);
}

function ThrowingClaim(_props: ReplyFenceProps): ReactNode {
  throw new Error("claimant boom");
}

describe("ui.reply-fence 分发（D-110：CodeBlock 按语言词认领）", () => {
  const partsWith = (lang: string, part: ReplyFencePart) =>
    new Map<string, readonly SlotPart[]>([[`ui.reply-fence.${lang}`, [part]]]);
  const stubCtx = {
    client: {} as never,
    sessionId: "s-fence-test",
    t: (key: string) => key,
  } as unknown as WebPartContext;
  const optsWith = (lang: string, part: ReplyFencePart, extra?: { streaming?: boolean }) => ({
    parts: partsWith(lang, part),
    ctx: stubCtx,
    ...extra,
  });

  it("认领生效（整块顶替）：mermaid 块交认领件，默认代码块不渲染；props 全对（含 ctx.sessionId）", () => {
    const { container } = render(
      markdownNode("```mermaid\ngraph TD; A-->B\n```", optsWith("mermaid", ReplaceClaim)),
    );
    const claimed = container.querySelector("[data-fence-claimed]");
    expect(claimed?.getAttribute("data-fence-claimed")).toBe("mermaid");
    expect(claimed?.getAttribute("data-fence-code")).toBe("graph TD; A-->B");
    expect(claimed?.getAttribute("data-fence-meta")).toBe("");
    expect(claimed?.getAttribute("data-fence-streaming")).toBe("false");
    expect(claimed?.getAttribute("data-fence-session")).toBe("s-fence-test");
    expect(container.querySelector(".henira-code")).toBeNull();
  });

  it("包层：认领件渲染 children = 官方代码块还在", () => {
    const { container } = render(markdownNode("```json\n{}\n```", optsWith("json", WrapClaim)));
    expect(container.querySelector("[data-fence-claimed]")).not.toBeNull();
    expect(container.querySelector(".henira-code")).not.toBeNull();
  });

  it("未认领语言零影响：默认代码块照画", () => {
    const { container } = render(
      markdownNode("```python\nprint(1)\n```", optsWith("mermaid", ReplaceClaim)),
    );
    expect(container.querySelector(".henira-code")).not.toBeNull();
    expect(container.querySelector("[data-fence-claimed]")).toBeNull();
  });

  it("ctx 缺席（嵌入方/测试/首帧前）= 认领不生效回落官方块", () => {
    const { container } = render(
      markdownNode("```mermaid\ngraph TD\n```", { parts: partsWith("mermaid", ReplaceClaim) }),
    );
    expect(container.querySelector(".henira-code")).not.toBeNull();
    expect(container.querySelector("[data-fence-claimed]")).toBeNull();
  });

  it("认领键 = 语言词小写原文，不做高亮别名折叠（js ≠ javascript 键）", () => {
    const { container } = render(markdownNode("```js\n1\n```", optsWith("js", ReplaceClaim)));
    expect(container.querySelector("[data-fence-claimed='js']")).not.toBeNull();
    const alias = render(markdownNode("```js\n1\n```", optsWith("javascript", ReplaceClaim)));
    expect(alias.container.querySelector("[data-fence-claimed]")).toBeNull();
    expect(alias.container.querySelector(".henira-code")).not.toBeNull();
    alias.unmount();
  });

  it("meta 透传：信息串尾巴（语言词后的部分）进认领件 props", () => {
    const { container } = render(
      markdownNode("```mermaid title=login flow\ngraph TD; A-->B\n```", {
        ...optsWith("mermaid", ReplaceClaim),
      }),
    );
    expect(container.querySelector("[data-fence-meta]")?.getAttribute("data-fence-meta")).toBe(
      "title=login flow",
    );
  });

  it("streaming 传参：认领件拿到 streaming=true", () => {
    const { container } = render(
      markdownNode(
        "```mermaid\ngraph TD\n```",
        optsWith("mermaid", ReplaceClaim, { streaming: true }),
      ),
    );
    expect(container.querySelector("[data-fence-streaming='true']")).not.toBeNull();
  });

  it("认领件抛错 = SlotBoundary 隔离，回落官方代码块（不拖崩整条消息）", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(
      markdownNode("```mermaid\ngraph TD\n```", optsWith("mermaid", ThrowingClaim)),
    );
    expect(container.querySelector(".henira-code")).not.toBeNull();
    expect(container.querySelector("[data-fence-claimed]")).toBeNull();
    warn.mockRestore();
  });
});
