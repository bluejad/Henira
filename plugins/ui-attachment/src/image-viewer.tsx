// 全屏图片查看器（D-108 附件图点击面，2026-12-25 用户拍板「不能被弹窗框拘束住」）：
// 黑遮罩盖满整个视口、图片居中适配（fit=contain 不放大）、滚轮以光标为锚缩放
// （scale 钳 [0.5,3]、ZCode ImagePreviewSurface 同系数 exp(-Δ×0.002)）、放大超屏后
// 拖拽平移（边界钳——图不能被拖出视口）、双击回适配；Esc / 点空白 / 关闭钮退出。
// 多图（2026-12-25 补齐批，[zcode] ImagePreviewDialog「只含图片，可左右切换」同语义）：
// ← → 键 / 两侧箭头钮循环切换，换图回适配态；计数 n/N。
// 经 body portal 渲染：挂在会话树里时带 transform 的祖先会把 fixed 全屏困在自己盒内
// ——「混在对话中」事故根因，[dsh] ImageLightbox docstring 同款防（createPortal 先例
// confirm-dialog.tsx）。交互参照 [zcode] image-preview-editor/ImagePreviewSurface.tsx，
// 形状自写（无 tailwind/radix）。

import type React from "react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface Point {
  x: number;
  y: number;
}

interface Transform {
  scale: number;
  offset: Point;
}

const ZERO: Point = { x: 0, y: 0 };
const SCALE_MIN = 0.5;
const SCALE_MAX = 3;

export interface ViewerImage {
  src: string;
  alt: string;
}

/** 平移边界钳：缩放后图片超出视口才能拖，且拖不出视口（ZCode clampOffset 同语义） */
function clampOffset(
  offset: Point,
  scale: number,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): Point {
  const limitX = Math.max(0, (size.width * scale - viewport.width) / 2);
  const limitY = Math.max(0, (size.height * scale - viewport.height) / 2);
  return {
    x: Math.max(-limitX, Math.min(limitX, offset.x)),
    y: Math.max(-limitY, Math.min(limitY, offset.y)),
  };
}

