// 脱离运行的 emit 点收尾（dsh HP-detached.ts:43-61 逐条同构，hooks.md §6）：
// SessionStart / SubagentStart / SubagentStop 无扩展点等待——track 全链（运行 + 续体），
// dispose 时 abort signal（杀进程不等满超时）+ 逐波 allSettled 排空到观测为空。

export interface DetachedRuns {
  readonly signal: AbortSignal;
  track(run: Promise<unknown>): void;
  drain(): Promise<void>;
}

export function createDetachedRuns(): DetachedRuns {
  const inflight = new Set<Promise<unknown>>();
  const controller = new AbortController();
  return {
    signal: controller.signal,
    track(run: Promise<unknown>): void {
      inflight.add(run);
      const settled = (): void => {
        inflight.delete(run);
      };
      void run.then(settled, settled);
    },
    async drain(): Promise<void> {
      controller.abort(new Error("plugin-hooks disposed"));
      while (inflight.size > 0) {
        await Promise.allSettled([...inflight]);
      }
    },
  };
}
