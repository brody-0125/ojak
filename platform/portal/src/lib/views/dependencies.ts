// 서비스 하나가 사용하는 서비스와, 그 서비스를 사용하는 서비스를 모은다. 그리는 일은 components/relations/Dependencies.astro가 한다.
import { link } from '@/lib/catalog/links';
import { ofService } from '@/lib/catalog/select';
import { apiById, catalog } from '@/lib/catalog/store';
import type { Api, Event, Query, Service } from '@/lib/catalog/types';

/** 서비스 하나와의 관계. API와 이벤트는 위의 표와 같은 이름으로 적는다. */
export type Dependency = { name: string; href: string; groups: { kind: 'api' | 'graphql' | 'event'; items: Item[] }[] };
type Item = { text: string; href: string };
type Tie = { name: string; kind: Dependency['groups'][number]['kind']; item: Item };

const KINDS = ['api', 'graphql', 'event'] as const;
const byService = (ties: Tie[]): Dependency[] =>
  [...Map.groupBy(ties, (tie) => tie.name)]
    .map(([name, list]) => ({
      name,
      href: link.service(name),
      groups: KINDS.map((kind) => ({
        kind,
        items: list.filter((tie) => tie.kind === kind).map((tie) => tie.item),
      })).filter(({ items }) => items.length > 0),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

const itemOf = {
  api: (a: Api): Item => ({ text: a.summary, href: link.api(a.id) }),
  graphql: (q: Query): Item => ({ text: q.operation, href: link.query(q) }),
  event: (e: Event): Item => ({ text: e.purpose || e.id, href: link.event(e.id) }),
};

/**
 * 서비스가 의존하는 서비스와, 이 서비스에 의존하는 서비스. 이벤트는 구독하는 쪽이 발행하는 쪽에 의존한다.
 * 명세를 바꿀 때 살펴볼 서비스(users)와, 이 서비스가 영향을 받는 서비스(uses)를 나눈다.
 */
export function dependencies({ id, calls }: Service) {
  const own = ofService(id);
  const called = calls.map((api) => apiById(api)).filter((a) => a !== undefined);
  const queried = catalog.graphql.filter((q) => q.users.some((u) => u.service === id));
  return {
    users: byService([
      ...own.apis.flatMap((a) => a.users.map((u) => ({ name: u.service, kind: 'api' as const, item: itemOf.api(a) }))),
      ...own.queries.flatMap((q) =>
        q.users.map((u) => ({ name: u.service, kind: 'graphql' as const, item: itemOf.graphql(q) })),
      ),
      ...own.published.flatMap((e) =>
        e.subscribers.map((x) => ({ name: x.service, kind: 'event' as const, item: itemOf.event(e) })),
      ),
    ]),
    uses: byService([
      ...called.map((a) => ({ name: a.service, kind: 'api' as const, item: itemOf.api(a) })),
      ...queried.map((q) => ({ name: q.service, kind: 'graphql' as const, item: itemOf.graphql(q) })),
      ...own.subscribed.map((e) => ({ name: e.owner, kind: 'event' as const, item: itemOf.event(e) })),
    ]),
  };
}
