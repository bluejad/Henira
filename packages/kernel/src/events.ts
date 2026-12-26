// 事件总线：四种派发模式（D-012①）。派发语义对齐 cordis（[dsh] vendor/cordis/src/events.ts）：
// 快照派发（:165-175）、emit 忽略返回值与 Promise（:194-196）、waterfall 闭包链（:234-243）。
// 有意差异：double-next 抛错（上游有、dsh fork 无，采上游）；emit 监听器异常隔离上报；
// 卸载封闸（钉子⑤，对应 fiber.ts:418-422 的 UNLOADING 拒绝注册）。

import { DoubleNextError, EventNameConflictError, InactiveEffectError } from "./errors.js";
import type {
  Disposable,
  EventBus,
  EventClaimOutcome,
  EventListenerName,
  EventListenerPlan,
  Veto,
} from "./types.js";

type EmitFn = (payload: unknown) => void;
type SerialFn = (payload: unknown) => void | Promise<void>;
type WaterfallFn = (value: unknown, next: (v: unknown) => Promise<unknown>) => unknown;
type BailFn = (value: unknown) => Veto | undefined | Promise<Veto | undefined>;

/** 监听器记录。D-109：name 在场 = 具名（同 (type,name) 一位一实现）；suppressed = 被同名
 *  后继压制（不派发但保留登记，后继卸载回落）；suppressedChain = 本条压制的先到者清单
 *  （本条卸载/被核验剔除时逐个回落）。 */
interface Listener {
  mode: "emit" | "serial" | "waterfall" | "bail";
  fn: EmitFn | SerialFn | WaterfallFn | BailFn;
  owner: string;
  removed: boolean;
  name?: string;
  suppressed?: boolean;
  suppressedChain?: Listener[];
}

/** 单条 claim 的登记账（D-109）：successorRegistered = 指定后继已注册；officialSeen =
 *  官方侧同名已注册（注册序无关，两向都记） */
interface ClaimEntry {
  type: string;
  name: string;
  owner: string;
  successorRegistered: boolean;
  officialSeen: boolean;
  officialOwner?: string;
}

/** 派发与卸载过程中的异常上报口（kernel 无 logger 服务，v1 用 console.error） */
export type FaultReporter = (err: unknown, where: string) => void;

export function reportToConsole(err: unknown, where: string): void {
  console.error(`[henira:kernel] ${where}:`, err);
}

export class EventBusImpl {
  private hooks = new Map<string, Listener[]>();
  private open = true;
  private readonly claims = new Map<string, ClaimEntry>();
  private readonly officialIds: ReadonlySet<string> | undefined;

  constructor(
    private readonly report: FaultReporter,
    plan?: EventListenerPlan,
  ) {
    for (const claim of plan?.claims ?? []) {
      this.claims.set(`${claim.type}\u0000${claim.name}`, {
        type: claim.type,
        name: claim.name,
        owner: claim.owner,
        successorRegistered: false,
        officialSeen: false,
      });
    }
    this.officialIds = plan?.officialIds;
  }

  /** 卸载封闸（钉子⑤）：封闸后一切注册抛 InactiveEffectError */
  seal(): void {
    this.open = false;
  }

