"use client";
/* eslint-disable @next/next/no-img-element -- local editor previews, not site images */

// The photo editor's grid. While a photo (or a file from Finder) is dragged over it, the other photos
// slide aside to show exactly what dropping would do. Photos are placed with transforms and keep
// their DOM order, so they can animate and the dragged one is never unmounted mid-drag.
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type ReactNode } from "react";
import styles from "@/app/photography/photography.module.css";
import { layoutGrid, nearestSpot, placeAt, type Mode, type Point, type Rect, type Shape } from "./grid-layout";

export type GridItem = Shape & { src: string; alt: string };

/** Stands in for files being dragged in from Finder, whose shapes aren't known until they're dropped. */
const INCOMING: Shape = { ref: "incoming", width: 3, height: 2 };

const TOOLBAR = 56;
/** Dragging this close to the top or bottom of the window scrolls the page, faster nearer the edge. */
const SCROLL_ZONE = 110;
const SCROLL_MAX = 28;

function scrollSpeed(y: number) {
  const up = TOOLBAR + SCROLL_ZONE - y;
  const down = y - (window.innerHeight - SCROLL_ZONE);
  const into = Math.min(1, Math.max(up, down, 0) / SCROLL_ZONE);
  return Math.round((up > down ? -1 : 1) * into * into * SCROLL_MAX);
}

