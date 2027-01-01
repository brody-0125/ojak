// 맵의 확대와 이동. 무엇을 그리는지는 모르고, 보이는 범위만 다룬다.
import type { Box } from '@/lib/map/geometry';
import type { Viewport } from '@xyflow/react';
/** 처음 보여 줄 곳과 가장 작은 배율. 배율은 화면 1픽셀에 담는 맵의 길이다. */
export type Start = { x: number; y: number; most: number };
/** 이만큼만 더 줄이면 모두 들어오는 맵은 글자가 조금 작아져도 모두 보여 준다. */
const NEARLY = 1.25;
type Edges = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
const covers = (a: Edges, b: Edges) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
export function viewport(map: HTMLElement, changed: (view: Box) => void) {
  let box: Box = { x: 0, y: 0, w: 1, h: 1 },
    view = { ...box },
    start: Start | undefined,
    touched = false;
  const last = { width: 0 };
  const draw = () => {
    last.width = map.getBoundingClientRect().width;
    changed(view);
  };
  /** 맵 위에 떠 있는 버튼과 작은 맵 */
  const over = [...map.parentElement!.querySelectorAll('[data-over]')];

  function zoom(times: number) {
    const width = map.getBoundingClientRect().width;
    const w = Math.min(Math.max(view.w / times, 200), Math.max(box.w, width) * 3);
    const h = (view.h * w) / view.w;
    view = { x: view.x + (view.w - w) / 2, y: view.y + (view.h - h) / 2, w, h };
    touched = true;
    draw();
  }
  map.addEventListener('dragstart', (e) => e.preventDefault());
  /** 노드가 적어도 글자가 지나치게 커지지는 않게 한다. from이 있으면 글자를 읽을 수 있는 크기에서 멈추고 그곳을 가운데에 둔다. */
  function fit(from?: Start) {
    const { width, height, top } = map.getBoundingClientRect(),
      bars = over.map((x) => x.getBoundingClientRect()).filter((r) => r.height && r.top - top < height / 2),
      above = Math.max(0, ...bars.map((r) => r.bottom - top)),
      all = Math.max((box.w + 40) / width, (box.h + 40) / (height - above), 0.9),
      scale = from && all > from.most * NEARLY ? from.most : all,
      w = width * scale,
      h = height * scale;
    // 맵이 화면보다 크면 빈 곳이 보이지 않게 맵의 가장자리에서 멈춘다.
    const place = (low: number, size: number, shown: number, at: number) =>
      size + 40 <= shown
        ? low + size / 2 - shown / 2
        : Math.min(Math.max(at - shown / 2, low - 20), low + size + 20 - shown);
    view = { w, h, x: place(box.x, box.w, w, from?.x ?? 0), y: place(box.y, box.h, h, from?.y ?? 0) };
    // 모두 들어오는 맵은 위쪽 버튼에 가리지 않는 자리까지 내린다.
    if (scale === all) view.y = Math.min(view.y, box.y - 20 - above * scale);
    draw();
  }
  return {
    zoom,
    /** 새로 그린 맵을 연다. */
    open(next: Box, from: Start) {
      box = next;
      start = from;
      touched = false;
      fit(from);
    },
    /** 모두 보이게 한다. */
    fit() {
      start = undefined;
      touched = false;
      fit();
    },
    /** 화면 크기가 바뀌면, 직접 움직인 뒤에는 보던 곳과 배율을 지킨다. */
    resized() {
      if (!touched) return fit(start);
      const { width, height } = map.getBoundingClientRect(),
        scale = Math.max(view.w / (last.width || width), 0.01),
        [w, h] = [width * scale, height * scale];
      view = { w, h, x: view.x + (view.w - w) / 2, y: view.y + (view.h - h) / 2 };
      draw();
    },
    /** 키보드로 옮겨 간 카드가 화면 밖에 있거나 맵 위의 버튼에 가리면 가운데로 옮긴다. */
    reveal(n: Box) {
      const r = map.getBoundingClientRect(),
        k = r.width / view.w,
        card = {
          left: r.left + (n.x - n.w / 2 - view.x) * k,
          right: r.left + (n.x + n.w / 2 - view.x) * k,
          top: r.top + (n.y - n.h / 2 - view.y) * k,
          bottom: r.top + (n.y + n.h / 2 - view.y) * k,
        };
      const inside = card.left >= r.left && card.right <= r.right && card.top >= r.top && card.bottom <= r.bottom;
      if (!inside || over.some((x) => covers(x.getBoundingClientRect(), card))) this.center(n.x, n.y);
    },
    /** 화살표 키로 움직인다. 한 번에 보이는 너비의 1/8을 간다. */
    pan(x: number, y: number) {
      const step = Math.min(view.w, view.h) / 8;
      view = { ...view, x: view.x + x * step, y: view.y + y * step };
      touched = true;
      draw();
    },
    extend(next: Box) {
      box = next;
      changed(view);
    },
    center(x: number, y: number) {
      view = { ...view, x: x - view.w / 2, y: y - view.h / 2 };
      touched = true;
      draw();
    },
    panTo({ x, y, zoom }: Viewport) {
      const { width, height } = map.getBoundingClientRect();
      view = { x: -x / zoom, y: -y / zoom, w: width / zoom, h: height / zoom };
      touched = true;
      draw();
    },
  };
}
