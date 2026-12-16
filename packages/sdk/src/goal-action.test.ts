// goal UI 动作回执（v2.0，goal.md §8）：client 形态从 HTTP 解析 GoalActionResult——
// 2xx {ok:true}、409 的 code+error 原样透传、网络错 → NETWORK；goalEdit 发送 patch。

import type { GoalActionResult } from "@henira/protocol";
import { describe, expect, it } from "vitest";
import { createClient } from "./client.js";

type Seen = { url: string; method: string; body: unknown };

function clientWith(handler: (req: Seen) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
    const req: Seen = {
      url: String(url),
      method: init?.method ?? "GET",
      body:
        init?.body === undefined || init?.body === null ? undefined : JSON.parse(String(init.body)),
    };
    seen.push(req);
    return handler(req);
  }) as unknown as typeof fetch;
  return { facade: createClient({ baseUrl: "http://127.0.0.1:9", fetch: fakeFetch }), seen };
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("goal UI 动作回执（v2.0）", () => {
  it("goalEdit 发 patch（text/maxRounds 可缺省），2xx 归为 {ok:true}", async () => {
    const { facade, seen } = clientWith(() => json(200, { ok: true }));
    expect(await facade.goalEdit("s-1", { maxRounds: 300 })).toEqual({ ok: true });
    expect(await facade.goalEdit("s-1", { text: "改后的目标" })).toEqual({ ok: true });
    expect(await facade.goalEdit("s-1", { text: "x", maxRounds: 5 })).toEqual({ ok: true });
    expect(seen.map((s) => s.body)).toEqual([
      { maxRounds: 300 },
      { text: "改后的目标" },
      { text: "x", maxRounds: 5 },
    ]);
    expect(seen[0]?.url).toContain("/api/sessions/s-1/goal/edit");
  });

  it("409 {code,error} 透传成 {ok:false, code,error}（不再只回 false）；pause/resume/clear 同", async () => {
    for (const method of ["goalPause", "goalResume", "goalClear"] as const) {
      const { facade, seen } = clientWith(() =>
        json(409, { error: "already paused", code: "GOAL_INVALID_TRANSITION" }),
      );
      const result: GoalActionResult = await facade[method]("s-1");
      expect(result).toEqual({
        ok: false,
        code: "GOAL_INVALID_TRANSITION",
        error: "already paused",
      });
      expect(seen[0]?.url).toContain(`/goal/${method.slice(4).toLowerCase()}`);
    }
    const { facade } = clientWith(() =>
      json(409, { error: "no current goal", code: "GOAL_NOT_FOUND" }),
    );
    expect(await facade.goalEdit("s-1", { text: "x" })).toEqual({
      ok: false,
      code: "GOAL_NOT_FOUND",
      error: "no current goal",
    });
  });

  it("HTTP 无 code → HTTP_<status>；网络错 → NETWORK", async () => {
    const { facade } = clientWith(() => json(500, { error: "boom" }));
    expect(await facade.goalPause("s-1")).toEqual({
      ok: false,
      code: "HTTP_500",
      error: "boom",
    });
    const { facade: net } = clientWith(() => {
      throw new Error("socket hang up");
    });
    expect(await net.goalResume("s-1")).toEqual({
      ok: false,
      code: "NETWORK",
      error: "socket hang up",
    });
  });
});
