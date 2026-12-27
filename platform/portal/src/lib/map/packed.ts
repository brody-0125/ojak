// 서버가 미리 배치한 자리를 좌표만 담아 보내고, 브라우저가 되돌린다.
import { around, type Placed } from './geometry';
import { type Graph, keyOf } from './graph';
import { readable } from './layout';

/** 미리 배치한 자리. 노드와 선은 graph()가 같은 순서로 다시 만들므로 좌표만 둔다. */
export type Packed = { nodes: number[]; lines: number[][] };
export const pack = (p: Placed): Packed => ({
  nodes: p.nodes.flatMap((n) => [n.x, n.y, n.w, n.h]),
  lines: p.edges.map((e) => e.points.flatMap((x) => [Math.round(x.x), Math.round(x.y)])),
});
export const unpack = ({ nodes, lines }: Graph, p: Packed): Placed => ({
  ...around(
    nodes.map((n, i) => ({
      ...n,
      x: p.nodes[i * 4],
      y: p.nodes[i * 4 + 1],
      w: p.nodes[i * 4 + 2],
      h: p.nodes[i * 4 + 3],
    })),
  ),
  edges: lines.map((l, i) => ({
    ...l,
    points: Array.from({ length: p.lines[i].length / 2 }, (_, k) => ({
      x: p.lines[i][k * 2],
      y: p.lines[i][k * 2 + 1],
    })),
  })),
  tagged: readable(lines),
});

/** 자리는 그대로 두고 일부만 남긴다. */
export function cut(whole: Placed, { nodes, lines }: Graph): Placed {
  const kept = new Map(nodes.map((n) => [n.id, n])),
    left = new Set(lines.map(keyOf));
  return {
    ...around(whole.nodes.filter((n) => kept.has(n.id))),
    edges: whole.edges.filter((e) => left.has(keyOf(e))),
    tagged: whole.tagged,
  };
}
