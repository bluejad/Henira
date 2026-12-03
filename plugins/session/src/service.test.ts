// 开档参数 delegation 的落账语义（M5 批 1 首种 / 批 2 续聊重快照）：
// 首开 = 种当前允许；resnapshot = 先 revoked{scope:"session"} 清旧快照再种（新策略胜旧快照，
// 父已无允许也要留下 revoked——否则子账本里上一 activation 的允许会永久生效）。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SessionEvent } from "@henira/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "./validators.js"; // 事件注册随包导入生效（store 追加需要 validator）
import { createSession } from "./service.js";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "henira-session-service-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
});

const isDelegation = (event: SessionEvent): boolean =>
  event.type === "approval/decided" && (event.data as { source?: string }).source === "delegation";

const isSessionRevoke = (event: SessionEvent): boolean =>
  event.type === "approval/revoked" && (event.data as { scope?: string }).scope === "session";

describe("session 开档 delegation 种子", () => {
  it("首开种当前允许；续聊 resnapshot 先撤销旧快照再种当前（工具级）", async () => {
    const dir = path.join(root, "resnap");
    const first = await createSession({
      dir,
      cwd: root,
      delegation: { rules: [], tools: ["bash"] },
    });
    try {
      const seeded = first.events().filter(isDelegation);
      expect(seeded).toHaveLength(1);
      expect(seeded[0]?.data).toMatchObject({
        decision: "allowed-once",
        scope: "session",
        source: "delegation",
        tool: "bash",
      });
      expect(first.events().some(isSessionRevoke)).toBe(false);
    } finally {
      await first.close();
    }

    const second = await createSession({
      dir,
      cwd: root,
      delegation: { rules: [], tools: ["read"], resnapshot: true },
    });
    try {
      const events = second.events();
      const revokedAt = events.findIndex(isSessionRevoke);
      expect(revokedAt).toBeGreaterThanOrEqual(0);
      const resumed = events.filter(isDelegation);
      expect(resumed).toHaveLength(2); // 旧的还在账本（被撤销覆盖）+ 新的一份
      const last = resumed[resumed.length - 1];
      expect(last).toBeDefined();
      expect(events.indexOf(last as SessionEvent)).toBeGreaterThan(revokedAt);
      expect((last as SessionEvent).data).toMatchObject({
        decision: "allowed-once",
        scope: "session",
        source: "delegation",
        tool: "read",
        requestId: "resume-1",
        turn: "resume",
      });
    } finally {
      await second.close();
    }

    // 父已无允许：resnapshot 仍要落 revoked，且撤销之后不再有种入（旧允许失效）
    const third = await createSession({
      dir,
      cwd: root,
      delegation: { rules: [], tools: [], resnapshot: true },
    });
    try {
      const events = third.events();
      // 用最后一次 revoke（第二次重快照落的）——旧 revoke 之后还有第二次种入
      let revokedAt = -1;
      for (let i = events.length - 1; i >= 0; i -= 1) {
        const event = events[i];
        if (event !== undefined && isSessionRevoke(event)) {
          revokedAt = i;
          break;
        }
      }
      expect(revokedAt).toBeGreaterThanOrEqual(0);
      expect(events.slice(revokedAt + 1).some(isDelegation)).toBe(false);
    } finally {
      await third.close();
    }
  });

  it("重开但非 resnapshot：已有 delegation 事件 → 幂等不重写", async () => {
    const dir = path.join(root, "idempotent");
    const first = await createSession({
      dir,
      cwd: root,
      delegation: { rules: [], tools: ["bash"] },
    });
    await first.close();
    const second = await createSession({
      dir,
      cwd: root,
      delegation: { rules: [], tools: ["bash"] },
    });
    try {
      expect(second.events().filter(isDelegation)).toHaveLength(1);
      expect(second.events().some(isSessionRevoke)).toBe(false);
    } finally {
      await second.close();
    }
  });
});
