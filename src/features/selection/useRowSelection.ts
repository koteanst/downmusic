import { useEffect, useRef, type PointerEvent } from "react";

// Rebuild the range from the initial selection so dragging back undoes only this gesture.
export function useRowSelection<T>(ids: T[], selected: T[], change: (next: T[]) => void) {
  const cancel = useRef(() => {});
  useEffect(() => () => cancel.current(), []);
  function onPointerDown(event: PointerEvent<HTMLTableSectionElement>) {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || event.pointerType !== "mouse" || target.closest("button,a,img,select,label"))
      return;
    const row = target.closest("tr");
    const body = event.currentTarget;
    const box = body.closest<HTMLElement>(".result-table");
    if (!row || !box || !ids.length) return;
    event.preventDefault();
    cancel.current();
    const pointer = event.pointerId;
    body.setPointerCapture(pointer);
    const start = row.sectionRowIndex;
    const add = !selected.includes(ids[start]);
    let last = -1,
      frame = 0,
      y = event.clientY;
    function select(end: number) {
      if (end === last) return;
      last = end;
      const next = new Set(selected);
      for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
        if (add) next.add(ids[i]);
        else next.delete(ids[i]);
      }
      change([...next]);
    }
    function updateRange(scroll: boolean) {
      if (!body.isConnected || !body.offsetHeight) {
        stop();
        return;
      }
      const bounds = box!.getBoundingClientRect();
      const top = bounds.top + (box!.querySelector("thead")?.getBoundingClientRect().height ?? 0);
      const dy = y < top + 20 ? -10 : y > bounds.bottom - 20 ? 10 : 0;
      if (scroll && dy) box!.scrollTop += dy;
      const hit = document
        .elementFromPoint(
          Math.max(bounds.left + 5, Math.min(bounds.right - 22, event.clientX)),
          Math.max(top + 1, Math.min(bounds.bottom - 3, y)),
        )
        ?.closest("tr");
      if (hit && hit.parentElement === body) select(hit.sectionRowIndex);
    }
    function tick() {
      updateRange(true);
      if (body.hasPointerCapture(pointer)) frame = requestAnimationFrame(tick);
    }
    function move(e: globalThis.PointerEvent) {
      y = e.clientY;
      updateRange(false);
    }
    function stop() {
      cancelAnimationFrame(frame);
      body.removeEventListener("pointermove", move);
      body.removeEventListener("lostpointercapture", stop);
      window.removeEventListener("blur", stop);
      if (body.hasPointerCapture(pointer)) body.releasePointerCapture(pointer);
    }
    cancel.current = stop;
    body.addEventListener("pointermove", move);
    body.addEventListener("lostpointercapture", stop);
    window.addEventListener("blur", stop);
    select(start);
    frame = requestAnimationFrame(tick);
  }
  return { onPointerDown, className: "selectable" };
}
