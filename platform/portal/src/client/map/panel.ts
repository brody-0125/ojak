// 고른 서비스나 메시지의 내용을 맵 옆에 보여 준다. data-pick이 있는 링크를 누르면 맵에서 그것을 고른다.
import { make } from '@/client/dom';
import { t } from '@/client/i18n';
import type { Key } from '@/i18n/translate';
import { button } from '@/styles/classes';
import { type Data, groupName, isCall, type Kind, type Message, NONE, type Pair, type Service } from '@/lib/map/graph';

const HEADING = 'm-0 text-panel-title wrap-anywhere';
const SUBHEADING = 'mt-4 mb-1';
const LIST = 'my-1 list-disc pl-4.5 wrap-anywhere';

const pick = (id: string, label = id) =>
  make('a', { href: `?focus=${encodeURIComponent(id)}`, 'data-pick': id }, label);
const open = (href: string, label: string) => make('p', {}, make('a', { href, class: button }, label));
/** 긴 경로는 / 앞에서 줄을 바꾼다. */
const breakable = (value: string | Node) =>
  typeof value === 'string'
    ? value.split(/(?=\/)/).flatMap((part, i) => (i ? [make('wbr', {}), part] : [part]))
    : [value];
const table = (rows: [string, string | Node][]) =>
  make(
    'table',
    { class: 'table-fixed' },
    make(
      'tbody',
      {},
      ...rows.map(([name, value]) =>
        make(
          'tr',
          {},
          make('th', { class: 'w-30' }, name),
          make('td', { class: 'wrap-anywhere' }, ...breakable(value)),
        ),
      ),
    ),
  );

function openMessage(m: Message) {
  if (m.kind === 'graphql') return open(m.href, t('mapPanel.openGraphql', { type: m.operation! }));
  return open(m.href, t(m.kind === 'api' ? 'mapPanel.openApi' : 'mapPanel.openEvent'));
}

function aboutMessage(m: Message) {
  const call = isCall(m.kind);
  return [
    make('p', { class: 'm-0 text-muted' }, m.type),
    make('h2', { class: HEADING }, m.name),
    m.deprecated && make('p', { class: 'border-l-3 border-warn bg-card px-3.5 py-1.5' }, t('common.deprecated')),
    openMessage(m),
    table([[t(call ? 'mapPanel.providedBy' : 'mapPanel.publishedBy'), pick(m.owner)], ...m.facts]),
    make(
      'h3',
      { class: SUBHEADING },
      t(call ? 'mapPanel.calledBy' : 'mapPanel.subscribedBy', { count: m.users.length }),
    ),
    make(
      'ul',
      { class: LIST },
      ...m.users.map((u) => make('li', {}, pick(u.service), ` ${u.purpose ? `${u.fields}: ${u.purpose}` : u.fields}`)),
    ),
  ];
}

/** 이웃과의 관계를 나누는 네 가지. other는 그 관계의 상대를 돌려준다. */
const RELATIONS: { title: Key; call: boolean; other: (p: Pair, id: string) => string | undefined }[] = [
  { title: 'mapPanel.calls', call: true, other: (p, id) => (p.from === id ? p.to : undefined) },
  { title: 'mapPanel.calledBy', call: true, other: (p, id) => (p.to === id ? p.from : undefined) },
  { title: 'mapPanel.publishesTo', call: false, other: (p, id) => (p.from === id ? p.to : undefined) },
  { title: 'mapPanel.subscribesTo', call: false, other: (p, id) => (p.to === id ? p.from : undefined) },
];
const KIND: Record<Kind, string> = { api: 'REST', graphql: 'GraphQL', event: '' };

function neighbours(id: string, pairs: Pair[]) {
  return RELATIONS.flatMap(({ title, call, other }) => {
    const found = new Map<string, Message[]>();
    for (const p of pairs) {
      const to = isCall(p.message.kind) === call ? other(p, id) : undefined;
      if (to) found.set(to, [...(found.get(to) ?? []), p.message]);
    }
    if (!found.size) return [];
    return [make('h3', { class: SUBHEADING }, t(title, { count: found.size })), ...[...found].map(neighbour)];
  });
}
const neighbour = ([id, list]: [string, Message[]]) =>
  make(
    'details',
    {},
    make('summary', { class: 'wrap-anywhere' }, `${id} (${list.length})`),
    make(
      'ul',
      { class: LIST },
      make('li', {}, pick(id, t('mapPanel.show', { name: id }))),
      ...list.map((m) =>
        make(
          'li',
          {},
          pick(m.id, m.name),
          KIND[m.kind] && make('span', { class: 'text-small text-muted' }, ` ${KIND[m.kind]}`),
        ),
      ),
    ),
  );

function aboutService(s: Service, data: Data, pairs: Pair[]) {
  const owned = (kind: Kind) => data.messages.filter((m) => m.kind === kind && m.owner === s.id).length;
  const received = data.messages.filter((m) => m.kind === 'event' && m.users.some((u) => u.service === s.id)).length;
  const counts: [string, number][] = [
    [t('mapPanel.restApis'), owned('api')],
    [t('legend.graphql'), owned('graphql')],
    [t('mapPanel.eventsSent'), owned('event')],
    [t('mapPanel.eventsReceived'), received],
  ];
  return [
    make('h2', { class: HEADING }, s.id),
    make('p', {}, s.title),
    open(s.href, t('mapPanel.openService')),
    table([
      [t('common.team'), s.teamHref ? make('a', { href: s.teamHref }, s.team) : t('common.none')],
      ...(s.domain === NONE
        ? []
        : [[t('common.domain'), groupName(s.domain, 'domain', data.domains, t)] as [string, string]]),
      ...counts.filter(([, count]) => count).map(([name, count]): [string, string] => [name, String(count)]),
    ]),
    ...neighbours(s.id, pairs),
  ];
}

/** 고른 것이 없으면 옆 칸을 닫는다. */
export function describe(panel: HTMLElement, id: string, data: Data, pairs: Pair[]) {
  const service = data.services.find((s) => s.id === id);
  const message = data.messages.find((m) => m.id === id);
  const content = service ? aboutService(service, data, pairs) : message ? aboutMessage(message) : [];
  panel.hidden = !content.length;
  panel.replaceChildren(...content.filter((x) => x !== false));
}
