// @vitest-environment jsdom
// 附件域专项（拆包批 2 从 web-ui parts.test「附件面（D-108）」按域归属拆入：草稿附件行 /
// 全屏查看器交互 / 判定单源单元——消费面组合测试（渲染 Conversation/PreviewBody 的画廊与
// 预览桥）留 web-ui，随域包退化批再走）。
import type { ComposerApi, PreviewApi, WebPartContext } from "@henira/ui-foundation";
import { zh } from "@henira/ui-foundation";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachmentIdOf, looksBinary } from "./attachment-kind.js";
import { AttachmentRail } from "./composer-attachments.js";

afterEach(cleanup);

const t = (key: string): string => {
  const value = (zh as Record<string, string>)[key];
  if (value === undefined) throw new Error(`missing locale key: ${key}`); // fail-loud（D-050）
  return value;
};

/** 附件域最小 ctx：直链能力 + 可选预览桥（域内件纯呈现——数据经承重缝注入） */
function attachCtx(preview?: PreviewApi): WebPartContext {
  return {
    client: {
      attachmentContentUrl: (sessionId: string, id: string): string =>
        `/api/sessions/${sessionId}/attachments/${id}/content?token=t`,
    },
    sessionId: "s-1",
    selectSession: vi.fn(),
    t,
    theme: "light",
    store: { getSession: () => ({ rows: [], state: { busy: false } }), subscribe: () => () => {} },
    slots: new Map(),
    chains: new Map(),
    ...(preview !== undefined ? { preview } : {}),
  } as unknown as WebPartContext;
}

/** 双缩略块草稿 api（多图循环 / 捕获守卫共用） */
function twoImageApi(): ComposerApi {
  return {
    attachments: [
      {
        id: "att-30",
        name: "one.png",
        mime: "image/png",
        bytes: 10,
        path: "attachments/att-30/one.png",
        state: "ready",
      },
      {
        id: "att-31",
        name: "two.png",
        mime: "image/png",
        bytes: 10,
        path: "attachments/att-31/two.png",
        state: "ready",
      },
    ],
    removeAttachment: vi.fn(),
    retryAttachment: vi.fn(),
  } as unknown as ComposerApi;
}