/** A small picture under the pointer, so the dragged photo doesn't cover the grid. */
function setThumbnail(e: ReactDragEvent<HTMLElement>, shape: Shape) {
  const img = e.currentTarget.querySelector("img");
  if (!img?.complete || !img.naturalWidth) return;
  const scale = 170 / Math.max(shape.width, shape.height);
  const w = Math.round(shape.width * scale);
  const h = Math.round(shape.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w * 2;
  canvas.height = h * 2;
  canvas.style.cssText = `position:fixed;left:-1000px;top:0;width:${w}px;height:${h}px`;
  canvas.getContext("2d")?.drawImage(img, 0, 0, w * 2, h * 2);
  document.body.append(canvas);
  e.dataTransfer.setDragImage(canvas, w / 2, h / 2);
  window.setTimeout(() => canvas.remove(), 0);
}

type Props<T extends GridItem> = {
  /** The photos on screen, in order. */
  items: T[];
  mode: Mode;
  /** The photo being dragged, if any. */
  dragging: string | null;
  onDragging: (ref: string | null) => void;
  /** A photo was dropped: it goes to `index`. */
  onMove: (ref: string, index: number) => void;
  /** Files were dropped: they go in at `index`. */
  onFiles: (files: File[], index: number) => void;
  /** Ignore files while a dialog is open or something is saving. */
  disabled: boolean;
  /** Badges and buttons drawn over a photo; `n` is its position, from 1. */
  overlay: (item: T, n: number) => ReactNode;
  /** Shown when there are no photos. */
  empty: ReactNode;
};

export default function EditorGrid<T extends GridItem>(props: Props<T>) {
  const { items, mode, dragging, onDragging, overlay, empty } = props;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, single: false });
  // Files are over the window, and where the dragged photo or files would go (null: not over the grid).
  const [incoming, setIncoming] = useState(false);
  const [at, setAt] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, single: window.innerWidth < 768 });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const dragged = items.find((i) => i.ref === dragging);
  const moving: Shape | null = dragged ?? (incoming ? INCOMING : null);
  const shown: Shape[] = moving && at !== null ? placeAt<Shape>(items, moving, at) : items;
  const { rects, height } = layoutGrid(shown, mode, size.width, size.single);
  const numberOf = new Map(shown.map((p, i) => [p.ref, i + 1]));
  const gap = rects.get(INCOMING.ref);

  // The drag is followed on the window, not the photos: gaps, margins and the toolbar above the grid
  // all count, so there's nowhere to miss. Only the sidebar (left of the grid) is left alone.
  const latest = useRef({ ...props, moving, at, size });
  useLayoutEffect(() => {
    latest.current = { ...props, moving, at, size };
  });

  useEffect(() => {
    let pointer: Point | null = null;
    let frame = 0;
    let cache: { key: string; spots: Rect[] } | null = null;

    /** Where `shape` would end up at each position. */
    const spotsFor = (shape: Shape) => {
      const { items, mode, size } = latest.current;
      const key = [shape.ref, mode, size.width, size.single, ...items.map((i) => i.ref)].join("|");
      if (cache?.key !== key) {
        const count = items.filter((i) => i.ref !== shape.ref).length + 1;
        const spots = Array.from({ length: count }, (_, i) => layoutGrid(placeAt<Shape>(items, shape, i), mode, size.width, size.single).rects.get(shape.ref)!);
        cache = { key, spots };
      }
      return cache.spots;
    };

    const target = (shape: Shape, p: Point) => {
      const { left, top } = box.current!.getBoundingClientRect();
      const { items, at } = latest.current;
      const from = items.findIndex((i) => i.ref === shape.ref);
      return nearestSpot(spotsFor(shape), { x: p.x - left, y: p.y - top }, at ?? (from < 0 ? null : from));
    };

    const tick = () => {
      frame = 0;
      if (!pointer) return;
      const speed = scrollSpeed(pointer.y);
      const before = window.scrollY;
      if (speed) window.scrollBy(0, speed);
      const { moving } = latest.current;
      if (moving && window.scrollY !== before) setAt(target(moving, pointer));
      frame = requestAnimationFrame(tick);
    };

    const stop = () => {
      pointer = null;
      cancelAnimationFrame(frame);
      frame = 0;
      setAt(null);
    };

    /** What's being dragged over the grid: one of its photos, files, or nothing it takes. */
    const kindOf = (e: DragEvent) => {
      const { dragging, items } = latest.current;
      if (dragging) return items.some((i) => i.ref === dragging) ? "photo" : null;
      return e.dataTransfer?.types.includes("Files") ? "files" : null;
    };
    const overGrid = (e: DragEvent) => !!box.current && e.clientX >= box.current.getBoundingClientRect().left - 8;

    const onOver = (e: DragEvent) => {
      const kind = kindOf(e);
      if (!kind) return;
      const allowed = overGrid(e) && !(kind === "files" && latest.current.disabled);
      if (!allowed) {
        if (kind === "files") {
          // Refuse it, rather than let the browser open the file in place of the editor.
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
          setIncoming(false);
        }
        stop();
        return;
      }
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = kind === "files" ? "copy" : "move";
      if (kind === "files") setIncoming(true);
      pointer = { x: e.clientX, y: e.clientY };
      const { items, dragging } = latest.current;
      setAt(target(kind === "files" ? INCOMING : items.find((i) => i.ref === dragging)!, pointer));
      if (!frame) frame = requestAnimationFrame(tick);
    };

    const onDrop = (e: DragEvent) => {
      const kind = kindOf(e);
      if (!kind || !overGrid(e)) return;
      e.preventDefault();
      const { items, dragging, onMove, onFiles, onDragging, disabled } = latest.current;
      const p = { x: e.clientX, y: e.clientY };
      if (kind === "photo") {
        onMove(dragging!, target(items.find((i) => i.ref === dragging)!, p));
        onDragging(null);
      } else if (!disabled && e.dataTransfer?.files.length) {
        onFiles(Array.from(e.dataTransfer.files), target(INCOMING, p));
      }
      setIncoming(false);
      stop();
    };

    // Left the window (a dragged photo can come back; files may not).
    const onLeave = (e: DragEvent) => {
      // Safari never sets relatedTarget, so check the pointer too.
      const { clientX: x, clientY: y } = e;
      if (e.relatedTarget || (x > 0 && y > 0 && x < window.innerWidth && y < window.innerHeight)) return;
      setIncoming(false);
      stop();
    };

    // Entering an element counts too: Chrome drops nothing if the photo is let go right after
    // crossing an edge (or after one slides under the pointer) unless dragenter is accepted.
    window.addEventListener("dragenter", onOver);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragend", stop);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("dragenter", onOver);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragend", stop);
    };
  }, []);

  const place = (r: Rect) => ({ width: r.w, height: r.h, transform: `translate(${r.x}px, ${r.y}px)` });

  return (
    <div className={`${styles.photographyGridContainer} relative min-h-[60vh]`}>
      {!items.length && !gap && empty}
      <div ref={box} className="relative" style={{ height }}>
        {size.width > 0 &&
          // Kept in a fixed DOM order: moving a node would cut off its animation, and the drag.
          [...items]
            .sort((a, b) => (a.ref < b.ref ? -1 : 1))
            .map((item) => (
              <div
                key={item.ref}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/x-photo", item.ref);
                  e.dataTransfer.effectAllowed = "move";
                  setThumbnail(e, item);
                  onDragging(item.ref);
                }}
                onDragEnd={() => onDragging(null)}
                className={`group absolute left-0 top-0 cursor-grab transition-transform duration-200 ease-out active:cursor-grabbing motion-reduce:transition-none ${
                  dragging === item.ref ? "z-10 outline-3 -outline-offset-3 outline-[#9AA86A]" : ""
                }`}
                style={place(rects.get(item.ref)!)}
              >
                <div className={dragging === item.ref ? "h-full opacity-40" : "h-full"}>
                  <img src={item.src} alt={item.alt} loading="lazy" draggable={false} className="block h-full w-full object-cover" />
                </div>
                {overlay(item, numberOf.get(item.ref) ?? 0)}
              </div>
            ))}
        {gap && (
          <div
            className="pointer-events-none absolute left-0 top-0 flex items-center justify-center border-3 border-dashed border-[#9AA86A] bg-[#C3CE9D]/30"
            style={place(gap)}
          >
            <span className="rounded bg-[#424242] px-3 py-1.5 text-[12px] font-bold text-white" style={{ fontFamily: "Helvetica, Arial, sans-serif" }}>
              Add here (#{numberOf.get(INCOMING.ref)})
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
