import type { Translate } from '@/i18n/translate';
import { link } from '@/lib/catalog/links';
import { catalog } from '@/lib/catalog/store';
import type { Use } from '@/lib/catalog/types';
import { graph, NONE } from '@/lib/map/graph';
import { drawable, layout, rounds } from '@/lib/map/layout';
import { pack, type Packed } from '@/lib/map/packed';
import { fieldCount, labelled, type MapSource } from '@/lib/map/source';
import { EVERYTHING, overview } from '@/lib/map/state';

const usersOf = (list: Use[]) =>
  list.map(({ service, fields, purpose }) => ({ service, fields: fieldCount(fields), purpose }));

export const mapSource = (): MapSource => ({
  domains: Object.fromEntries(Object.entries(catalog.domains).map(([id, d]) => [id, d.title])),
  services: catalog.services.map((s) => ({
    id: s.id,
    title: s.description ?? s.title,
    href: link.service(s.id),
    team: s.team ?? NONE,
    teamHref: s.team ? link.team(s.team) : null,
    domain: s.domain ?? NONE,
  })),
  messages: [
    ...catalog.apis.map((a) => ({
      kind: 'api' as const,
      id: a.id,
      name: a.summary,
      href: link.api(a.id),
      owner: a.service,
      users: usersOf(a.users),
      personal: a.personal,
      deprecated: a.deprecated,
      method: a.method,
      path: a.path,
      operation: a.operation,
      approval: Boolean(a.callers),
      draft: a.draft,
    })),
    ...catalog.graphql.map((q) => ({
      kind: 'graphql' as const,
      id: q.id,
      name: q.operation,
      href: link.query(q),
      owner: q.service,
      users: usersOf(q.users),
      personal: false,
      deprecated: q.deprecated,
      type: q.type,
      description: q.description,
      args: q.args.map((a) => `${a.name}: ${a.type}`).join(', '),
      returns: q.returns,
    })),
    ...catalog.events.map((e) => ({
      kind: 'event' as const,
      id: e.id,
      name: e.id,
      href: link.event(e.id),
      owner: e.owner,
      users: usersOf(e.subscribers),
      personal: e.privacy !== 'none',
      deprecated: false,
      purpose: e.purpose,
      format: e.format,
      version: e.version,
      key: e.key,
      partitions: e.partitions,
      days: e.days,
      privacy: e.privacy,
      personalFields: e.personal,
    })),
  ],
});

const VIEWS = ['services', 'events', 'messages', 'domains', 'teams'];
const GROUPS = ['', 'domain', 'team'];

/** 묶음은 브라우저에서 고르므로, 고를 수 있는 화면을 모두 배치해 둔다. 자리는 글의 내용과 관계없어 어느 언어로 만들어도 같다. */
export function wholeMaps(source: MapSource, t: Translate) {
  const data = labelled(source, t);
  const whole: Record<string, Packed> = {};
  for (const view of VIEWS)
    for (const group of overview(view) ? [''] : GROUPS) {
      const all = graph(data, { ...EVERYTHING, view, group }, t);
      if (drawable(all)) whole[`${view} ${group}`] = pack(layout(all, false, rounds(all)));
    }
  return whole;
}
