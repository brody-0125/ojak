// 선이 서비스에 닿는 곳에 적는 역할(Provider, Consumer)의 자리
import type { Placed } from './geometry';
import { roleOf } from './graph';

/** 역할을 적는 태그의 크기. */
export const TAG = { w: 60, h: 15 };

/** 선의 양 끝에서 서비스에 닿는 쪽마다 역할을 적을 자리. 선의 간격이 태그보다 좁으면 옆 태그와 겹치지 않게 카드에서 떨어진 거리를 달리한다. */
export function tagsOf({ nodes, edges, tagged }: Placed) {
  const shapes = new Map(nodes.map((n) => [n.id, n.shape])),
    sides = new Map<string, { at: number; tag: { x: number; y: number } }[]>();
  const found = edges.flatMap((e) =>
    (['from', 'to'] as const)
      .filter((end) => ['service', 'group'].includes(shapes.get(e[end])!))
      .map((end) => {
        const [p, q] = end === 'from' ? e.points : [e.points.at(-1)!, e.points.at(-2)!],
          far = Math.hypot(q.x - p.x, q.y - p.y) || 1,
          [ux, uy] = [(q.x - p.x) / far, (q.y - p.y) / far],
          away = Math.abs(ux) * (TAG.w / 2) + Math.abs(uy) * (TAG.h / 2) + 10;
        const tag = { edge: e, role: roleOf(e.kind, end), x: p.x + ux * away, y: p.y + uy * away };
        const tall = Math.abs(ux) < 0.01;
        if (tall || (!tagged && Math.abs(uy) < 0.01)) {
          const key = JSON.stringify([e[end], tall, tall ? uy > 0 : ux > 0]);
          sides.set(key, [...(sides.get(key) ?? []), { at: tall ? p.x : p.y, tag }]);
        }
        return tag;
      }),
  );
  for (const [key, list] of sides) {
    const [, tall, ahead] = JSON.parse(key) as [string, boolean, boolean],
      sign = ahead ? 1 : -1;
    list
      .sort((a, b) => a.at - b.at)
      .forEach(({ tag }, i) => {
        if (tall) tag.y += sign * (i % 3) * (TAG.h + 1);
        else tag.x += sign * (i % 2) * (TAG.w + 2);
      });
  }
  return found;
}
