// 홈에 보일 최근 변경. 한 명세의 새 버전이 여러 API를 바꾸면 한 줄로 모은다.
import { link } from '@/lib/catalog/links';
import { catalog } from '@/lib/catalog/store';
import type { VersionChange } from '@/lib/catalog/types';

const MOST_ROWS = 8,
  MOST_ITEMS = 3;

type Item = { name: string; href: string; added: boolean; breaking: boolean };
type Found = Item & { service: string; at: string; key: string };

const found = (service: string, spec: string, name: string, href: string, changes: VersionChange[]): Found[] =>
  changes.map((c) => ({
    service,
    at: c.at,
    key: `${spec} ${c.version}`,
    name,
    href: `${href}#changes`,
    added: c.kind === 'Added',
    breaking: c.breaking,
  }));

export function recentChanges() {
  const all = [
    ...catalog.apis.flatMap((a) => found(a.service, a.service, a.summary, link.api(a.id), a.changes)),
    ...catalog.events.flatMap((e) => found(e.owner ?? e.id, e.id, e.id, link.event(e.id), e.changes)),
  ];
  return [...Map.groupBy(all, (c) => c.key).values()]
    .map((items) => ({
      service: items[0].service,
      at: items[0].at,
      // 호환되지 않는 변경은 줄이지 않고 먼저 보인다.
      items: items.toSorted((a, b) => Number(b.breaking) - Number(a.breaking)).slice(0, MOST_ITEMS),
      more: Math.max(items.length - MOST_ITEMS, 0),
    }))
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, MOST_ROWS);
}
