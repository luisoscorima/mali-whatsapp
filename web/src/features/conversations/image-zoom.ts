import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';

/** Zoom y desplazamiento de los comprobantes. Mismo archivo en MALI ONE (`lib`) y mali-whatsapp (`features/conversations`): cambiar los dos. */
export const MAX_ZOOM = 5;
type Point = { x: number; y: number };
export type View = Point & { scale: number };
type Size = { width: number; height: number };
const FIT: View = { scale: 1, x: 0, y: 0 };
/** Lo que se puede pasar del borde, para que los botones no tapen el final de la imagen. */
const MARGIN = 72;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Multiplica el zoom dejando quieto el punto `at` (medido desde el centro), mueve `by` y no deja perder la imagen de vista. */
export function moveView(view: View, factor: number, at: Point, by: Point, image: Size, stage: Size): View {
  const scale = clamp(view.scale * factor, 1, MAX_ZOOM);
  if (scale === 1) return FIT;
  const axis = (position: number, point: number, move: number, size: number, room: number) => {
    const limit = Math.max(0, (size * scale - room) / 2 + MARGIN);
    return clamp(point - (point - position) * (scale / view.scale) + move, -limit, limit);
  };
  return {
    scale,
    x: axis(view.x, at.x, by.x, image.width, stage.width),
    y: axis(view.y, at.y, by.y, image.height, stage.height),
  };
}

/**
 * Rueda o pellizco: zoom donde se apunta. Doble clic: acerca o vuelve. Arrastrar o flechas: mover. «+», «-» y «0»: zoom.
 * Un clic fuera de la imagen llama a `onClose`; soltar un arrastre, no. Montarlo solo con el visor abierto.
 */
export function useImageZoom(onClose: () => void) {
  const [view, setView] = useState(FIT);
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef({ onImage: false, moved: 0, lastTap: 0 });

  const center = (): Point => {
    const box = stage.current!.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  };
  const fromCenter = (point: Point): Point => { const c = center(); return { x: point.x - c.x, y: point.y - c.y }; };
  const move = (factor: number, at: Point = { x: 0, y: 0 }, by: Point = { x: 0, y: 0 }) => {
    const img = image.current, box = stage.current;
    if (!img || !box) return;
    const size = { width: img.offsetWidth, height: img.offsetHeight }, room = { width: box.clientWidth, height: box.clientHeight };
    setView(current => moveView(current, factor, at, by, size, room));
  };
  const reset = () => setView(FIT);

  useEffect(() => {
    const box = stage.current;
    // Nativo: React registra la rueda como pasiva y no deja frenar el zoom de la página.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
      // Con ctrlKey llega el pellizco del touchpad, en pasos mucho más chicos.
      move(Math.exp(-clamp(delta, -100, 100) * (event.ctrlKey ? 0.01 : 0.002)), fromCenter({ x: event.clientX, y: event.clientY }));
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const step = 80;
      const action: Record<string, () => void> = {
        '+': () => move(1.5), '=': () => move(1.5), '-': () => move(1 / 1.5), '0': reset,
        ArrowUp: () => move(1, undefined, { x: 0, y: step }), ArrowDown: () => move(1, undefined, { x: 0, y: -step }),
        ArrowLeft: () => move(1, undefined, { x: step, y: 0 }), ArrowRight: () => move(1, undefined, { x: -step, y: 0 }),
      };
      if (!action[event.key]) return;
      event.preventDefault();
      action[event.key]();
    };
    box?.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    return () => { box?.removeEventListener('wheel', onWheel); window.removeEventListener('keydown', onKey); };
  }, []);

  const release = (event: PointerEvent) => { pointers.current.delete(event.pointerId); };
  return {
    zoom: Math.round(view.scale * 100),
    zoomIn: () => move(1.5),
    zoomOut: () => move(1 / 1.5),
    reset,
    imageProps: {
      ref: image,
      draggable: false,
      style: { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, cursor: view.scale > 1 ? 'grab' : 'zoom-in' } as CSSProperties,
    },
    stageProps: {
      ref: stage,
      style: { touchAction: 'none', userSelect: 'none', overflow: 'hidden' } as CSSProperties,
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (event.button) return;
        if (!pointers.current.size) Object.assign(gesture.current, { onImage: event.target === image.current, moved: 0 });
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        const before = pointers.current.get(event.pointerId);
        if (!before) return;
        const now = { x: event.clientX, y: event.clientY };
        const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
        const by = { x: now.x - before.x, y: now.y - before.y };
        gesture.current.moved += Math.hypot(by.x, by.y) + (other ? 10 : 0);
        pointers.current.set(event.pointerId, now);
        if (!other) return move(1, undefined, by);
        const gap = (point: Point) => Math.max(1, Math.hypot(point.x - other.x, point.y - other.y));
        move(gap(now) / gap(before), fromCenter({ x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 }), { x: by.x / 2, y: by.y / 2 });
      },
      onPointerUp: release,
      onPointerCancel: release,
      onClick: (event: MouseEvent<HTMLDivElement>) => {
        const { onImage, moved, lastTap } = gesture.current;
        if (moved > 6) return;
        // El segundo clic de un doble clic sobre la miniatura no debe cerrar lo recién abierto.
        if (!onImage) { if (event.detail < 2) onClose(); return; }
        const double = event.timeStamp - lastTap < 350;
        gesture.current.lastTap = double ? 0 : event.timeStamp;
        if (!double) return;
        if (view.scale > 1) reset();
        else move(2.5, fromCenter({ x: event.clientX, y: event.clientY }));
      },
    },
  };
}
