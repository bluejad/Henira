// plugin-fs：fs 服务件（interfaces.md §fs 契约小节 / D-065）。
// 文件能力 + 路径围栏（D-049 围栏跟着能力走）：围栏强制点唯一住本服务——
// 注入者（官方工具件 / 第三方引擎件）一律经同一份守卫；不注册任何工具（工具件在
// fs-tools / fs-search）。读态（read-before-mutate 守卫）按会话内存持有，随服务生命周期消亡。
// 读图能力（D-108 §1.3 / attachment.md）：readImage 机制住本服务（fs-tools 纯适配器
// 不自带文件实现）；围栏区内特例 = 会话 attachments/（用户亲手放进来的数据，区内直行
// 语义与 cwd 一致——其余 HOME 路径照旧区外）。

import path from "node:path";
import type { ServiceDefinition } from "@henira/kernel";
import { asHeniraContext, type FsImageRef, type FsService } from "@henira/protocol";
import { createCapabilities, ReadState } from "./capabilities.js";
import { createFence } from "./fence.js";
import { createSearch } from "./search.js";

export { FsError } from "./fence.js";

/** 官方 plugin-fs 工厂（占 'fs' 槽；inject config 取会话 cwd 作围栏根、inject session 取
 *  会话目录——attachments/ 区内特例 + 读图 ref 的 session 根；D-049 服务件形状） */
export function fsPlugin(): ServiceDefinition<FsService> {
  return {
    name: "fs",
    inject: ["config", "session"],
    start(ctx) {
      const cx = asHeniraContext(ctx);
      const config = cx.get("config");
      const session = cx.get("session");
      const attachmentsRoot = path.join(session.directory, "attachments");
      const fence = createFence(config.cwd, [attachmentsRoot]);
      const readState = new ReadState();
      /** 读图引用（fork 零改写，session.md §2.2 同纪律）：cwd 区内相对 cwd；否则相对会话目录
       *  （attachments/ 特例区）；分隔符归一 "/" */
      const refFor = (absolute: string): FsImageRef => {
        const relCwd = path.relative(config.cwd, absolute);
        if (!(relCwd.startsWith("..") || path.isAbsolute(relCwd))) {
          return { base: "cwd", path: relCwd.split(path.sep).join("/") };
        }
        const relSession = path.relative(session.directory, absolute);
        return { base: "session", path: relSession.split(path.sep).join("/") };
      };
      const capabilities = createCapabilities({ fence, readState, refFor });
      const search = createSearch({ fence });
      const service: FsService = {
        resolve: (p) => fence.resolve(p),
        read: capabilities.read,
        readImage: capabilities.readImage,
        write: capabilities.write,
        edit: capabilities.edit,
        glob: search.glob,
        grep: search.grep,
      };
      return service;
    },
  };
}
