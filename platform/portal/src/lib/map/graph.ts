// 서비스 맵에 그릴 노드와 선을 정한다. 화면 없이 계산하므로 서버와 브라우저에서 같이 쓴다.
import type { Translate } from '@/i18n/translate';
import { type Condition, conditionsOf, fitsFilter, type Group, NONE, onlyConditions } from '../../../../lib/filter.js';

/** api는 REST API다. REST API와 GraphQL은 호출하는 쪽에서 제공하는 쪽으로 향한다. */
export type Kind = 'api' | 'graphql' | 'event';
export const isCall = (kind: Kind) => kind !== 'event';
/** 선의 한쪽 끝에 있는 서비스의 역할. API를 제공하거나 이벤트를 발행하면 Provider, API를 호출하거나 이벤트를 구독하면 Consumer다. */
export type Role = 'Provider' | 'Consumer';
export const roleOf = (kind: Kind, end: 'from' | 'to'): Role =>
  isCall(kind) === (end === 'to') ? 'Provider' : 'Consumer';
export type Service = {
  id: string;
  title: string;
  href: string;
  team: string;
  teamHref: string | null;
  domain: string;
};
/** API 하나나 이벤트 하나. users는 API를 호출하는 서비스나 이벤트를 구독하는 서비스다. type은 종류의 이름, head는 카드 첫 줄에 적는 형식이다. */
export type Message = {
  id: string;
  kind: Kind;
  type: string;
  head: string;
  name: string;
  href: string;
  owner: string;
  users: { service: string; fields: string; purpose?: string }[];
  personal: boolean;
  deprecated: boolean;
  facts: [string, string][];
  /** 찾을 때 함께 보는 설명과, GraphQL이면 query나 mutation */
  about?: string;
  operation?: string;
};
export type Data = { services: Service[]; messages: Message[]; domains: Record<string, string> };
export type State = {
  focus: string;
  filter: Group;
  depth: number;
  view: string;
  group: string;
};
export type Shape = Kind | 'service' | 'group';
export type Node = { id: string; shape: Shape; head: string; name: string; sub: string; group: string };
export type Line = { from: string; to: string; kind: Kind; cross: boolean; items: string[] };
export type Graph = { nodes: Node[]; lines: Line[] };
export { NONE };
/** 관계 하나. 호출하는 쪽에서 받는 쪽으로, 발행하는 쪽에서 구독하는 쪽으로 향한다. */
export type Pair = { message: Message; from: string; to: string };

export const pairsOf = (messages: Message[]): Pair[] =>
  messages.flatMap((message) =>
    message.users
      .filter((u) => u.service !== message.owner)
      .map(({ service }) =>
        isCall(message.kind)
          ? { message, from: service, to: message.owner }
          : { message, from: message.owner, to: service },
      ),
  );

/** 이웃 카드에 적는 말. 카드의 이름을 주어로 읽는다. 관계가 하나면 상대의 이름까지 적고, 여럿이면 줄여 적는다. */
export function relation(focus: string, node: Service | Message, pairs: Pair[], t: Translate, message?: Message) {
  if (message) {
    const [owns, uses] = isCall(message.kind)
      ? (['providesThis', 'callsThis'] as const)
      : (['publishesThis', 'subscribesToThis'] as const);
    return [message.owner === node.id && owns, message.users.some((u) => u.service === node.id) && uses]
      .filter((x) => x !== false)
      .map((said) => t(`mapCard.${said}`, { type: message.type }))
      .join(', ');
  }
  const said = new Set<
    'providedBy' | 'publishedBy' | 'calledBy' | 'receivedBy' | 'calls' | 'publishesTo' | 'subscribesTo'
  >();
  if ('kind' in node) {
    if (node.owner === focus) said.add(isCall(node.kind) ? 'providedBy' : 'publishedBy');
    if (node.users.some((u) => u.service === focus)) said.add(isCall(node.kind) ? 'calledBy' : 'receivedBy');
  } else {
    for (const p of pairs) {
      if (p.from === node.id && p.to === focus) said.add(isCall(p.message.kind) ? 'calls' : 'publishesTo');
      if (p.from === focus && p.to === node.id) said.add(isCall(p.message.kind) ? 'calledBy' : 'subscribesTo');
    }
  }
  const [only] = said;
  return said.size === 1
    ? t(`mapCard.${only}Name`, { name: focus })
    : [...said].map((one) => t(`mapCard.${one}`)).join(', ');
}

