// plugin-tools 服务件（packages.md：工具定义/注册/五段执行管线，占 'tools' 槽）。
// 两条缝挂在 ctx.events（tools/pre-execute / tools/post-execute，D-027 命名）；
// 判定链经 ToolContext.requestPermission 消费——ToolContext 由 loop 装配（把 approval
// 槽位接进来），本件自身不 inject approval（§1：ToolContext 注入一切依赖）。

import type { ServiceDefinition } from "@henira/kernel";
import type { ToolCall, ToolContext, ToolOutcome, ToolsService } from "@henira/protocol";
import { type PipelineDeps, type PipelineOptions, runBatch, runOne } from "./pipeline.js";
import { type ToolPatchPlan, ToolRegistry } from "./registry.js";

export interface ToolsPluginOptions extends PipelineOptions {
  /** 工具执行超时（ms）；缺省不设——abort 是唯一取消出口 */
  defaultTimeoutMs?: number;
  /** 注册面白名单（M5 批 1，subagent.md §7.1）：给定 = 只有名单内的工具进注册表。
   *  子 harness 装配用——深度 1 结构锁（六控制工具不装）与工种裁剪的执行侧强制：
   *  被剔工具模型不可见、强行调用报 unknown tool */
  registerAllow?: readonly string[];
  /** 工具盖双挂起计划（M8 / D-106 决定 4）：宿主从 prepare.patches.toolPatches 喂入；
   *  缺省 = 无补丁（注册表零开销直通） */
  toolPatch?: ToolPatchPlan;
}

export function toolsPlugin(options: ToolsPluginOptions = {}): ServiceDefinition<ToolsService> {
  return {
    name: "tools",
    start(ctx) {
      const registry = new ToolRegistry(options.registerAllow, options.toolPatch);
      const deps: PipelineDeps = {
        registry,
        events: ctx.events,
        limits: options.limits,
        artifactsDir: options.artifactsDir,
        timeoutMs: options.defaultTimeoutMs,
      };
      const service: ToolsService = {
        register: (def, attribution) => registry.register(def, attribution),
        project: (filter) => registry.project(filter),
        isConcurrencySafe: (name) => registry.resolve(name)?.def.isConcurrencySafe,
        execute: (call: ToolCall, toolCtx: ToolContext): Promise<ToolOutcome> =>
          runOne(call, toolCtx, deps),
        run: (calls, toolCtx) => runBatch(calls, toolCtx, deps),
        ...(options.toolPatch !== undefined
          ? { verifyPatches: () => registry.verifyPatches() }
          : {}),
        // 管理面读面（2026-12-22 插件详情页引擎段）：按归属列已落表工具——只读，恒实现
        inventory: () => registry.inventory(),
      };
      return service;
    },
  };
}
