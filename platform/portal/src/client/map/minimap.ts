// 맵이 화면보다 클 때 지금 보는 곳을 알려 주는 작은 맵
import { need, svg } from '@/client/dom';
import type { Box, Placed } from '@/lib/map/geometry';

export function minimap(root: SVGSVGElement, center: (x: number, y: number) => void) {
  const frame = need<SVGElement>('[data-window]', root);
  let whole: Box | undefined;

  const jump = (e: PointerEvent) => {
    if (e.type === 'pointerdown') root.setPointerCapture(e.pointerId);
    else if (!root.hasPointerCapture(e.pointerId)) return;
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(root.getScreenCTM()!.inverse());
    center(at.x, at.y);
  };
  root.addEventListener('pointerdown', jump);
  root.addEventListener('pointermove', jump);

  return {
    draw(now: Placed, focus: string) {
      whole = now.nodes.length ? now.box : undefined;
      need('[data-mini]', root).replaceChildren(
        ...now.nodes.map((n) =>
          svg('rect', {
            class: n.id === focus ? 'fill-accent' : 'fill-line',
            x: n.x - n.w / 2,
            y: n.y - n.h / 2,
            width: n.w,
            height: n.h,
          }),
        ),
      );
      root.setAttribute('viewBox', `${now.box.x} ${now.box.y} ${now.box.w} ${now.box.h}`);
    },
    /** 전체가 다 보이면 숨긴다. */
    follow(view: Box) {
      const all =
        !whole ||
        (view.x <= whole.x + 1 &&
          view.y <= whole.y + 1 &&
          view.x + view.w >= whole.x + whole.w - 1 &&
          view.y + view.h >= whole.y + whole.h - 1);
      root.toggleAttribute('hidden', all);
      if (all) return;
      for (const [name, value] of Object.entries({ x: view.x, y: view.y, width: view.w, height: view.h }))
        frame.setAttribute(name, String(value));
    },
  };
}
