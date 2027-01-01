// 자리가 정해진 맵을 SVG로 그린다. 모양은 styles/map.css에 있다.
import { need, svg } from '@/client/dom';
import { t } from '@/client/i18n';
import { path, type Placed, type Point } from '@/lib/map/geometry';
import { groupName, type Data, type Kind } from '@/lib/map/graph';
import { shorten, shortenEvent } from '@/lib/map/shorten';
import { TAG, tagsOf } from '@/lib/map/tags';

export type Look = { focus: string; groupedBy: string; cross: boolean; animate: boolean };
type Edge = Placed['edges'][number];
type Node = Placed['nodes'][number];

/** 선을 가리키면 보여 줄 이름의 수 */
const MOST_ITEMS = 12;
/** 움직이는 점의 빠르기. 1초에 가는 맵의 길이다. */
const SPEED = 160;
const LINE = {
  api: 'mapCard.lineApi',
  graphql: 'mapCard.lineGraphql',
  event: 'mapCard.lineEvent',
} as const satisfies Record<Kind, string>;

const lengthOf = (points: Point[]) =>
  points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0);

export const tag = ({ edge, role, x, y }: ReturnType<typeof tagsOf>[number]) =>
  svg(
    'g',
    {
      class: `tag ${role.toLowerCase()}`,
      'data-from': edge.from,
      'data-to': edge.to,
      transform: `translate(${x},${y})`,
    },
    svg('rect', { x: -TAG.w / 2, y: -TAG.h / 2, width: TAG.w, height: TAG.h, rx: TAG.h / 2 }),
    svg('text', { y: 4, 'text-anchor': 'middle' }, t(role === 'Provider' ? 'legend.provider' : 'legend.consumer')),
  );

export const zone = (g: Placed['groups'][number], name: string) =>
  svg(
    'g',
    {},
    svg('rect', { class: 'zone', x: g.x, y: g.y, width: g.w, height: g.h, rx: 8 }),
    svg('text', { class: 'zone-name', x: g.x + 10, y: g.y + 16 }, name),
  );

function lineTitle({ kind, from, to, items }: Edge) {
  const more = items.length - MOST_ITEMS;
  const lines = [t(LINE[kind], { from, to }), ...items.slice(0, MOST_ITEMS)];
  return [...lines, ...(more > 0 ? [t('relations.more', { count: more })] : [])].join('\n');
}
/** direct면 카드와 카드를 바로 잇는 선이다. 그런 선에는 무엇이 오가는지 알려 줄 카드가 없어 설명을 붙인다. */
export function line(e: Edge, direct: boolean, animate: boolean) {
  const d = path(e.points);
  return svg(
    'g',
    {},
    svg('path', {
      class: `line ${e.kind}${e.cross ? ' far' : ''}`,
      'data-from': e.from,
      'data-to': e.to,
      'marker-end': `url(#arrow-${e.kind})`,
      d,
    }),
    // 선은 가늘어 가리키기 어려우므로, 보이지 않는 굵은 선이 설명을 띄운다.
    direct && svg('path', { class: 'hit', d }, svg('title', {}, lineTitle(e))),
    animate &&
      svg(
        'circle',
        { class: `dot ${e.kind}`, r: 3.5 },
        svg('animateMotion', {
          dur: `${Math.max(1.2, lengthOf(e.points) / SPEED).toFixed(1)}s`,
          repeatCount: 'indefinite',
          path: d,
        }),
      ),
  );
}

/** 카드의 글자마다 세로 자리. 첫 줄(head)과 설명(sub)이 있는지에 따라 이름의 자리가 달라진다. */
function rowsOf({ head, sub }: Node) {
  if (head) return sub ? { head: -17, name: 3, sub: 22 } : { head: -8, name: 12, sub: 0 };
  return sub ? { head: 0, name: -3, sub: 15 } : { head: 0, name: 5, sub: 0 };
}
/** 글자 하나의 너비를 짐작해 카드 안에 들어가게 줄인다. */
function nameOf(n: Node) {
  if (n.shape === 'event') return shortenEvent(n.name, (n.w - 18) / 7.6);
  return shorten(n.name, (n.w - 14) / (n.head ? 7.2 : 8.5));
}
function cornerOf(n: Node) {
  if (n.shape === 'event') return n.h / 2;
  return n.head ? 0 : 6;
}
export function card(n: Node, href: string, chosen: boolean) {
  const at = rowsOf(n);
  const text = (name: string, y: number, value: string) =>
    svg('text', { class: name, y, 'text-anchor': 'middle' }, value);
  return svg(
    'a',
    {
      href,
      'data-id': n.id,
      transform: `translate(${n.x},${n.y})`,
      class: `${n.shape}${chosen ? ' chosen' : ''}`,
    },
    svg('rect', { class: 'card', x: -n.w / 2, y: -n.h / 2, width: n.w, height: n.h, rx: cornerOf(n) }),
    n.head && text('head-line', at.head, shorten(n.head, (n.w - 14) / 6.2)),
    text('name', at.name, nameOf(n)),
    n.sub && text('sub', at.sub, shorten(n.sub, (n.w - 14) / 5.9)),
    svg('title', {}, [n.head, n.name, n.sub].filter(Boolean).join('\n')),
  );
}

export function draw(map: SVGSVGElement, now: Placed, look: Look, data: Data, hrefOf: (n: Node) => string) {
  const messages = new Set(data.messages.map((m) => m.id));
  const direct = (e: Edge) => !messages.has(e.from) && !messages.has(e.to);
  const fill = (part: string, list: Element[]) => need(`[data-${part}]`, map).replaceChildren(...list);

  map.classList.toggle('cross', look.cross);
  // 선이 많으면 태그가 맵을 가리므로, 카드를 가리키거나 포커스를 옮길 때 그 카드에 닿은 선에만 보여 준다.
  map.classList.toggle('quiet', !now.tagged);
  fill(
    'groups',
    now.groups.map((g) => zone(g, groupName(g.id, look.groupedBy, data.domains, t))),
  );
  fill(
    'lines',
    now.edges.map((e) => line(e, direct(e), look.animate)),
  );
  fill(
    'nodes',
    now.nodes.map((n) => card(n, hrefOf(n), n.id === look.focus)),
  );
  fill('tags', tagsOf(now).map(tag));
}

/** 카드 하나를 가리키면 그 카드와 관계있는 것만 남기고 흐리게 한다. id가 없으면 되돌린다. */
export function highlight(map: HTMLElement, id?: string) {
  const near = new Set([id]);
  for (const { dataset, classList } of map.querySelectorAll<SVGElement>('.line, .tag')) {
    const lit = dataset.from === id || dataset.to === id;
    classList.toggle('on', lit);
    if (lit) near.add(dataset.from).add(dataset.to);
  }
  for (const a of map.querySelectorAll<SVGAElement>('a')) a.classList.toggle('on', near.has(a.dataset.id));
  map.classList.toggle('focused', id !== undefined);
}
