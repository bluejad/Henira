import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionEvent } from "@henira/protocol";
import { createSession, type SessionHandle, seedForkLedger } from "./index.js";

// fork / replay 语义（session.md §6）：前缀复制、半回合补 forked 收尾、整目录随走、
// 复制而非引用（源不动）、复制后互不影响。

let root: string;
const open: SessionHandle[] = [];

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-fork-"));
});

afterEach(async () => {
  for (const handle of open.splice(0)) await handle.close();
  await fs.rm(root, { recursive: true, force: true });
});

async function openSession(id: string): Promise<SessionHandle> {
  const handle = await createSession({ dir: path.join(root, id), cwd: root, id });
  open.push(handle);
  return handle;
}

const user = (t: string, content: string) => ({
  type: "user/message",
  data: { turn: t, step: 0, content, source: "user" },
});
const turnStart = (t: string) => ({ type: "turn/start", data: { turn: t } });
const turnEnd = (t: string, reason = "completed") => ({
  type: "turn/end",
  data: { turn: t, reason },
});

describe("fork", () => {
  it("全量复制：新 header 指源、事件逐字复制（seq/time 不变）、整目录随走、源不动", async () => {
    const s = await openSession("src");
    await s.append(turnStart("t1"));
    await s.append(user("t1", "hello"));
    await s.append(turnEnd("t1"));
    await fs.writeFile(path.join(s.directory, "attachments-x.bin"), "data"); // 目录内附件

    const child = await s.fork();
    open.push(child);
    expect(child.header().parentSession).toBe("src");
    expect(child.header().id).not.toBe("src");
    expect(child.header().cwd).toBe(root);
    expect(child.events().map((e) => JSON.stringify(e))).toEqual(
      s.events().map((e) => JSON.stringify(e)),
    );
    await expect(
      fs.readFile(path.join(child.directory, "attachments-x.bin"), "utf8"),
    ).resolves.toBe("data");
    expect(s.events()).toHaveLength(3); // 源不动
    const sourceLog = await fs.readFile(path.join(s.directory, "session.v1.jsonl"), "utf8");
    expect(sourceLog.split("\n").filter((l) => l.trim().length > 0)).toHaveLength(4); // header + 3
  });

  it("半回合切点：为复制出的前缀补写 turn/end{forked}，源会话不写", async () => {
    const s = await openSession("half");
    await s.append(turnStart("t1"));
    await s.append(user("t1", "hi")); // 回合开着，没有收尾
    const child = await s.fork();
    open.push(child);
    const last = child.events()[child.events().length - 1];
    expect(last.type).toBe("turn/end");
    expect((last.data as { reason: string }).reason).toBe("forked");
    expect(last.seq).toBe(3);
    expect(s.events()).toHaveLength(2); // 源不补写
  });

  it("半回合切点：开回合内无结果的 tool/call 先补合成 tool/result，再补 forked 收尾（D-085）", async () => {
    const s = await openSession("half-tool");
    await s.append(turnStart("t1"));
    await s.append(user("t1", "hi"));
    await s.append({ type: "step/start", data: { turn: "t1", step: 1 } });
    await s.append({
      type: "tool/call",
      data: { turn: "t1", step: 1, callId: "c1", name: "read", arguments: '{"file_path":"a"}' },
    });
    await s.append({
      type: "tool/call",
      data: { turn: "t1", step: 1, callId: "c2", name: "read", arguments: '{"file_path":"b"}' },
    });
    // c1 已有结果；c2 在切点处仍悬挂
    await s.append({
      type: "tool/result",
      data: { turn: "t1", step: 1, callId: "c1", isError: false, content: "ok", durationMs: 3 },
    });
    const child = await s.fork();
    open.push(child);
    expect(child.events().map((e) => e.type)).toEqual([
      "turn/start",
      "user/message",
      "step/start",
      "tool/call",
      "tool/call",
      "tool/result",
      "tool/result", // c2 的合成结果
      "turn/end",
    ]);
    const synthetic = child.events()[6];
    const data = synthetic.data as { callId: string; isError: boolean; content: string };
    expect(data.callId).toBe("c2");
    expect(data.isError).toBe(true);
    expect(data.content).toContain("[forked]");
    expect((child.events()[7].data as { reason: string }).reason).toBe("forked");
    expect(s.events()).toHaveLength(6); // 源不补写
  });

  it("指定 atSeq：切在回合边界（已收尾）不触发补写，子会话从自洽状态继续", async () => {
    const s = await openSession("cut");
    await s.append(turnStart("t1"));
    await s.append(user("t1", "one"));
    await s.append(turnEnd("t1"));
    await s.append(turnStart("t2"));
    await s.append(user("t2", "two"));
    const child = await s.fork(3); // 前缀含 turnEnd/t1：自洽，无 forked 补写
    open.push(child);
    expect(child.events()).toHaveLength(3);
    expect(child.events()[2].type).toBe("turn/end");
    expect(s.events()).toHaveLength(5); // 源不受影响
    await child.append(turnStart("t3"));
    await child.append(user("t3", "three"));
    expect(child.events()[4].seq).toBe(5); // seq 接前缀连续分配
  });

  it("切在半回合：复制前缀 + forked 收尾，子会话继续追加 seq 连续", async () => {
    const s = await openSession("mid");
    await s.append(turnStart("t1"));
    await s.append(user("t1", "one"));
    const child = await s.fork(2); // 复制到 user/t1，回合未收尾
    open.push(child);
    expect(child.events()).toHaveLength(3); // 前缀 2 条 + forked 收尾
    expect(child.events()[2].type).toBe("turn/end");
    await child.append(user("t1", "continue"));
    expect(child.events()[3].seq).toBe(4);
    expect(s.events()).toHaveLength(2); // 源不补写
  });

  it("复制后互不影响：子追加不回流源；源继续追加不进子", async () => {
    const s = await openSession("indep");
    await s.append(user("t1", "before"));
    const child = await s.fork();
    open.push(child);
    await child.append(user("t1", "child-only"));
    await s.append(user("t1", "parent-only"));
    expect(child.events().map((e) => (e.data as { content: string }).content)).toEqual([
      "before",
      "child-only",
    ]);
    expect(s.events().map((e) => (e.data as { content: string }).content)).toEqual([
      "before",
      "parent-only",
    ]);
  });

  it("子会话 close 后可独立重开（锁各自持有）", async () => {
    const s = await openSession("rel");
    await s.append(user("t1", "hi"));
    const child = await s.fork();
    const dir = child.directory;
    await child.close(); // 子锁释放，父锁仍持有
    const reopened = await createSession({ dir, cwd: root });
    open.push(reopened);
    expect(reopened.events()).toHaveLength(1);
  });

  it("越界切点报错", async () => {
    const s = await openSession("range");
    await s.append(user("t1", "one"));
    await expect(s.fork(99)).rejects.toThrow("out of range");
    await expect(s.fork(-1)).rejects.toThrow("out of range");
  });

  it("子代理复制规则（批 2）：只复制切点前的、子账本 header 改写、队列 notice 过滤、未收口补 settled", async () => {
    const s = await openSession("sub-fork");
    await s.append(turnStart("t1"));
    await s.append(user("t1", "delegate"));
    // 切点前委托的 run-a（切点时仍在跑——复制后补 interrupted 收口）
    await s.append({
      type: "subagent/start",
      data: {
        turn: "t1",
        step: 1,
        name: "agent-1",
        childSessionId: "run-a",
        agent: "general-purpose",
        model: "mock/mock-1",
        description: "early",
        callId: "call-a",
        depth: 1,
        status: "running",
      },
    });
    await s.append(turnEnd("t1"));
    const cut = s.events()[s.events().length - 1].seq;
    // 切点后委托的 run-b：不复制
    await s.append({
      type: "subagent/start",
      data: {
        turn: "t2",
        step: 1,
        name: "agent-2",
        childSessionId: "run-b",
        agent: "general-purpose",
        model: "mock/mock-1",
        description: "late",
        callId: "call-b",
        depth: 1,
        status: "running",
      },
    });
    // 两个子会话目录 + 队列 notice 条目
    for (const runId of ["run-a", "run-b"]) {
      const dir = path.join(s.directory, "subagents", runId);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        path.join(dir, "session.v1.jsonl"),
        `${JSON.stringify({
          version: 1,
          id: runId,
          createdAt: 1,
          cwd: root,
          parentSession: "sub-fork",
          parentToolCallId: `call-${runId}`,
          subagent: { name: runId, agent: "general-purpose", model: "mock/mock-1", depth: 1 },
        })}\n${JSON.stringify({
          type: "user/message",
          data: { turn: "spawn", step: 0, content: `task ${runId}`, source: "subagent-task" },
          seq: 1,
          time: 2,
        })}\n`,
      );
      await fs.writeFile(path.join(dir, "meta.json"), JSON.stringify({ runId, status: "running" }));
    }
    await fs.writeFile(
      path.join(s.directory, "queue.json"),
      JSON.stringify({
        version: 2,
        entries: [
          { id: "notice:run-a#1", kind: "notice", text: "a", steer: true },
          { id: "notice:run-b#1", kind: "notice", text: "b", steer: true },
        ],
      }),
    );

    const child = await s.fork(cut);
    open.push(child);

    // 只复制了 run-a
    const copied = await fs.readdir(path.join(child.directory, "subagents"));
    expect(copied).toEqual(["run-a"]);
    // 子账本 header.parentSession 改写为新父 id
    const childLog = await fs.readFile(
      path.join(child.directory, "subagents", "run-a", "session.v1.jsonl"),
      "utf8",
    );
    const childHeader = JSON.parse(childLog.split("\n")[0] as string) as { parentSession: string };
    expect(childHeader.parentSession).toBe(child.header().id);
    // 队列只留被复制子代理的 notice
    const queue = JSON.parse(
      await fs.readFile(path.join(child.directory, "queue.json"), "utf8"),
    ) as { entries: Array<{ id: string }> };
    expect(queue.entries.map((entry) => entry.id)).toEqual(["notice:run-a#1"]);
    // 切点时未收口的 run-a 在新父账本里补 interrupted 收口（已结算副本）
    const settled = child.events().find((event) => event.type === "subagent/settled");
    expect(settled).toBeDefined();
    expect(settled?.data).toMatchObject({
      name: "agent-1",
      childSessionId: "run-a",
      settleId: "run-a#1",
      status: "interrupted",
      stoppedBy: "system",
    });
    // run-b 的委托不在新父账本（切点后）
    expect(
      child
        .events()
        .some(
          (event) =>
            event.type === "subagent/start" && (event.data as { name?: string }).name === "agent-2",
        ),
    ).toBe(false);
  });
});