  register(
    mode: Listener["mode"],
    type: string,
    owner: string,
    fn: unknown,
    opts?: EventListenerName,
  ): Disposable {
    if (!this.open) throw new InactiveEffectError(owner);
    const name = opts?.name;
    const listener: Listener = {
      mode,
      fn: fn as Listener["fn"],
      owner,
      removed: false,
      ...(name !== undefined ? { name } : {}),
    };
    if (name === undefined) {
      this.#attach(type, listener);
      return this.#disposerOf(listener, type);
    }
    const claim = this.claims.get(`${type}\u0000${name}`);
    const existing = this.#findNamed(type, name);
    if (claim === undefined) {
      // 无计划的具名监听：同 (type, name) 一位一实现——异 owner 冲突硬抛，同 owner 重注册=替换
      if (existing !== undefined && existing.owner !== owner) {
        throw new EventNameConflictError(type, name, owner, existing.owner);
      }
      if (existing !== undefined) {
        // 同 owner 重注册=替换：旧条目压制（随新条目卸载一并失效）
        existing.suppressed = true;
        listener.suppressedChain = [existing];
      }
      this.#attach(type, listener);
      return this.#disposerOf(listener, type);
    }
    if (owner === claim.owner) {
      // 指定后继：压制全部其他 owner 的同名活跃条目（注册序无关——后到者赢、卸载回落）
      claim.successorRegistered = true;
      if (existing !== undefined && existing.owner !== owner) {
        existing.suppressed = true;
        listener.suppressedChain = [existing];
      }
      this.#attach(type, listener);
      return this.#disposerOf(listener, type);
    }
    if (this.officialIds?.has(owner) === true) {
      // 官方侧同名：被盖件——后继未到先正常服务，后继到了即被压制（挂进后继回落链）
      claim.officialSeen = true;
      claim.officialOwner = owner;
      if (existing !== undefined && existing.owner !== owner) {
        listener.suppressed = true;
        const chain = existing.suppressedChain ?? [];
        chain.push(listener);
        existing.suppressedChain = chain;
      }
      this.#attach(type, listener);
      return this.#disposerOf(listener, type);
    }
    // 非官方非后继的第三方抢具名：冲突硬抛（与槽位/工具盖同判——先到赢）
    if (existing !== undefined && existing.owner !== owner) {
      throw new EventNameConflictError(type, name, owner, existing.owner);
    }
    this.#attach(type, listener);
    return this.#disposerOf(listener, type);
  }

  /** 事件盖核验（D-109）：宿主 harness.start() 后调一次，逐条 claims 出裁决——
   *  applied（后继+官方都到场）/ inert（patch ≠ add：官方无此名监听，压制后继回落官方）
   *  / failed（声明未兑现：后继缺席，官方照供）。自身不抛、逐条兜错（对齐 verifyPatches）。 */
  verifyClaims(): EventClaimOutcome[] {
    const outcomes: EventClaimOutcome[] = [];
    for (const claim of this.claims.values()) {
      const base = { type: claim.type, name: claim.name, owner: claim.owner };
      if (claim.successorRegistered && claim.officialSeen) {
        outcomes.push({
          ...base,
          status: "applied",
          ...(claim.officialOwner !== undefined ? { officialOwner: claim.officialOwner } : {}),
        });
        continue;
      }
      if (claim.successorRegistered) {
        // patch ≠ add：官方无此名监听——后继条目剔除、其压制链回落（与装补丁前世界一致）
        const successor = this.#findNamed(claim.type, claim.name);
        if (successor !== undefined && successor.owner === claim.owner) {
          successor.removed = true;
          const current = this.hooks.get(claim.type);
          const index = current ? current.indexOf(successor) : -1;
          if (index >= 0) current?.splice(index, 1);
          for (const l of successor.suppressedChain ?? []) {
            if (!l.removed) l.suppressed = false;
          }
        }
        outcomes.push({
          ...base,
          status: "inert",
          reason: `patch does not add: official has no named listener "${claim.name}" on "${claim.type}"`,
        });
        continue;
      }
      outcomes.push({
        ...base,
        status: "failed",
        reason: `declaration not honored: successor "${claim.owner}" never registered the named listener "${claim.name}" on "${claim.type}" — official stands`,
      });
    }
    return outcomes;
  }

