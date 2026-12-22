import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { validatorFor } from "@henira/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "./validators.js"; // 事件注册随包导入生效（store 追加需要 validator，service.test.ts 同款）
import { deriveMessages } from "./derive.js";
import { SessionStore } from "./store.js";

// 任务清单事件（D-099 / todo.md §3）：todo/write 基础事件注册 + 账本往返 +
// 派生隔离（todo 不进模型历史）+ 回合打断不自动收口（账本层无任何自动改写）。

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-todo-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const VALID_TODOS = [
  { content: "写 search-index 生成逻辑", status: "completed" },
  { content: "改 app.js 加搜索框", status: "in_progress" },
] as const;

function dir(name: string): string {
  return path.join(root, name);
}

describe("todo/write 基础事件注册（I-11：停用插件后账本照常打开）", () => {
  it("校验器已注册；合法形状通过", () => {
    const validator = validatorFor("todo/write");
    expect(validator).toBeDefined();
    const parsed = validator?.safeParse({ turn: "t-1", step: 1, todos: VALID_TODOS });
    expect(parsed?.success).toBe(true);
  });

  it("拒绝：空清单 / 非法状态 / 空 content / 缺 turn", () => {
    const validator = validatorFor("todo/write");
    if (validator === undefined) throw new Error("todo/write validator not registered");
    expect(validator.safeParse({ turn: "t-1", step: 1, todos: [] }).success).toBe(false);
    expect(
      validator.safeParse({
        turn: "t-1",
        step: 1,
        todos: [{ content: "x", status: "doing" }],
      }).success,
    ).toBe(false);
    expect(
      validator.safeParse({ turn: "t-1", step: 1, todos: [{ content: "", status: "pending" }] })
        .success,
    ).toBe(false);
    expect(validator.safeParse({ step: 1, todos: VALID_TODOS }).success).toBe(false);
  });
});

describe("todo/write 账本往返（todo.md §3：重启重放 / 无独立文件）", () => {
  it("append 带 ignorable 落账；重开重放逐字复原（含 ignorable 标记）", async () => {
    const sessionDir = dir("replay");
    const { store: first } = await SessionStore.create({ dir: sessionDir, cwd: root });
    const written = await first.append({
      type: "todo/write",
      data: { turn: "t-1", step: 1, todos: [...VALID_TODOS] },
      ignorable: true,
    });
    expect(written.ignorable).toBe(true);
    await first.close();

    const reopened = await SessionStore.create({ dir: sessionDir, cwd: root });
    const events = reopened.store.events().filter((event) => event.type === "todo/write");
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual(written); // 逐字复原（含 data 与 ignorable）
    await reopened.store.close();
  });

  it("全量重写 = 最后一条即当前状态；中间的工具事件不影响重放", async () => {
    const sessionDir = dir("lastwins");
    const { store } = await SessionStore.create({ dir: sessionDir, cwd: root });
    await store.append({
      type: "todo/write",
      data: { turn: "t-1", step: 1, todos: [{ content: "旧任务", status: "in_progress" }] },
      ignorable: true,
    });
    await store.append({
      type: "tool/call",
      data: {
        turn: "t-1",
        step: 2,
        callId: "call_1",
        name: "bash",
        arguments: '{"command":"echo hi"}',
      },
    });
    await store.append({
      type: "todo/write",
      data: {
        turn: "t-1",
        step: 3,
        todos: [{ content: "新主线", status: "in_progress" }],
      },
      ignorable: true,
    });
    const todos = store
      .events()
      .filter((event) => event.type === "todo/write")
      .map((event) => (event.data as { todos: unknown }).todos);
    expect(todos).toHaveLength(2);
    expect(todos[todos.length - 1]).toEqual([{ content: "新主线", status: "in_progress" }]);
    await store.close();
  });

  it("回合打断不自动收口：中断补写只动回合收尾，不触碰 todo 事件", async () => {
    const sessionDir = dir("no-autoclose");
    const { store: first } = await SessionStore.create({ dir: sessionDir, cwd: root });
    await first.append({ type: "turn/start", data: { turn: "t-1" } });
    await first.append({
      type: "todo/write",
      data: {
        turn: "t-1",
        step: 1,
        todos: [{ content: "干到一半的活", status: "in_progress" }],
      },
      ignorable: true,
    });
    await first.close(); // 模拟崩溃（turn 未收尾）

    const reopened = await SessionStore.create({ dir: sessionDir, cwd: root });
    expect(reopened.synthesizedInterrupted).toBe(true); // 补了 interrupted 收尾
    const todoEvents = reopened.store
      .events()
      .filter((event) => event.type === "todo/write")
      .map((event) => (event.data as { todos: Array<{ status: string }> }).todos);
    expect(todoEvents).toHaveLength(1);
    expect(todoEvents[0][0].status).toBe("in_progress"); // 原样保留，未被收口
    await reopened.store.close();
  });
});

describe("派生隔离（todo.md §3：todo 不进模型历史）", () => {
  it("deriveMessages 忽略 todo/write（非消息/工具类型）", async () => {
    const sessionDir = dir("derive");
    const { store } = await SessionStore.create({ dir: sessionDir, cwd: root });
    await store.append({
      type: "user/message",
      data: { turn: "t-1", step: 0, content: "开工", source: "send" },
    });
    await store.append({
      type: "todo/write",
      data: { turn: "t-1", step: 1, todos: VALID_TODOS },
      ignorable: true,
    });
    const messages = deriveMessages(store.events());
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("user");
    await store.close();
  });
});