/** 도메인이나 팀의 이름. 정하지 않은 서비스의 묶음에도 이름을 붙인다. */
export const groupName = (id: string, by: string, domains: Data['domains'], t: Translate) =>
  id === NONE ? t(by === 'domain' ? 'common.noDomain' : 'common.noTeam') : by === 'domain' ? (domains[id] ?? id) : id;

/** 서비스를 고르는 조건. 나머지 조건은 관계를 고른다. */
export const isPlace = ({ field }: Condition) => field === 'team' || field === 'domain';
/** 고른 것이 있어 일부만 보는 중인지 */
export const narrowed = (s: State) => Boolean(s.focus) || conditionsOf(s.filter).some(isPlace);

export function graph({ services, messages, domains }: Data, s: State, t: Translate): Graph {
  const focused = messages.find((m) => m.id === s.focus);
  const byId = new Map(services.map((x) => [x.id, x])),
    groupOf = (id: string, by = s.group) =>
      (by === 'team' ? byId.get(id)?.team : by === 'domain' ? byId.get(id)?.domain : '') ?? '';
  /** 필터가 보는 관계. 양 끝의 서비스 중 하나라도 그 팀이나 도메인이면 맞는 것으로 본다. */
  const item = (m: Message, ...ends: string[]) => ({
    type: m.kind,
    personal: m.personal,
    team: ends.map((id) => byId.get(id)?.team),
    domain: ends.map((id) => byId.get(id)?.domain),
  });
  const allPairs = pairsOf(messages).filter((p) => byId.has(p.from) && byId.has(p.to));
  const fitting = (filter: Group) => {
    const fits = fitsFilter(filter);
    return {
      pairs: allPairs.filter((p) => fits(item(p.message, p.from, p.to))),
      messages: messages.filter((m) => fits(item(m, m.owner))),
    };
  };
  const matched = fitting(s.filter);

  if (!narrowed(s) && (s.view === 'domains' || s.view === 'teams')) {
    const by = s.view.slice(0, -1),
      ids = [...new Set(services.map((x) => groupOf(x.id, by)))].sort();
    const count = (id: string) => services.filter((x) => groupOf(x.id, by) === id).length;
    return {
      nodes: ids.map((id) => ({
        id,
        shape: 'group',
        head: '',
        name: groupName(id, by, domains, t),
        sub: t('common.serviceCount', { count: count(id) }),
        group: '',
      })),
      lines: merge(
        matched.pairs.map((p) => ({
          from: groupOf(p.from, by),
          to: groupOf(p.to, by),
          kind: p.message.kind,
          cross: true,
          items: [p.message.name],
        })),
      ),
    };
  }

  const visible = (m: Message) => s.view === 'messages' || (s.view === 'events' && m.kind === 'event');
  const unused = (m: Message) => !m.users.some((u) => u.service !== m.owner);
  const known = (ids: string[]) => ids.filter((id) => byId.has(id));
  // 넓히면 다른 팀과 도메인의 서비스도 나와야 하므로 서비스를 고르는 조건을 뺀다. 제외한 팀과 도메인은 카드를 골랐을 때만 다시 나온다.
  const { pairs, messages: usable } = fitting(
    onlyConditions(s.filter, (x) => !isPlace(x) || (!s.focus && x.comparison === 'NOT_EQUALS')),
  );
  // 선택한 메시지가 관계 조건에 맞지 않으면 그 메시지에서 이웃을 찾지 않는다.
  if (focused && !usable.includes(focused)) return { nodes: [], lines: [] };

  // 카드를 골랐으면 그 카드에서, 아니면 필터에 맞는 관계와 서비스에서 넓혀 간다. 관계를 고르는 조건이 있으면 남은 관계가 없는 서비스는 뺀다.
  // 쓰는 곳이 없는 메시지도 노드로 그리는 화면에서는 제공하는 서비스를 남긴다.
  const start = new Set(
    focused
      ? known([focused.owner, ...focused.users.map((u) => u.service)])
      : s.focus
        ? known([s.focus])
        : known([
            ...matched.pairs.flatMap((p) => [p.from, p.to]),
            ...matched.messages.filter((m) => visible(m) && unused(m)).map((m) => m.owner),
            ...(conditionsOf(s.filter).every(isPlace) ? services.filter(fitsFilter(s.filter)).map((x) => x.id) : []),
          ]),
  );
  let near = start;
  if (narrowed(s))
    for (let i = s.focus && !focused ? 0 : 1; i < s.depth; i += 1) {
      const next = new Set(near);
      for (const p of pairs) {
        if (near.has(p.from)) next.add(p.to);
        if (near.has(p.to)) next.add(p.from);
      }
      near = next;
    }
  // 한 단계면 고른 것에 닿는 관계만, 그보다 멀면 보이는 서비스 사이의 관계를 모두 그린다.
  const wide = narrowed(s) && s.depth > 1;
  const own = focused ? pairs.filter((p) => p.message === focused) : s.focus ? [] : matched.pairs;
  const touches = (p: Pair) => !focused && Boolean(s.focus) && (p.from === s.focus || p.to === s.focus);
  const others = pairs.filter(
    (p) => p.message !== focused && near.has(p.from) && near.has(p.to) && (wide || touches(p)),
  );
  const seen = [...new Set([...own, ...others])];

  // 고른 메시지는 서비스만 보는 화면에서도 노드로 그린다.
  const drawn = (m: Message) => m === focused || visible(m);
  const lonely = (m: Message) =>
    drawn(m) && unused(m) && near.has(m.owner) && (m === focused || wide || (!focused && start.has(m.owner)));
  const candidates = [...(s.focus ? usable : matched.messages), ...(wide ? usable : [])];
  const shown = [...new Set([...seen.map((p) => p.message).filter(drawn), ...candidates.filter(lonely)])];
  const domainOf = (id: string) => byId.get(id)?.domain,
    far = (a: string, b: string) => domainOf(a) !== domainOf(b),
    said = (x: Service | Message) => (s.focus && x.id !== s.focus ? relation(s.focus, x, seen, t, focused) : '');
  return {
    nodes: [
      ...[...near].map((id) => ({
        id,
        shape: 'service' as const,
        head: '',
        name: id,
        sub: said(byId.get(id)!),
        group: groupOf(id),
      })),
      ...shown.map((m) => ({
        id: m.id,
        shape: m.kind,
        head: m.head,
        name: m.name,
        sub: [m.deprecated && t('mapCard.deprecated'), !focused && said(m)].filter(Boolean).join(', '),
        group: groupOf(m.owner),
      })),
    ],
    lines: merge([
      ...seen.flatMap(({ message: m, from, to }) => {
        const at = { kind: m.kind, items: [m.name] };
        if (!drawn(m)) return [{ ...at, from, to, cross: far(from, to) }];
        return [
          { ...at, from, to: m.id, cross: isCall(m.kind) && far(from, to) },
          { ...at, from: m.id, to, cross: m.kind === 'event' && far(from, to) },
        ];
      }),
      ...shown
        .filter((m) => !seen.some((p) => p.message === m))
        .map((m) => ({
          ...(isCall(m.kind) ? { from: m.id, to: m.owner } : { from: m.owner, to: m.id }),
          kind: m.kind,
          cross: false,
          items: [m.name],
        })),
    ]),
  };
}

export const keyOf = (l: Pick<Line, 'from' | 'to' | 'kind'>) => JSON.stringify([l.from, l.to, l.kind]);
/** 양 끝과 종류가 같은 선은 하나로 그리고, 어떤 메시지인지는 items에 모은다. */
function merge(lines: Line[]) {
  const found = new Map<string, Line>();
  for (const l of lines) {
    if (l.from === l.to) continue;
    const same = found.get(keyOf(l));
    if (same) same.items = [...new Set([...same.items, ...l.items])];
    else found.set(keyOf(l), { ...l });
  }
  return [...found.values()];
}
