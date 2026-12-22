// CommandsService 实现（commands.md §4）：装配期扫描一次内存缓存；list 永不 reject；
// expand = $ARGUMENTS 全替（args trim，可空）；未知 / action → undefined。
// builtin `/plugin`（action，commands.md §5）代码内置，压制同名包命令 + 告警（§2 保留名）。

import type { CommandInfo, CommandService } from "@henira/protocol";
import { type CommandRootSpec, type LoadedCommand, scanCommands } from "./discovery.js";

/** 官方 builtin（commands.md §5）：action 命令的执行映射住 web-ui（name→门面硬表），
 *  服务侧只提供描述与 kind */
const BUILTIN_COMMANDS: CommandInfo[] = [
  { name: "plugin", description: "打开插件管理", kind: "action", source: "builtin" },
];

export class CommandsRegistry implements CommandService {
  private roots: readonly CommandRootSpec[];
  private readonly warn: (message: string) => void;
  /** 根重解闭包（M7 ⑦ refresh 用）：插件包根在 start 期枚举（每包钉最高版本），新装包
   *  不在旧根里——刷新必须重枚举（skills 同款） */
  private readonly refreshRoots: () => Promise<readonly CommandRootSpec[]>;
  private scanning: Promise<LoadedCommand[]> | undefined;
  private scanned: LoadedCommand[] | undefined;

  constructor(
    roots: readonly CommandRootSpec[],
    warn: (message: string) => void,
    refreshRoots: () => Promise<readonly CommandRootSpec[]> = async () => this.roots,
  ) {
    this.roots = roots;
    this.warn = warn;
    this.refreshRoots = refreshRoots;
  }

  /** 重新发现（M7 ⑦ 装了就生效轻档，D-105 决定 7）：根重解 + 扫描缓存作废 + 立即重扫
   *  ——REST 轮询下一拍即见新命令；永不 reject（ensureScan 结构性兜底同款） */
  async refresh(): Promise<void> {
    this.roots = await this.refreshRoots();
    this.scanning = undefined;
    this.scanned = undefined;
    await this.ensureScan();
  }

  list(): CommandInfo[] {
    const packCommands = this.scanned ?? [];
    const packInfos: CommandInfo[] = packCommands.map((command) => ({
      name: command.name,
      description: command.description,
      ...(command.argumentHint !== undefined ? { argumentHint: command.argumentHint } : {}),
      kind: "prompt" as const,
      source: command.packId,
    }));
    return [...BUILTIN_COMMANDS, ...packInfos]; // builtin 先 + 包命令码点序（扫描期已压制同名）
  }

  expand(name: string, args: string): string | undefined {
    const trimmedName = name.toLowerCase();
    if (BUILTIN_COMMANDS.some((c) => c.name.toLowerCase() === trimmedName)) {
      return undefined; // builtin 是 action，expand 恒 undefined（压制在扫描期单源生效）
    }
    const command = (this.scanned ?? []).find((c) => c.name.toLowerCase() === trimmedName);
    if (command === undefined) return undefined;
    const replaced = (args ?? "").trim(); // args 缺席调用兜空串（undefined 同形）
    return command.content.split("$ARGUMENTS").join(replaced);
  }

  /** 装配期扫描恰一次（start 里 await——list() 同步面要求扫描先落定）；promise 缓存防并发
   *  首调双份扫描；永不 reject（scanCommands 内部逐根兜错，此处结构性兜底）。
   *  **builtin 压制在扫描期摘除**（盲审 P2-1：list/expand 单一真源——只在 list 过滤会让
   *  被压制的包命令仍可 expand，保留名语义纸糊）；压制告警同批收敛在此（P3-2，不随 list 重发） */
  async ensureScan(): Promise<void> {
    this.scanning ??= (async (): Promise<LoadedCommand[]> => {
      try {
        const result = await scanCommands(this.roots);
        for (const warning of result.warnings) this.warn(warning);
        const builtinNames = new Set(BUILTIN_COMMANDS.map((c) => c.name.toLowerCase()));
        const kept: LoadedCommand[] = [];
        for (const command of result.commands) {
          if (builtinNames.has(command.name.toLowerCase())) {
            this.warn(
              `command "${command.name}" from ${command.packId} ignored because builtin "/${command.name}" already exists`,
            );
            continue;
          }
          kept.push(command);
        }
        return kept;
      } catch (err) {
        this.warn(`command scan failed: ${err instanceof Error ? err.message : String(err)}`);
        return [];
      }
    })();
    this.scanned = await this.scanning;
  }
}