  #attach(type: string, listener: Listener): void {
    const list = this.hooks.get(type);
    if (list) {
      list.push(listener);
    } else {
      this.hooks.set(type, [listener]);
    }
  }

  #findNamed(type: string, name: string): Listener | undefined {
    return this.hooks.get(type)?.find((l) => l.name === name && !l.removed);
  }

  #disposerOf(listener: Listener, type: string): Disposable {
    let disposed = false;
    return () => {
      if (disposed) return; // 幂等（interfaces.md：注册撤销同步、幂等）
      disposed = true;
      listener.removed = true;
      const current = this.hooks.get(type);
      const index = current ? current.indexOf(listener) : -1;
      if (index >= 0) current?.splice(index, 1);
      // 压制者卸载 → 被压制的先到者逐个回落（claims.previous 同款，slot-registry 对齐）
      for (const l of listener.suppressedChain ?? []) {
        if (!l.removed) l.suppressed = false;
      }
    };
  }

  private snapshot(type: string, mode: Listener["mode"]): Listener[] {
    const list = this.hooks.get(type);
    if (!list) return [];
    // 快照派发（cordis events.ts:165-175）：派发中注册的本轮不触发，移除的本轮仍触发；
    // 被同名后继压制的（D-109）本轮也不触发（回落即恢复）
    return list.filter((l) => l.mode === mode && !l.removed && l.suppressed !== true);
  }

  emit(type: string, payload: unknown): void {
    for (const l of this.snapshot(type, "emit")) {
      const fn = l.fn as EmitFn;
      try {
        fn(payload);
      } catch (err) {
        this.report(err, `emit(${type}) listener by ${l.owner}`);
      }
    }
  }

  async serial(type: string, payload: unknown): Promise<void> {
    for (const l of this.snapshot(type, "serial")) {
      const fn = l.fn as SerialFn;
      await fn(payload); // 异常向上抛，剩余监听器不再执行（interfaces.md serial 语义）
    }
  }

  async waterfall<T>(type: string, value: T): Promise<T> {
    const listeners = this.snapshot(type, "waterfall");
    const run = (index: number, current: unknown): Promise<unknown> => {
      if (index >= listeners.length) return Promise.resolve(current);
      let advanced = false;
      const next = (v: unknown): Promise<unknown> => {
        if (advanced) throw new DoubleNextError(type);
        advanced = true;
        return run(index + 1, v);
      };
      // 不调 next() 直接返回 = 否决下游，返回值成为最终结果（钉子④）
      const fn = listeners[index].fn as WaterfallFn;
      return Promise.resolve(fn(current, next));
    };
    // 首层也过微任务：监听器同步抛错统一变为 Promise 拒绝
    return Promise.resolve().then(() => run(0, value)) as Promise<T>;
  }

  async bail<T>(type: string, value: T): Promise<Veto | undefined> {
    for (const l of this.snapshot(type, "bail")) {
      const fn = l.fn as BailFn;
      const result = await fn(value);
      if (result !== undefined) return result; // Veto 是显式对象；undefined = 不否决
    }
    return undefined;
  }
}

/** 每插件事件门面：注册路由进本插件 effect 收集器（随生命周期自动撤销），owner 绑定插件名 */
export function createEvents(
  bus: EventBusImpl,
  owner: string,
  collect: (d: Disposable) => void,
): EventBus {
  return {
    on: (type, fn, opts) => {
      const d = bus.register("emit", type, owner, fn, opts);
      collect(d);
      return d;
    },
    onSerial: (type, fn, opts) => {
      const d = bus.register("serial", type, owner, fn, opts);
      collect(d);
      return d;
    },
    onWaterfall: (type, fn, opts) => {
      const d = bus.register("waterfall", type, owner, fn, opts);
      collect(d);
      return d;
    },
    onBail: (type, fn, opts) => {
      const d = bus.register("bail", type, owner, fn, opts);
      collect(d);
      return d;
    },
    emit: (type, payload) => bus.emit(type, payload),
    serial: (type, payload) => bus.serial(type, payload),
    waterfall: (type, value) => bus.waterfall(type, value),
    bail: (type, value) => bus.bail(type, value),
  };
}
