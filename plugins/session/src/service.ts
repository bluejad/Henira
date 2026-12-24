// SessionService 实现（interfaces.md protocol 段定稿签名）：store + derive + fork 的门面。
// createSession = 开档（存在即装载、缺即新建）；fork 返回同构句柄（含 close——子会话的锁
// 由持有者负责释放）。

import type {
  ModelMessage,
  SessionEvent,
  SessionEventInput,
  SessionService,
  SurfaceEntry,
} from "@henira/protocol";
import { deriveMessages, deriveSurface } from "./derive.js";
import { forkSession } from "./fork.js";
import { type CreateSessionOptions, SessionStore } from "./store.js";

export interface SessionHandle extends SessionService {
  /** 释放文件锁并关闭句柄（会话文件本身只增不删，P2） */
  close(): Promise<void>;
  readonly directory: string;
  /** 协变收窄：fork 返回同构句柄（子会话锁由持有者释放） */
  fork(atSeq?: number): Promise<SessionHandle>;
}

export async function createSession(opts: CreateSessionOptions): Promise<SessionHandle> {
  const { store } = await SessionStore.create(opts);
  await seedDelegation(store, opts.delegation);
  return wrapStore(store);
}

/** 父会话级允许快照种子（M5 批 1/批 2，subagent.md §8）：写成
 *  `approval/decided{scope:"session", source:"delegation"}`（规则级 + 工具级各一条）。
 *  首开写一次——账本已含 delegation 事件（重开/重试）= 不重写（幂等）。
 *  续聊 / fork 子代理的 activation 重快照（resnapshot）：先 `approval/revoked{scope:"session"}`
 *  清空旧快照（含 fork 前缀里父会话的历史允许），再种当前允许——新策略胜旧快照。
 *  锚 `turn:"spawn"` / `turn:"resume"` 且走 repair 通道：种子是设置类审计、写在首个回合
 *  之前，不受回合包裹闸约束（与 approval/invalidated 的修理通道同路）。 */
async function seedDelegation(
  store: SessionStore,
  seeds: CreateSessionOptions["delegation"],
): Promise<void> {
  if (seeds === undefined) return;
  const already = store
    .events()
    .some(
      (event) =>
        event.type === "approval/decided" &&
        (event.data as { source?: unknown }).source === "delegation",
    );
  const resnapshot = seeds.resnapshot === true;
  if (!resnapshot && already) return;
  const turn = resnapshot ? "resume" : "spawn";
  // 无条件落 revoked = 新快照边界（审计可见「这一 activation 重新取过权限」；
  // 空快照也要显式清掉上一 activation 的允许）
  if (resnapshot) {
    await store.append(
      { type: "approval/revoked", data: { turn, step: 0, scope: "session" } },
      { repair: true },
    );
  }
  let index = 0;
  const anchor = {
    turn,
    step: 0,
    decision: "allowed-once" as const,
    scope: "session",
    source: "delegation",
  };
  for (const rule of seeds.rules) {
    index += 1;
    await store.append(
      {
        type: "approval/decided",
        data: {
          ...anchor,
          requestId: `${resnapshot ? "resume" : "delegation"}-${index}`,
          rule,
        },
      },
      { repair: true },
    );
  }
  for (const tool of seeds.tools) {
    index += 1;
    await store.append(
      {
        type: "approval/decided",
        data: {
          ...anchor,
          requestId: `${resnapshot ? "resume" : "delegation"}-${index}`,
          tool,
        },
      },
      { repair: true },
    );
  }
}

function wrapStore(store: SessionStore): SessionHandle {
  return {
    header: () => store.header,
    append: (input: SessionEventInput) => store.append(input),
    events: () => store.events(),
    deriveMessages: (): ModelMessage[] =>
      deriveMessages(store.events(), { sessionDirectory: store.directory }),
    deriveSurface: (): SurfaceEntry[] =>
      deriveSurface(store.events(), { sessionDirectory: store.directory }),
    fork: async (atSeq?: number) =>
      wrapStore(
        await forkSession({
          sourceDir: store.directory,
          sourceHeader: store.header,
          sourceEvents: store.events(),
          atSeq,
        }),
      ),
    replay: async (visitor: (e: SessionEvent) => void | Promise<void>) => {
      for (const event of store.events()) await visitor(event);
    },
    close: () => store.close(),
    directory: store.directory,
  };
}
