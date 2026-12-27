// 카드 사이의 선을 가로와 세로로 잇는다.
import type { Box, Point } from './geometry';
import type { Line, Node } from './graph';

/** 나란한 선 사이의 간격 */
const TRACK = 8;

/** 원하는 자리에 가깝게, 순서와 간격을 지키며 늘어놓는다. */
function spread(wanted: number[], low: number, high: number, step: number) {
  const gap = Math.min(step, (high - low) / Math.max(wanted.length - 1, 1)),
    at = wanted.map((y) => Math.min(Math.max(y, low), high));
  for (let i = 1; i < at.length; i += 1) at[i] = Math.max(at[i], at[i - 1] + gap);
  for (let i = at.length - 1, top = high; i >= 0; i -= 1, top -= gap)
    at[i] = Math.min(at[i], top, i + 1 < at.length ? at[i + 1] - gap : high);
  return at;
}

type Jog = { line: number; from: number; to: number };
/** 같은 틈에서 a가 b의 왼쪽에서 꺾일 때 두 선이 만나는 정도. 포개지는 것은 교차보다 훨씬 나쁘게 본다. */
function clash(a: Jog, b: Jog) {
  const inside = (y: number, j: Jog) => y > Math.min(j.from, j.to) && y < Math.max(j.from, j.to);
  return Number(inside(b.from, a)) + Number(inside(a.to, b)) + (Math.abs(a.to - b.from) < 6 ? 20 : 0);
}

/**
 * 선을 가로와 세로로만 그린다. 카드에 닿는 자리와 카드 사이에서 꺾이는 자리를 선마다 다르게 두어 서로 포개지지 않게 한다.
 * 꺾이는 선이 많은 틈은 넓혀야 하므로 카드의 x를 다시 정한다.
 */
export function route(
  lines: Line[],
  bends: Point[][],
  byId: Map<string, Node & Box>,
  step: number,
  tag: number,
  more: number,
): Point[][] {
  const cards = [...byId.values()],
    columns = [...new Set(cards.map((n) => n.x))].sort((a, b) => a - b),
    columnOf = new Map(columns.map((x, i) => [x, i]));
  const half = columns.map((x) => Math.max(...cards.filter((n) => n.x === x).map((n) => n.w / 2)));
  const all = lines.map((l, i) => {
    const flip = byId.get(l.from)!.x > byId.get(l.to)!.x,
      [a, b] = (flip ? [l.to, l.from] : [l.from, l.to]).map((id) => byId.get(id)!),
      first = columnOf.get(a.x)!,
      last = columnOf.get(b.x)!;
    const raw = [...bends[i]].sort((p, q) => p.x - q.x),
      y = columns.slice(first, last + 1).map((x) => {
        const k = Math.max(
            raw.findIndex((p) => p.x >= x),
            1,
          ),
          [p, q] = [raw[k - 1], raw[k] ?? raw[k - 1]];
        return q.x === p.x ? q.y : p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x);
      });
    y[0] = a.y;
    y[y.length - 1] = b.y;
    return { a, b, first, y, flip };
  });
  for (const side of ['a', 'b'] as const)
    for (const n of cards) {
      const near = (r: (typeof all)[number]) => (side === 'a' ? r.y[1] : r.y[r.y.length - 2]),
        mine = all.filter((r) => r[side] === n).sort((p, q) => near(p) - near(q));
      const at = spread(mine.map(near), n.y - n.h / 2 + step / 2, n.y + n.h / 2 - step / 2, step);
      mine.forEach((r, i) => {
        r.y[side === 'a' ? 0 : r.y.length - 1] = at[i];
      });
    }
  // 틈마다 꺾이는 순서를 정하고, 서로 닿지 않는 선은 같은 자리를 쓴다.
  const lanes = columns.slice(1).map((_, gap) => {
    const jogs: Jog[] = all.flatMap((r, line) => {
      const k = gap - r.first;
      return k >= 0 && k < r.y.length - 1 && Math.abs(r.y[k] - r.y[k + 1]) >= 1
        ? [{ line, from: r.y[k], to: r.y[k + 1] }]
        : [];
    });
    jogs.sort((p, q) => {
      const [dp, dq] = [p.to > p.from, q.to > q.from];
      return dp !== dq ? Number(dp) - Number(dq) : dp ? q.from - p.from : p.from - q.from;
    });
    for (let round = 0, moved = true; moved && round < jogs.length; round += 1) {
      moved = false;
      for (let i = 1; i < jogs.length; i += 1)
        if (clash(jogs[i], jogs[i - 1]) < clash(jogs[i - 1], jogs[i])) {
          [jogs[i - 1], jogs[i]] = [jogs[i], jogs[i - 1]];
          moved = true;
        }
    }
    const lane = new Map<number, number>();
    jogs.forEach((j, i) => {
      lane.set(
        j.line,
        Math.max(
          0,
          ...jogs
            .slice(0, i)
            .filter(
              (k) =>
                Math.min(Math.max(j.from, j.to), Math.max(k.from, k.to)) + TRACK >
                Math.max(Math.min(j.from, j.to), Math.min(k.from, k.to)),
            )
            .map((k) => lane.get(k.line)! + 1),
        ),
      );
    });
    return lane;
  });
  const plain = (n: Node) => n.shape === 'service' || n.shape === 'group',
    room = (gap: number, side: 'a' | 'b') =>
      (tag && all.some((r) => (side === 'a' ? r.first === gap : r.first + r.y.length - 2 === gap) && plain(r[side]))
        ? tag
        : 14) +
      more / 2;
  const center = [0],
    start: number[] = [];
  lanes.forEach((lane, gap) => {
    const edge = center[gap] + half[gap];
    start.push(edge + room(gap, 'a'));
    center.push(start[gap] + Math.max(0, ...lane.values()) * TRACK + room(gap, 'b') + half[gap + 1]);
  });
  for (const n of cards) n.x = center[columnOf.get(n.x)!];
  // 이벤트 카드는 양 끝이 둥글어서, 모서리 가까이 닿는 선은 안쪽까지 이어야 한다.
  const inset = (n: Node & Box, y: number) => {
    const r = Math.min(n.w, n.h) / 2,
      over = Math.abs(y - n.y) - (n.h / 2 - r);
    return n.shape === 'event' && over > 0 ? r - Math.sqrt(Math.max(r * r - over * over, 0)) : 0;
  };
  return all.map((r, i) => {
    const points: Point[] = [{ x: r.a.x + r.a.w / 2 - inset(r.a, r.y[0]), y: r.y[0] }];
    for (let k = 0; k < r.y.length - 1; k += 1) {
      const lane = lanes[r.first + k].get(i);
      if (lane !== undefined) {
        const x = start[r.first + k] + lane * TRACK;
        points.push({ x, y: r.y[k] }, { x, y: r.y[k + 1] });
      }
    }
    const end = r.y[r.y.length - 1];
    points.push({ x: r.b.x - r.b.w / 2 + inset(r.b, end), y: end });
    return r.flip ? points.reverse() : points;
  });
}
