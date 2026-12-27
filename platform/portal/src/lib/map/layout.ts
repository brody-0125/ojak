// 서비스 맵의 배치. 전체는 서버에서, 고른 부분은 브라우저에서 배치한다.
import dagre from '@dagrejs/dagre';
import { around, type Box, PAD, type Placed, type Point, TITLE } from './geometry';
import { type Graph, keyOf, type Line, type Node } from './graph';
import { route } from './route';
import { TAG } from './tags';

/** 브라우저에서 바로 배치할 수 있는 크기. 더 크면 화면이 멈춘 것처럼 보인다. */
export const small = ({ nodes, lines }: Graph) => nodes.length <= 120 && lines.length <= 250;
/** 서버가 전체를 배치해 두는 크기. */
export const drawable = ({ nodes, lines }: Graph) => nodes.length > 0 && nodes.length <= 160 && lines.length <= 400;
/** 서버가 배치를 다시 해 보는 횟수. 한 번에 드는 시간이 선의 수에 따라 늘어나므로, 선이 많을수록 줄여 사본을 만드는 시간이 끝없이 늘지 않게 한다. */
export const rounds = ({ lines }: Graph) => Math.max(1, Math.min(16, Math.floor(500 / Math.max(lines.length, 1))));
export const sizeOf = (n: Node) => ({
  w: n.head ? 270 : n.sub && n.shape === 'service' ? 216 : n.shape === 'group' ? 160 : 136,
  h: n.head && n.sub ? 66 : n.head || n.sub ? 48 : 36,
});
const ROOM = 32;
/** 선이 많지 않아 태그를 모두 보여 줄 수 있는지 */
export const readable = (lines: Line[]) => lines.length <= 40;

/** 읽기 어려운 정도. 선이 교차하는 횟수에, 나란히 포개지는 곳과 맵의 크기를 더한다. 넓은 맵은 화면에 다 들어오지 않는다. */
function tangle({ edges, box }: Placed) {
  const flat: [number, number, number, number][] = [],
    tall: typeof flat = [];
  edges.forEach((e, i) =>
    e.points.slice(1).forEach((b, k) => {
      const a = e.points[k];
      if (a.y === b.y) flat.push([i, a.y, Math.min(a.x, b.x), Math.max(a.x, b.x)]);
      else tall.push([i, a.x, Math.min(a.y, b.y), Math.max(a.y, b.y)]);
    }),
  );
  let sum = (box.w + box.h) / 120;
  for (const [i, y, x1, x2] of flat)
    for (const [j, x, y1, y2] of tall) if (i !== j && x > x1 && x < x2 && y > y1 && y < y2) sum += 1;
  for (const list of [flat, tall])
    list.forEach(([i, at, a1, a2], k) => {
      for (const [j, to, b1, b2] of list.slice(k + 1))
        if (i !== j && Math.abs(at - to) < 4 && Math.min(a2, b2) - Math.max(a1, b1) > 8) sum += 50;
    });
  return sum;
}

/**
 * dagre는 넣는 순서에 따라 다른 배치를 내놓으므로, 순서를 바꿔 tries번 배치하고 선이 가장 적게 교차하는 것을 고른다.
 * 링크를 받은 사람도 같은 배치를 보도록, 섞는 순서는 언제나 같다.
 */
export function layout(
  graph: Graph,
  down = false,
  tries = graph.lines.length <= 40 ? 8 : graph.lines.length <= 100 ? 3 : 1,
): Placed {
  let seed = 7,
    best = arrange(graph, down),
    least = tangle(best);
  const mix = <T>(list: T[]) =>
    list
      .map((item) => {
        seed = (seed * 16807) % 2147483647;
        return { item, at: seed };
      })
      .sort((a, b) => a.at - b.at)
      .map(({ item }) => item);
  for (let i = 1; i < tries; i += 1) {
    const next = arrange({ nodes: mix(graph.nodes), lines: mix(graph.lines) }, down),
      sum = tangle(next);
    if (sum < least) [best, least] = [next, sum];
  }
  // 미리 배치한 자리는 순서로 찾으므로 받은 순서로 되돌린다.
  const nodes = new Map(best.nodes.map((n) => [n.id, n])),
    edges = new Map(best.edges.map((e) => [keyOf(e), e]));
  return {
    ...best,
    nodes: graph.nodes.map((n) => nodes.get(n.id)!),
    edges: graph.lines.map((l) => edges.get(keyOf(l))!),
  };
}

