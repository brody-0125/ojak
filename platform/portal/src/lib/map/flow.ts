import type { Edge, Node } from '@xyflow/react';
import type { Placed } from './geometry';
import { keyOf, type Kind, type Shape } from './graph.ts';

export type MapNode = Node<{ card: Placed['nodes'][number] }, Shape>;
export type MapEdge = Edge<{ line: Placed['edges'][number] }, Kind>;

// React Flow identities never replace the public IDs used by links, filters or saved moves.
export function project(placed: Placed) {
  const ids = new Map<string, string>();
  const nodes = placed.nodes.map((card): MapNode => {
    const id = encodeURIComponent(JSON.stringify([card.shape, card.id]));
    ids.set(card.id, id);
    return {
      id,
      type: card.shape,
      position: { x: card.x - card.w / 2, y: card.y - card.h / 2 },
      width: card.w,
      height: card.h,
      data: { card },
    };
  });
  const edges = placed.edges.map((line): MapEdge => ({
    id: encodeURIComponent(keyOf(line)),
    type: line.kind,
    source: ids.get(line.from)!,
    target: ids.get(line.to)!,
    data: { line },
  }));
  return { nodes, edges };
}