describe("replay", () => {
  it("按序把日志逐条交给 visitor", async () => {
    const s = await openSession("replay");
    await s.append(turnStart("t1"));
    await s.append(user("t1", "hi"));
    const seen: string[] = [];
    await s.replay(async (e) => {
      seen.push(e.type);
    });
    expect(seen).toEqual(["turn/start", "user/message"]);
  });
});

describe("seedForkLedger 剥父域系统提示（2026-12-05 收口审查 ④）", () => {
  it("三个父域 key 与三个 subagent-* source 不进子账本；其余事件原样", async () => {
    // 活体实锚：fork 子代理自称「能看到」父域的子代理上下文——三 key 是父会话的派发
    // 记忆，子会话挂载时会自己写新的，带着旧的进场 = 泄漏。2026-12-13 缓存铁律把三个
    // 注记从 system/message 迁到 append-only user/message（source 标记），剥离语义不变
    const targetDir = path.join(root, "child-seed");
    const header = { version: 1 as const, id: "run-seed", createdAt: 1, cwd: root };
    const mk = (key: string, content: string) => ({
      seq: 0,
      time: 1,
      type: "system/message",
      data: { turn: "t1", step: 1, key, content },
    });
    const mkNote = (source: string, content: string) => ({
      seq: 0,
      time: 1,
      type: "user/message",
      data: { turn: "t1", step: 1, source, content },
    });
    const sourceEvents = [
      { seq: 1, time: 1, type: "user/message", data: { turn: "t1", step: 0, content: "hi" } },
      mk("subagent/guidance", "parent guidance"),
      mk("subagent/agents", "parent kinds"),
      mk("subagents/state", "parent state"),
      mk("subagent/other", "keep me"),
      mkNote("subagent-guidance", "parent note guidance"),
      mkNote("subagent-state", "parent note state"),
      mkNote("send", "hello"),
      { seq: 6, time: 2, type: "turn/start", data: { turn: "t1" } },
      { seq: 7, time: 3, type: "turn/end", data: { turn: "t1", reason: "completed" } },
    ].map((event, i) => ({ ...event, seq: i + 1 }));
    await seedForkLedger({ targetDir, header, sourceEvents, atSeq: 10 });
    const raw = await fs.readFile(path.join(targetDir, "session.v1.jsonl"), "utf8");
    const lines = raw.split("\n").filter((line) => line.trim() !== "");
    expect(lines[0]).toBe(JSON.stringify(header)); // 首行 header 原样
    const events = lines
      .slice(1)
      .map(
        (line) => JSON.parse(line) as { type: string; data: { key?: string; content?: string } },
      );
    const keys = events
      .filter((event) => event.type === "system/message")
      .map((event) => event.data.key);
    expect(keys).toEqual(["subagent/other"]); // 三个父域 key 被剥、无关 key 保留
    // 父域注记（subagent-* source）被剥；普通用户消息保留
    const userTexts = events
      .filter((event) => event.type === "user/message")
      .map((event) => (event as unknown as { data: { content: string } }).data.content);
    expect(userTexts).toEqual(["hi", "hello"]);
    expect(events.some((event) => event.type === "turn/end")).toBe(true);
    // seq 保原值留空洞（读路不依赖连续 seq；store 追加按 lastSeq+1 单调）
    const seqs = events.map((event) => (event as unknown as { seq: number }).seq);
    expect(seqs).toEqual([1, 5, 8, 9, 10]);
  });
});

