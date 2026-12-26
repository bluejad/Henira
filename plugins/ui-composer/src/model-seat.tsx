// 官方件：模型席（单槽 composer.model，R183；dsh conversation.input.model 行为层——
// 模型与思考档同一席，dsh ui-model-selection 同包两个控件）。复用批：席形状抽成
// ModelSeatView（model/effort/catalog/onModel/onEffort 参数化——子会话续聊 chrome 同件）；
// ModelSeat 官方件退成薄壳（读 ctx.composer，settingsReady 门照旧）。
// 档位数据驱动（思考档批 2026-11-19）：档位集合来自模型条目 reasoningOptions（models.dev
// 真源——toggle=关/开两档、effort=厂商档位映射四档子集）；目录未到/无数据 → 形状表兜底；
// 形状族 none 或仅 budget 声明 → 置灰「—」。切模型后当前档不在新集合 → clamp
//（不渲染不存在的档）；本席被第三方顶替时 clamp 归顶替件自理（状态存储仍在运行时）。

import type { ReasoningOption } from "@henira/protocol";
import {
  type ReasoningCapability,
  type ReasoningEffort,
  reasoningCapability,
  reasoningLevels,
} from "@henira/protocol";
import type { ModelCatalog, WebPart, WebPartContext } from "@henira/ui-foundation";
import { BrainGlyph, HeniraSelect, slotPart } from "@henira/ui-foundation";
import { type ReactNode, useEffect, useMemo } from "react";
import { ModelSelect } from "./model-select.js";

/** 模型席复用件（复用批）：模型选择弹层 + 思考档控件，状态外置（model/effort/catalog/
 *  onModel/onEffort 由调用方给——主输入栏 = ctx.composer 会话绑定，子会话视图 = 子目录
 *  meta 改选）。切模型后档位校验（clamp）在本件：当前值不在新可选集合 → onEffort 落到
 *  首个非 off（toggle 模型优先「开」= medium）；置灰（集合空）不动——切回可调模型时恢复。 */
export function ModelSeatView(props: {
  ctx: WebPartContext;
  model: string;
  effort: ReasoningEffort | null;
  catalog: ModelCatalog;
  onModel(next: string): void;
  onEffort(next: ReasoningEffort): void;
}): ReactNode {
  const { ctx, model, effort, catalog, onModel, onEffort } = props;
  const capability: ReasoningCapability =
    model === "" ? "none" : reasoningCapability(model.split("/")[0] ?? "");
  // 档位集合：模型级数据真源（catalog 条目的 reasoningOptions）；目录未到/无数据 → 形状表兜底
  const providerId = model === "" ? "" : (model.split("/")[0] ?? "");
  const modelId = model === "" ? "" : model.slice(providerId.length + 1);
  const modelOptions: ReasoningOption[] | undefined = catalog[providerId]?.models?.find(
    (m) => m.id === modelId,
  )?.reasoningOptions;
  const levels = useMemo(
    () => reasoningLevels(capability, modelOptions),
    [capability, modelOptions],
  );
  // toggle-only 模型（如 agnes）：两档文案「关/开」（「开」承载值 medium——server 枚举只认四值）。
  // 开关族且数据无 effort 档（含目录数据缺省）即按开关呈现
  const toggleOnly =
    (capability === "thinking" || capability === "enable" || capability === "template-enable") &&
    modelOptions?.some((o) => o.type === "effort") !== true;

  // D-109 零件槽：思考档下拉走槽上解析（第三方 replaceSlot("ui.select") 顶替、卸载回落官方件）
  const ThinkingSelect = slotPart(ctx, "ui.select", HeniraSelect);

  // 切模型后档位校验：当前值不在新可选集合 → clamp 到首个非 off（toggle 模型优先「开」=medium）
  useEffect(() => {
    if (levels.length === 0) return;
    const current = effort ?? "off";
    if (levels.includes(current)) return;
    const next = levels.includes("medium") ? "medium" : (levels.find((l) => l !== "off") ?? "off");
    onEffort(next);
  }, [effort, levels, onEffort]);

  return (
    <>
      <ModelSelect
        ctx={ctx}
        value={model}
        onChange={onModel}
        ariaLabel={ctx.t("composer.model")}
        direction="up"
        providers={catalog}
      />
      {/* 思考档：档位集合数据驱动（模型 reasoningOptions）——
          空集合（none/budget/形状未收录）置灰「—」；toggle-only 两档「关/开」；
          弹层 = HeniraSelect 自制面板（原生 select 系统菜单退场，基础件批 2026-11-20） */}
      {levels.length === 0 ? (
        <span
          className="henira-thinking-select"
          data-disabled="true"
          title={ctx.t("composer.thinking.none")}
        >
          <BrainGlyph size={14} />
          <span aria-hidden="true">—</span>
        </span>
      ) : (
        <span className="henira-thinking-select">
          <BrainGlyph size={14} />
          <ThinkingSelect
            ariaLabel={ctx.t("composer.thinking")}
            value={effort ?? "off"}
            direction="up"
            options={levels.map((level) => ({
              value: level,
              label: ctx.t(
                toggleOnly && level === "medium"
                  ? "composer.thinking.on"
                  : `composer.thinking.${level}`,
              ),
            }))}
            onChange={(next) => {
              onEffort(next as ReasoningEffort);
            }}
          />
        </span>
      )}
    </>
  );
}

/** 官方件薄壳（复用批）：读 ctx.composer（模型/档位状态、目录快照、会话级绑定写），
 *  settingsReady 门照旧（宿主模型/设置方法齐备才渲染控件）。 */
export const ModelSeat: WebPart = (ctx) => {
  const api = ctx.composer;
  if (api === undefined || !api.settingsReady) return null;
  return (
    <ModelSeatView
      ctx={ctx}
      model={api.model}
      effort={api.effort}
      catalog={api.catalog}
      onModel={api.setModel}
      onEffort={api.setEffort}
    />
  );
};