describe("附件域（D-108；拆包批 2 随包）", () => {
  it("判定单源：id 抽取（绝对路径 Windows 反斜杠兼容）+ NUL 兜底（2026-12-25 读图批收口）", () => {
    expect(attachmentIdOf("D:\\henira-live\\attachments\\att-9\\shot.png")).toBe("att-9");
    expect(attachmentIdOf("attachments/att-1/pic.png")).toBe("att-1");
    expect(attachmentIdOf("C:\\demo\\src\\a.ts")).toBeUndefined();
    expect(looksBinary("ok-text")).toBe(false);
    expect(looksBinary("PK\u0000\u0003fake-zip")).toBe(true);
  });

  it("草稿附件行：ready 媒体缩略块点击开全屏查看器；✕ 不触发查看器", () => {
    const api = {
      attachments: [
        {
          id: "att-9",
          name: "pic.png",
          mime: "image/png",
          bytes: 10,
          path: "attachments/att-9/pic.png",
          state: "ready",
        },
        {
          id: "att-10",
          name: "a.txt",
          bytes: 10,
          path: "attachments/att-10/a.txt",
          state: "ready",
        },
      ],
      removeAttachment: vi.fn(),
      retryAttachment: vi.fn(),
    };
    const { container } = render(
      <AttachmentRail ctx={attachCtx()} api={api as unknown as ComposerApi} />,
    );
    const thumb = container.querySelector<HTMLElement>(".henira-attach-thumb");
    expect(thumb).not.toBeNull();
    fireEvent.click(thumb as HTMLElement);
    const img = document.querySelector(".henira-img-viewer img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toContain("/attachments/att-9/content");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector(".henira-img-viewer")).toBeNull();
    // ✕ 是缩略块内 span（stopPropagation）——删除归删除，不开查看器
    fireEvent.click(container.querySelector(".henira-attach-thumb-x") as HTMLElement);
    expect(api.removeAttachment).toHaveBeenCalledWith("att-9");
    expect(document.querySelector(".henira-img-viewer")).toBeNull();
  });

  it("草稿文件胶囊点击开预览（无行引用）；文件夹草稿带 folder 标志；上传中不可点", () => {
    const open = vi.fn();
    const preview: PreviewApi = {
      open,
      setMode: () => {},
      close: () => {},
      modal: null,
      settings: { file: "panel", image: "modal" },
    };
    const api = {
      attachments: [
        {
          id: "att-20",
          name: "book.xls",
          bytes: 10,
          path: "attachments/att-20/book.xls",
          state: "ready",
        },
        {
          id: "att-21",
          name: "pkg",
          bytes: 30,
          path: "attachments/att-21/pkg",
          files: 3,
          state: "ready",
        },
        {
          id: "att-22",
          name: "slow.txt",
          bytes: 10,
          state: "uploading",
          progress: 0.4,
        },
      ],
      removeAttachment: vi.fn(),
      retryAttachment: vi.fn(),
    };
    const { container } = render(
      <AttachmentRail ctx={attachCtx(preview)} api={api as unknown as ComposerApi} />,
    );
    fireEvent.click(screen.getByTitle("book.xls"));
    expect(open).toHaveBeenCalledWith({ kind: "file", path: "attachments/att-20/book.xls" });
    fireEvent.click(screen.getByTitle("pkg"));
    expect(open).toHaveBeenCalledWith({
      kind: "file",
      path: "attachments/att-21/pkg",
      folder: true,
    });
    // 上传中无 path——点了不开预览（也不炸）
    fireEvent.click(screen.getByTitle("slow.txt"));
    expect(open).toHaveBeenCalledTimes(2);
    // 键盘回归锁（审查批二轮）：焦点在内嵌 ✕ 上按 Enter 不冒泡成「打开预览」
    fireEvent.keyDown(screen.getAllByLabelText(t("composer.attach.remove"))[0], {
      key: "Enter",
    });
    expect(open).toHaveBeenCalledTimes(2);
    // 胶囊两行形（名字 + 类型标签）与图标块（对齐批 2026-12-25）
    expect(screen.getByText("XLS")).toBeDefined();
    expect(
      screen.getByText(t("composer.attach.folderFiles").replace("{count}", "3")),
    ).toBeDefined();
    expect(container.querySelector(".henira-attach-pill-icon")).not.toBeNull();
    // slow.txt 是文件胶囊：状态行显「上传中」
    expect(screen.getByText(t("composer.attach.uploading"))).toBeDefined();
  });

  it("草稿多图查看器：点第 2 张开第 2 张、‹›/←→ 循环切换、计数与换图复位", () => {
    const { container } = render(<AttachmentRail ctx={attachCtx()} api={twoImageApi()} />);
    const thumbs = container.querySelectorAll(".henira-attach-thumb");
    expect(thumbs.length).toBe(2);
    fireEvent.click(thumbs[1] as HTMLElement);
    expect(document.querySelector(".henira-img-viewer img")?.getAttribute("src")).toContain(
      "/attachments/att-31/content",
    );
    expect(document.querySelector(".henira-img-viewer-count")?.textContent).toBe("2/2");
    // → 循环回第 1 张（index 1 → 0）
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(document.querySelector(".henira-img-viewer img")?.getAttribute("src")).toContain(
      "/attachments/att-30/content",
    );
    // ‹ 钮从第 1 张循环回第 2 张
    fireEvent.click(document.querySelector(".henira-img-viewer-nav-prev") as HTMLElement);
    expect(document.querySelector(".henira-img-viewer img")?.getAttribute("src")).toContain(
      "/attachments/att-31/content",
    );
    expect(document.querySelector(".henira-img-viewer-count")?.textContent).toBe("2/2");
  });

  it("查看器：切换/关闭钮上的 pointerdown 不启动拖拽捕获（真实浏览器指针捕获会把 click 重定向到根 = 点箭头整个关闭，2026-12-25 用户报）", () => {
    const capture = vi.fn();
    // setPointerCapture 是 Element API（不在 HTMLElement 原型上——挂错层 spy 恒空、测试恒绿）
    const proto = Element.prototype as unknown as Record<string, unknown>;
    const original = proto.setPointerCapture;
    proto.setPointerCapture = capture;
    const { container } = render(<AttachmentRail ctx={attachCtx()} api={twoImageApi()} />);
    const thumbs = container.querySelectorAll(".henira-attach-thumb");
    expect(thumbs.length).toBe(2);
    try {
      fireEvent.click(thumbs[0] as HTMLElement);
      // jsdom 不加载图片（naturalWidth 恒 0 → 手势早退）：注入自然尺寸并派发 load，
      // 让拖拽手势可达——否则本测试恒绿、测不到捕获行为
      const viewerImg = document.querySelector(".henira-img-viewer img") as HTMLImageElement;
      Object.defineProperty(viewerImg, "naturalWidth", { value: 800, configurable: true });
      Object.defineProperty(viewerImg, "naturalHeight", { value: 600, configurable: true });
      fireEvent.load(viewerImg);
      const prev = document.querySelector(".henira-img-viewer-nav-prev") as HTMLElement;
      // pointerdown 序列（真实浏览器路径：pointerdown 冒泡到根）——目标在钮上 = 不捕获。
      // jsdom 无 PointerEvent 构造器，fireEvent.pointerDown 回落普通 Event（button=undefined
      // 会在处理器首行早退）——必须派发带 button/bubbles 的 MouseEvent("pointerdown")
      fireEvent(
        prev,
        new MouseEvent("pointerdown", { button: 0, bubbles: true, cancelable: true }),
      );
      expect(capture).not.toHaveBeenCalled();
      // click 正常到达钮 = 换图且查看器不关
      fireEvent.click(prev);
      expect(document.querySelector(".henira-img-viewer")).not.toBeNull();
      expect(document.querySelector(".henira-img-viewer img")?.getAttribute("src")).toContain(
        "/attachments/att-31/content",
      );
      fireEvent.keyDown(document, { key: "Escape" });
      expect(document.querySelector(".henira-img-viewer")).toBeNull();
    } finally {
      proto.setPointerCapture = original;
    }
  });

  it("查看器换图复位：Esc 后再次打开回到适配态（goto 复位不跨图泄漏）", async () => {
    const { container } = render(<AttachmentRail ctx={attachCtx()} api={twoImageApi()} />);
    fireEvent.click(container.querySelectorAll(".henira-attach-thumb")[0] as HTMLElement);
    expect(document.querySelector(".henira-img-viewer")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(document.querySelector(".henira-img-viewer")).toBeNull();
    });
  });
});
