// 끌어서 옮긴 카드의 자리. 주소에 남겨, 받은 사람도 같은 배치로 본다. 형식은 "이름:가로:세로;이름:가로:세로"다.
import { around, type Placed, straight } from './geometry';

export type Moves = Map<string, { dx: number; dy: number }>;

export const readMoves = (text: string): Moves =>
  new Map(
    text
      .split(';')
      .filter(Boolean)
      .map((one) => {
        const [id, dx, dy] = one.split(':');
        return [decodeURIComponent(id), { dx: Number(dx) || 0, dy: Number(dy) || 0 }] as const;
      }),
  );
export const writeMoves = (moves: Moves) =>
  [...moves].map(([id, m]) => `${encodeURIComponent(id)}:${Math.round(m.dx)}:${Math.round(m.dy)}`).join(';');

export function move(placed: Placed, moves: Moves): Placed {
  if (!moves.size) return placed;
  const nodes = placed.nodes.map((n) => {
    const by = moves.get(n.id);
    return by ? { ...n, x: n.x + by.dx, y: n.y + by.dy } : n;
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = placed.edges.map((e) =>
    moves.has(e.from) || moves.has(e.to) ? { ...e, points: straight(byId.get(e.from)!, byId.get(e.to)!) } : e,
  );
  return { ...around(nodes), edges, tagged: placed.tagged };
}