describe("seedForkLedger 原子种子（session.md §5 唯一例外，清单 #11）", () => {
  it("写盘中途失败 → 目标文件不出现半截账本、tmp 不残留", async () => {
    const targetDir = path.join(root, "child-atomic");
    const header = { version: 1 as const, id: "run-atomic", createdAt: 1, cwd: root };
    const boom = {
      seq: 2,
      time: 1,
      type: "turn/start",
      data: { turn: "t1" },
      toJSON() {
        throw new Error("boom");
      },
    } as unknown as SessionEvent;
    const sourceEvents: SessionEvent[] = [
      {
        seq: 1,
        time: 1,
        type: "user/message",
        data: { turn: "t1", step: 0, content: "hi", source: "user" },
      } as SessionEvent,
      boom, // 第二行序列化时炸——旧实现此处已在目标文件留下 1.5 行
    ];
    await expect(seedForkLedger({ targetDir, header, sourceEvents, atSeq: 2 })).rejects.toThrow(
      "boom",
    );
    const file = path.join(targetDir, "session.v1.jsonl");
    await expect(fs.stat(file)).rejects.toMatchObject({ code: "ENOENT" });
    const leftovers = (await fs.readdir(targetDir)).filter((name) => name.includes(".tmp"));
    expect(leftovers).toEqual([]);
  });
});