export function ImageViewer({
  images,
  index,
  onIndexChange,
  closeLabel,
  prevLabel,
  nextLabel,
  onClose,
}: {
  /** 图集（单图 = 单元素数组——切换面按长度启用） */
  images: readonly ViewerImage[];
  index: number;
  /** 循环切换由本件算好下标回调（宿主持有 viewer 状态） */
  onIndexChange(next: number): void;
  closeLabel: string;
  /** 多图切换钮的取字（多图才渲染） */
  prevLabel: string;
  nextLabel: string;
  onClose: () => void;
}): ReactNode {
  const stageRef = useRef<HTMLDivElement>(null);
  const current = images[index] ?? images[0];
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [transform, setTransform] = useState<Transform>({ scale: 1, offset: ZERO });
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<{ start: Point; offset: Point; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  // ref 镜像：wheel/pointer 原生监听读「当下」值不重订阅（ZCode useEffectEvent 同意图）
  const transformRef = useRef(transform);
  transformRef.current = transform;
  const sizeRef = useRef({ width: 0, height: 0 });
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const fit = Math.min(
    1,
    viewport.width / (natural.width || 1),
    viewport.height / (natural.height || 1),
  );
  const size = { width: natural.width * fit, height: natural.height * fit };
  sizeRef.current = size;
  const canPan =
    size.width * transform.scale > viewport.width + 1 ||
    size.height * transform.scale > viewport.height + 1;

  const applyTransform = useCallback((value: Transform): void => {
    // updater 只借「拿到最新 state」的原子性；钳制基准全来自 value（scale 钳完再钳 offset）
    setTransform((_current) => {
      const scale = Math.max(SCALE_MIN, Math.min(SCALE_MAX, value.scale));
      return {
        scale,
        offset: clampOffset(value.offset, scale, sizeRef.current, viewportRef.current),
      };
    });
  }, []);

  /** 换图（循环）：下标回调 + 本地态复位（尺寸未知回占位、变换回适配） */
  const goto = useCallback(
    (delta: number): void => {
      if (images.length < 2) return;
      onIndexChange((index + delta + images.length) % images.length);
      setNatural({ width: 0, height: 0 });
      setTransform({ scale: 1, offset: ZERO });
    },
    [images.length, index, onIndexChange],
  );

  // 视口尺寸（ResizeObserver——窗口缩放后重算 fit 与钳制；无该 API 的环境一次性量取）
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const measure = (): void => {
      setViewport({ width: stage.clientWidth, height: stage.clientHeight });
    };
    if (typeof ResizeObserver === "undefined") {
      measure();
      return undefined;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    measure();
    return () => observer.disconnect();
  }, []);

  // 尺寸/视口变化后把平移钳回边界（拖到边上再缩小，图不悬空）
  const sizeWidth = size.width;
  const sizeHeight = size.height;
  const viewportWidth = viewport.width;
  const viewportHeight = viewport.height;
  // biome-ignore lint/correctness/useExhaustiveDependencies: size/viewport 每渲染新对象——只跟四个标量尺寸走
  useEffect(() => {
    setTransform((current) => ({
      ...current,
      offset: clampOffset(current.offset, current.scale, size, viewport),
    }));
  }, [sizeWidth, sizeHeight, viewportWidth, viewportHeight]);

  // 滚轮缩放（非被动监听——React 委托 wheel 默认 passive，拦不住页面滚动；ZCode 同款）
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const onWheel = (event: WheelEvent): void => {
      if (natural.width === 0) return;
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const delta = Math.max(-300, Math.min(300, event.deltaY * (event.deltaMode === 1 ? 16 : 1)));
      const current = transformRef.current;
      const next = Math.max(
        SCALE_MIN,
        Math.min(SCALE_MAX, current.scale * Math.exp(-delta * 0.002)),
      );
      const anchor = {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      };
      // 光标锚缩放：光标下的图像点缩放前后保持在同一屏幕位置
      const ratio = next / current.scale;
      applyTransform({
        scale: next,
        offset: {
          x: anchor.x + (current.offset.x - anchor.x) * ratio,
          y: anchor.y + (current.offset.y - anchor.y) * ratio,
        },
      });
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [applyTransform, natural.width]);

  // Esc 关闭 + ← → 切图（捕获级——抢在页面其它按键语义前；dsh ImageLightbox 同款防）
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (images.length > 1 && event.key === "ArrowLeft") goto(-1);
      if (images.length > 1 && event.key === "ArrowRight") goto(1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, goto, images.length]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || natural.width === 0) return;
    // 拖拽手势只属于舞台：来自切换/关闭钮的 pointerdown 不捕获指针——否则后续 click
    // 被重定向到根、钮的 onClick 不触发、根 onBackdropClick 判为点空白 = 关闭查看器
    // （2026-12-25 用户「点翻页箭头整个关闭」根因；键盘 ←→ 不走 pointer 序列所以单测
    // 没拦住）
    if ((event.target as Element).closest?.(".henira-img-viewer-nav, .henira-img-viewer-close")) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    gesture.current = {
      start: { x: event.clientX, y: event.clientY },
      offset: transformRef.current.offset,
      moved: false,
    };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const g = gesture.current;
    if (g === null) return;
    const dx = event.clientX - g.start.x;
    const dy = event.clientY - g.start.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) g.moved = true;
    const current = transformRef.current;
    if (
      size.width * current.scale <= viewport.width + 1 &&
      size.height * current.scale <= viewport.height + 1
    ) {
      return; // 适配内没有可平移的余量
    }
    applyTransform({
      scale: current.scale,
      offset: { x: g.offset.x + dx, y: g.offset.y + dy },
    });
  };
  const onPointerEnd = (event: React.PointerEvent<HTMLDivElement>): void => {
    const g = gesture.current;
    if (g === null) return;
    if (g.moved) suppressClick.current = true;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    gesture.current = null;
    setDragging(false);
  };

  // 空白点击关闭：命中图片/关闭钮不关；刚拖完松手的 click 不当关闭
  const onBackdropClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const target = event.target as Element;
    if (
      target.closest(".henira-img-viewer-surface, .henira-img-viewer-nav, .henira-img-viewer-close")
    ) {
      return;
    }
    onClose();
  };

  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: 点空白关闭是鼠标辅助行为，键盘走 Esc 捕获监听（role=dialog 已带交互语义）
    <div
      className="henira-img-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={current.alt}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClick={onBackdropClick}
      onDoubleClick={() => {
        applyTransform({ scale: 1, offset: ZERO });
      }}
    >
      <div className="henira-img-viewer-stage" ref={stageRef}>
        <div
          className="henira-img-viewer-surface"
          style={{
            width: natural.width === 0 ? undefined : size.width,
            height: natural.width === 0 ? undefined : size.height,
            transform: `translate(-50%, -50%) translate(${transform.offset.x}px, ${transform.offset.y}px) scale(${transform.scale})`,
            cursor: canPan ? (dragging ? "grabbing" : "grab") : undefined,
          }}
        >
          <img
            key={current.src}
            src={current.src}
            alt={current.alt}
            draggable={false}
            onLoad={(event) => {
              setNatural({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              });
            }}
          />
        </div>
      </div>
      {images.length > 1 ? (
        <>
          <button
            type="button"
            className="henira-img-viewer-nav henira-img-viewer-nav-prev"
            aria-label={prevLabel}
            title={prevLabel}
            onClick={(event) => {
              event.stopPropagation();
              goto(-1);
            }}
          >
            ‹
          </button>
          <button
            type="button"
            className="henira-img-viewer-nav henira-img-viewer-nav-next"
            aria-label={nextLabel}
            title={nextLabel}
            onClick={(event) => {
              event.stopPropagation();
              goto(1);
            }}
          >
            ›
          </button>
          <span className="henira-img-viewer-count">
            {index + 1}/{images.length}
          </span>
        </>
      ) : null}
      <button
        type="button"
        className="henira-img-viewer-close"
        aria-label={closeLabel}
        title={closeLabel}
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
      >
        ✕
      </button>
    </div>,
    document.body,
  );
}
