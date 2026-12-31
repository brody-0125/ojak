// 배치한 맵의 좌표와 도형. 배치하는 방법은 모른다.
import type { Line, Node } from './graph';

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
/** tagged는 선마다 역할을 적을 자리를 두었는지를 뜻한다. */
export type Placed = {
  nodes: (Node & Box)[];
  edges: (Line & { points: Point[] })[];
  groups: ({ id: string } & Box)[];
  box: Box;
  tagged: boolean;
};
/** 묶음의 여백과 제목의 높이 */
export const PAD = 12;
export const TITLE = 20;

/** 노드의 자리로 묶음과 전체 상자를 구한다. 노드를 끌어서 옮기면 다시 계산한다. */
export function around(nodes: Placed['nodes']) {
  if (!nodes.length) return { nodes, groups: [], box: { x: 0, y: 0, w: 1, h: 1 } };
  const cover = (list: Placed['nodes']): Box => {
    const x = Math.min(...list.map((n) => n.x - n.w / 2)),
      y = Math.min(...list.map((n) => n.y - n.h / 2));
    return {
      x,
      y,
      w: Math.max(...list.map((n) => n.x + n.w / 2)) - x,
      h: Math.max(...list.map((n) => n.y + n.h / 2)) - y,
    };
  };
  const grow = (b: Box, by: number, top = by) => ({ x: b.x - by, y: b.y - top, w: b.w + by * 2, h: b.h + by + top });
  const groups = [...new Set(nodes.map((n) => n.group))]
    .filter(Boolean)
    .map((id) => ({ id, ...grow(cover(nodes.filter((n) => n.group === id)), PAD, PAD + TITLE) }));
  return { nodes, groups, box: grow(cover(nodes), groups.length ? PAD * 2 : 6, groups.length ? PAD * 2 + TITLE : 6) };
}

/** 옮긴 노드에 닿은 선은 두 노드의 가장자리를 곧게 잇는다. */
export const straight = (from: Box, to: Box): Point[] => [side(from, to), side(to, from, 1)];
/** a의 가운데에서 b로 향할 때 a의 가장자리와 만나는 곳. */
function side(a: Box, b: Box, gap = 0): Point {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    k = Math.min((a.w / 2 + gap) / (Math.abs(dx) || 1e-9), (a.h / 2 + gap) / (Math.abs(dy) || 1e-9), 1);
  return { x: a.x + dx * k, y: a.y + dy * k };
}
/** 꺾이는 곳은 둥글게 그려 교차하는 선과 구분한다. */
export const path = (points: Point[]) =>
  points
    .map((p, i) => {
      const [a, b] = [points[i - 1], points[i + 1]];
      if (!a) return `M${p.x},${p.y}`;
      if (!b) return `L${p.x},${p.y}`;
      const toward = (q: Point) => {
        const far = Math.hypot(q.x - p.x, q.y - p.y) || 1,
          k = Math.min(5, far / 2) / far;
        return `${+(p.x + (q.x - p.x) * k).toFixed(1)},${+(p.y + (q.y - p.y) * k).toFixed(1)}`;
      };
      return `L${toward(a)}Q${p.x},${p.y} ${toward(b)}`;
    })
    .join('');
