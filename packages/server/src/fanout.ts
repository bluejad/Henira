// SSE 扇出层（interfaces.md server 段）：seq 按会话编发（快照帧携带当前水位、增量帧 +1 单调
// ——断档不猜纪律的服务端半边）；每订阅者有界队列在连接侧（app.ts），push 抛出 = 溢出断开
// （volatile 契约：断线不补发，客户端重连 = connected + 全量快照）。

import type { Delta, ServerFrame, SessionSnapshot } from "@henira/protocol";

/** 订阅者的 push 在其有界队列溢出时抛错——扇出即标记断开（客户端重连重拉快照） */
export type FrameSink = (frame: ServerFrame) => void;

export class Fanout {
  readonly #subscribers = new Map<object, FrameSink>();
  readonly #seq = new Map<string, number>();
  readonly #startedAt = Date.now();
  readonly #version: string;
  /** 订阅者 0→1 / 1→0 的边沿回调（组合层据此启停只在有观众时才需要的服务——如
   *  插件盘上哨兵：无人在看时不 stat 文件系统）；onPluginsChanged = 宿主自己改了盘
   *  （哨兵据此重记基线，不把这次改动当成外部改盘重复发帧） */
  readonly #onFirstSubscriber: (() => void) | undefined;
  readonly #onLastSubscriber: (() => void) | undefined;
  readonly #onPluginsChanged: (() => void) | undefined;

  constructor(
    version: string,
    hooks?: {
      onFirstSubscriber?: () => void;
      onLastSubscriber?: () => void;
      onPluginsChanged?: () => void;
    },
  ) {
    this.#version = version;
    this.#onFirstSubscriber = hooks?.onFirstSubscriber;
    this.#onLastSubscriber = hooks?.onLastSubscriber;
    this.#onPluginsChanged = hooks?.onPluginsChanged;
  }

  connectedFrame(): ServerFrame {
    return { kind: "connected", server: { version: this.#version, startedAt: this.#startedAt } };
  }

  /** 该会话当前水位（快照帧携带；此后增量帧 +1 单调） */
  currentSeq(sessionId: string): number {
    return this.#seq.get(sessionId) ?? 0;
  }

  /** 投影增量 → 每增量一帧（seq 单调 +1），推给全部在订者 */
  publish(sessionId: string, deltas: readonly Delta[]): void {
    for (const delta of deltas) {
      const seq = this.currentSeq(sessionId) + 1;
      this.#seq.set(sessionId, seq);
      this.#deliver({ kind: "delta", sessionId, seq, delta });
    }
  }

  /** 快照帧直推（新会话上线 / 重投影后刷新在订者；seq = 当前水位） */
  deliverSnapshot(sessionId: string, snapshot: Omit<SessionSnapshot, "seq">): void {
    this.#deliver({
      kind: "snapshot",
      sessionId,
      snapshot: { ...snapshot, seq: this.currentSeq(sessionId) },
    });
  }

  /** 会话/目录列表事实变了（新建 / 删除 / fork / 懒挂载 / 目录增删）——全局信号帧，
   *  无会话 id、无 seq。只开这一个专用方法（不开放通用 broadcast）：行投影增量必须走
   *  publish 保 seq 单调，列表信号不得绕道（R176）。 */
  sessionsChanged(): void {
    this.#deliver({ kind: "sessions.changed" });
  }

  /** 插件图事实变了（安装 / 卸载 / 启停 / 换版 / 选项写入）——全局信号帧，纪律与
   *  sessionsChanged 相同：无载荷、专用方法，插件清单读面不在这里推内容本体，消费者
   *  （设置-插件页 / 第三方 UI 件热重装）按「装载一次 + 信号驱动重载」自拉。 */
  pluginsChanged(): void {
    this.#onPluginsChanged?.();
    this.#deliver({ kind: "plugins.changed" });
  }

  /** 订阅；返回退订函数。同一 push 的重复订阅以同一 key 去重。首个订阅者到 / 末个
   *  走时触发边沿回调（溢出断开导致的 #deliver 内摘除同样计入末个） */
  subscribe(key: object, sink: FrameSink): () => void {
    const wasEmpty = this.#subscribers.size === 0;
    this.#subscribers.set(key, sink);
    if (wasEmpty) this.#onFirstSubscriber?.();
    return () => {
      this.#remove(key);
    };
  }

  #remove(key: object): void {
    if (!this.#subscribers.delete(key)) return;
    if (this.#subscribers.size === 0) this.#onLastSubscriber?.();
  }

  #deliver(frame: ServerFrame): void {
    for (const [key, sink] of [...this.#subscribers]) {
      try {
        sink(frame);
      } catch {
        this.#remove(key); // 溢出 / 失效 = 断开（volatile）
      }
    }
  }
}
