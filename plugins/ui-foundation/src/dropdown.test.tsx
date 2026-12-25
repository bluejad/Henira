// @vitest-environment jsdom
// 底座下拉基件专项（拆包批 1 从 web-ui parts.test「统一下拉基础件」拆入——HeniraSelect
// 组件行为跟包走；消费面测试（QueuePanel/ModelSelect）留 web-ui）。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HeniraSelect } from "./dropdown.js";

afterEach(cleanup);

describe("统一下拉基础件（基础件批 2026-11-20；拆包批 1 随包）", () => {
  const opts = [
    { value: "off", label: "关" },
    { value: "low", label: "低" },
    { value: "high", label: "高" },
    { value: "max", label: "最高" },
  ];

  it("键盘：关闭态 ↓ 开面板；End/↑/Home 移动活动项（data-active）；Enter 选中收面板", () => {
    const onChange = vi.fn();
    render(<HeniraSelect value="off" options={opts} onChange={onChange} ariaLabel="档位" />);
    const trigger = screen.getByRole("button", { name: "档位" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" }); // 关闭态 ↓ = 开面板（活动项=当前值）
    const active = () => document.querySelector("[role='option'][data-kbd='true']");
    expect(active()?.textContent).toBe("关");
    fireEvent.keyDown(trigger, { key: "End" });
    expect(active()?.textContent).toBe("最高");
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(active()?.textContent).toBe("高");
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("high");
    expect(screen.queryByRole("listbox", { name: "档位" })).toBeNull();
  });

  it("Esc 收（焦点归还触发钮）+ 外点收（useDismiss 统一出口）", () => {
    const onChange = vi.fn();
    render(<HeniraSelect value="off" options={opts} onChange={onChange} ariaLabel="档位" />);
    const trigger = screen.getByRole("button", { name: "档位" });
    fireEvent.click(trigger);
    expect(screen.getByRole("listbox", { name: "档位" })).not.toBeNull();
    fireEvent.keyDown(trigger, { key: "Escape" }); // capture 到 document 监听
    expect(screen.queryByRole("listbox", { name: "档位" })).toBeNull();
    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body); // 面板外按下
    expect(screen.queryByRole("listbox", { name: "档位" })).toBeNull();
  });

  it("Esc 只收最上层：弹层在 capture 止住，外层 document 监听不触发（设置弹窗不连关）", () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    try {
      render(<HeniraSelect value="off" options={opts} onChange={vi.fn()} ariaLabel="档位" />);
      const trigger = screen.getByRole("button", { name: "档位" });
      fireEvent.click(trigger);
      expect(screen.getByRole("listbox", { name: "档位" })).not.toBeNull();
      fireEvent.keyDown(trigger, { key: "Escape" });
      expect(screen.queryByRole("listbox", { name: "档位" })).toBeNull();
      expect(outer).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", outer);
    }
  });

  it("弹向：auto 在 jsdom（rect 全 0）判向下；direction=up 钉死向上", () => {
    render(<HeniraSelect value="off" options={opts} onChange={vi.fn()} ariaLabel="档位" />);
    fireEvent.click(screen.getByRole("button", { name: "档位" }));
    expect(document.querySelector(".henira-select-pop")?.getAttribute("data-direction")).toBe(
      "down",
    );
    cleanup();
    render(
      <HeniraSelect
        value="off"
        options={opts}
        onChange={vi.fn()}
        ariaLabel="档位"
        direction="up"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "档位" }));
    expect(document.querySelector(".henira-select-pop")?.getAttribute("data-direction")).toBe("up");
  });
});
