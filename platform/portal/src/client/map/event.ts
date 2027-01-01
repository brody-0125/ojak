import { need } from '@/client/dom';
import { t } from '@/client/i18n';
import { graph } from '@/lib/map/graph';
import { layout } from '@/lib/map/layout';
import { labelled, type MapSource } from '@/lib/map/source';
import { EVERYTHING } from '@/lib/map/state';
import { serviceFlow } from './flow';

// Use the event detail response, never a later /map.json snapshot.
export function showEvent(frame: HTMLElement, source: MapSource) {
  const data = labelled(source, t);
  const event = data.messages[0];
  const focus = event.id;
  const placed = layout(graph(data, { ...EVERYTHING, view: 'events', focus }, t));
  const links = new Map(data.services.map((s) => [s.id, s.href]));
  const root = need('[data-map]', frame);
  const flow = serviceFlow(
    root,
    data,
    (node) => links.get(node.id) ?? '#schema',
    () => {},
  );
  frame.hidden = false;
  flow.paint(placed, { focus, groupedBy: '', cross: false, animate: false });
  const { x, y, w, h } = placed.box;
  new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = root;
    if (!width || !height) return;
    const scale = Math.min(1, (width - 12) / w, (height - 36) / h);
    if (scale <= 0) return;
    flow.view({
      x: x + (w - width / scale) / 2,
      y: y + (h - (height + 24) / scale) / 2,
      w: width / scale,
      h: height / scale,
    });
  }).observe(root);
}
