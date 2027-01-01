import '@/styles/flow.css';
import {
  Handle,
  Position,
  ReactFlow,
  ViewportPortal,
  type EdgeProps,
  type NodeProps,
  type Viewport,
} from '@xyflow/react';
import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { t } from '@/client/i18n';
import { project, type MapEdge, type MapNode } from '@/lib/map/flow';
import type { Box, Placed } from '@/lib/map/geometry';
import { groupName, type Data, type Node } from '@/lib/map/graph';
import { tagsOf } from '@/lib/map/tags';
import { card, line, tag, zone, type Look } from './draw';

type Scene = {
  placed: Placed;
  look: Look;
  domains: Data['domains'];
  messages: Set<string>;
  href: (n: Node) => string;
};
const Drawing = createContext<Scene | null>(null);

// The screen and the exported SVG use the same card shapes, text and edge paths.
function Card({ data: { card: n } }: NodeProps<MapNode>) {
  const { href, look } = useContext(Drawing)!;
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const dest = ref.current!;
    const link = card({ ...n, x: 0, y: 0 }, href(n), look.focus === n.id);
    dest.replaceChildren(link);
  }, [n, href, look.focus]);
  return (
    <>
      <Handle type="target" position={Position.Left} />
      <svg
        ref={ref}
        width={n.w}
        height={n.h}
        viewBox={`${-n.w / 2} ${-n.h / 2} ${n.w} ${n.h}`}
        style={{ overflow: 'visible' }}
      />
      <Handle type="source" position={Position.Right} />
    </>
  );
}

function Relation({ data }: EdgeProps<MapEdge>) {
  const { messages, look } = useContext(Drawing)!;
  const ref = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const e = data!.line;
    ref.current!.replaceChildren(line(e, !messages.has(e.from) && !messages.has(e.to), look.animate));
  }, [data, messages, look.animate]);
  return <g ref={ref} />;
}

function Decorations() {
  const { placed, look, domains } = useContext(Drawing)!;
  const zones = useRef<SVGSVGElement>(null);
  const labels = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    zones.current!.replaceChildren(...placed.groups.map((g) => zone(g, groupName(g.id, look.groupedBy, domains, t))));
    labels.current!.replaceChildren(...tagsOf(placed).map(tag));
  }, [placed, look.groupedBy, domains]);
  return (
    <>
      <svg ref={zones} aria-hidden="true" style={{ position: 'absolute', overflow: 'visible', zIndex: -1 }} />
      <svg ref={labels} aria-hidden="true" style={{ position: 'absolute', overflow: 'visible', zIndex: 1 }} />
    </>
  );
}
const nodeTypes = { service: Card, group: Card, event: Card, api: Card, graphql: Card };
const edgeTypes = { event: Relation, api: Relation, graphql: Relation };

export function serviceFlow(
  root: HTMLElement,
  data: Data,
  href: Scene['href'],
  onPan: (v: Viewport) => void,
  onDrag?: (id: string, x: number, y: number) => void,
) {
  const canvas = createRoot(root);
  const messages = new Set(data.messages.map((m) => m.id));
  let scene: Scene;
  let graph: ReturnType<typeof project>;
  let viewport = { x: 0, y: 0, zoom: 1 };
  function render() {
    if (!scene) return;
    canvas.render(
      <Drawing.Provider value={scene}>
        <ReactFlow<MapNode, MapEdge>
          {...graph}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          viewport={viewport}
          onViewportChange={onPan}
          onNodeDrag={(_, node) =>
            onDrag?.(node.data.card.id, node.position.x + node.data.card.w / 2, node.position.y + node.data.card.h / 2)
          }
          nodesDraggable={!!onDrag && !matchMedia('(pointer: coarse)').matches}
          nodesConnectable={false}
          edgesReconnectable={false}
          elementsSelectable={false}
          deleteKeyCode={null}
          nodesFocusable={false}
          edgesFocusable={false}
          selectionKeyCode={null}
          panActivationKeyCode={null}
          nodeDragThreshold={6}
          autoPanOnNodeDrag={false}
          zoomActivationKeyCode={['Control', 'Meta']}
          zoomOnScroll={Boolean(document.fullscreenElement)}
          zoomOnDoubleClick={false}
          minZoom={0.001}
          maxZoom={16}
          preventScrolling={false}
          attributionPosition="top-left"
        >
          <ViewportPortal>
            <Decorations />
          </ViewportPortal>
        </ReactFlow>
      </Drawing.Provider>,
    );
  }
  return {
    paint(placed: Placed, look: Look) {
      root.classList.toggle('quiet', !placed.tagged);
      root.classList.toggle('cross', look.cross);
      scene = { placed, look, href, domains: data.domains, messages };
      graph = project(placed);
      flushSync(render);
    },
    view(box: Box) {
      const zoom = root.getBoundingClientRect().width / box.w;
      viewport = { x: -box.x * zoom, y: -box.y * zoom, zoom };
      render();
    },
  };
}
