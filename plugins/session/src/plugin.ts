// 官方 session 插件的 ServiceDefinition 壳（packages.md plugins/session：占 'session' 槽）。
// 实现本体 = 本包 store / derive / fork / service（契约与实现同包，D-049）；
// 目录布局归宿主 / data-directory.md（D-014），插件只认显式目录。
// 校验器注册随包导入生效（index.ts 顶部对 validators.js 的副作用导入，session.md §3）。

import type { ServiceDefinition } from "@henira/kernel";
import type { PermissionRule } from "@henira/protocol";
import "./validators.js"; // 官方 15 变体随本包装载注册进开放注册表（session.md §3）——插件自足，不走 index 也在场
import { createSession, type SessionHandle } from "./service.js";

export interface SessionPluginOptions {
  /** 会话目录（data-directory.md 布局；装配方决定，宿主 / 示例各自传入） */
  directory: string;
  /** 会话 cwd（SessionHeader.cwd） */
  cwd: string;
  /** 会话 id（宿主指定身份——目录名 / 账本 header.id / 注册表键三方一致；缺省 store 自生成） */
  id?: string;
  /** fork / 侧问 / 子代理指向源会话（SessionHeader.parentSession） */
  parentSession?: string;
  /** 子代理会话（M5 批 1）：派发 tool/call id 与身份块（SessionHeader 同名字段） */
  parentToolCallId?: string;
  subagent?: {
    name: string;
    agent: string;
    model: string;
    depth: 1;
  };
  /** 父会话级允许快照种子（M5 批 1，subagent.md §8）：开档时落 `source:"delegation"` 的
   *  approval/decided 事件（规则级 + 工具级）；agentHost 建子会话时喂入。
   *  resnapshot（M5 批 2）= 续聊 / fork activation 重快照（先 cleared 再种当前） */
  delegation?: { rules: PermissionRule[]; tools: string[]; resnapshot?: boolean };
  /** 云端归属（D-036）：部署时写入的用户标识，本地缺省 */
  user?: string;
}

/** 占 'session' 槽的官方插件定义（官方预设条目；与社区插件同一条公共注册路径，P8） */
export function sessionPlugin(options: SessionPluginOptions): ServiceDefinition<SessionHandle> {
  return {
    name: "session",
    async start(ctx) {
      // kernel 在 start 返回后把返回值发布为槽位值（interfaces.md kernel 段）
      const inner = await createSession({
        dir: options.directory,
        cwd: options.cwd,
        id: options.id,
        parentSession: options.parentSession,
        parentToolCallId: options.parentToolCallId,
        subagent: options.subagent,
        delegation: options.delegation,
        user: options.user,
      });
      // session/appended 总线广播（goal 批 2026-12-14，session.md §3）：append 结算后
      // emit { event }（含 seq）。持有「账本派生状态」的插件靠它实时感知非自写事件
      // （goal-round 的 user/message 由 loop 落账——goal 的轮次折算不能等重放）。
      // 契约不变：广播挂壳层，SessionService 无回调面。inner 的属性全为闭包箭头函数，spread 安全。
      const handle: SessionHandle = {
        ...inner,
        append: async (input) => {
          const event = await inner.append(input);
          ctx.events.emit("session/appended", { event });
          return event;
        },
      };
      return handle;
    },
    async stop(svc) {
      // stop 只收服务自身资源：文件锁与句柄（interfaces.md kernel 段两条约定）。
      // start 失败时 kernel 回滚仍会调 stop——此时槽位值不存在，空安全跳过（R175：第二枪
      // TypeError 掩盖第一枪真因的教训）。
      if (svc !== undefined && svc !== null) await svc.close();
    },
  };
}