/**
 * 노드의 x와 y는 가운데, 묶음과 전체 상자의 x와 y는 왼쪽 위다. down이면 좁은 화면에 맞춰 위에서 아래로 배치한다.
 * 노드의 순서는 dagre가 정하고, 선은 route()가 다시 그린다. 계산은 언제나 왼쪽에서 오른쪽으로 하고, down이면 마지막에 가로와 세로를 바꾼다.
 */
function arrange({ nodes, lines }: Graph, down: boolean): Placed {
  const tagged = readable(lines),
    step = !tagged ? 9 : down ? 20 : TAG.h + 2,
    grouped = nodes.some((n) => n.group),
    cluster = (id: string) => `group ${id}`;
  const cards = nodes.map((n): Node & Box => {
      const { w, h } = sizeOf(n);
      return { ...n, x: 0, y: 0, ...(down ? { w: h, h: w } : { w, h }) };
    }),
    byId = new Map(cards.map((n) => [n.id, n]));
  const place = () => {
    const graph = new dagre.graphlib.Graph({ multigraph: true, compound: true });
    graph.setGraph({ rankdir: 'LR', ranksep: 40, nodesep: 12, edgesep: 8 });
    for (const id of new Set(nodes.map((n) => n.group))) if (id) graph.setNode(cluster(id), {});
    // 묶음의 제목과 여백이 겹치지 않게 노드를 실제보다 높게 배치한다.
    for (const n of cards) {
      graph.setNode(n.id, { width: n.w, height: n.h + (grouped ? (down ? PAD * 2 : ROOM) : 0) });
      if (n.group) graph.setParent(n.id, cluster(n.group));
    }
    for (const l of lines) graph.setEdge(l.from, l.to, {}, l.kind);
    dagre.layout(graph);
    for (const n of cards) {
      const { x, y } = graph.node(n.id);
      n.x = x;
      n.y = y;
    }
    return lines.map((l) => graph.edge(l.from, l.to, l.kind).points as Point[]);
  };
  let bends = place(),
    taller = false;
  // 선이 카드의 서로 다른 자리에 닿도록, 선이 많은 카드는 높인다.
  const ends = new Map<string, number>();
  for (const l of lines) {
    const flip = byId.get(l.from)!.x > byId.get(l.to)!.x;
    for (const key of [`${l.from} ${flip ? 'left' : 'right'}`, `${l.to} ${flip ? 'right' : 'left'}`])
      ends.set(key, (ends.get(key) ?? 0) + 1);
  }
  for (const n of cards) {
    const most = Math.max(ends.get(`${n.id} left`) ?? 0, ends.get(`${n.id} right`) ?? 0) * step + 6;
    if (most > n.h) {
      n.h = most;
      taller = true;
    }
  }
  if (taller) bends = place();
  const routes = route(
      lines,
      bends,
      byId,
      step,
      tagged ? (down ? 60 : TAG.w + 14) : 0,
      grouped ? (down ? TITLE + PAD * 2 : PAD * 2) : 0,
    ),
    turn = (p: Point) => (down ? { x: p.y, y: p.x } : p),
    round = ({ x, y }: Point) => ({ x: Math.round(x), y: Math.round(y) });
  return {
    ...around(cards.map((n) => ({ ...n, ...round(turn(n)), w: down ? n.h : n.w, h: down ? n.w : n.h }))),
    edges: lines.map((l, i) => ({ ...l, points: routes[i].map((p) => round(turn(p))) })),
    tagged,
  };
}
