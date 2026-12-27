// 검색 색인. 항목은 platform/lib/portal.js가 만들고, 여기서 화면의 주소를 더한다.
import { link } from '@/lib/catalog/links';
import { catalog } from '@/lib/catalog/store';
import type { Found } from '@/lib/catalog/types';

const HREF: Record<Found['type'], (ref: string) => string> = {
  API: link.api,
  GraphQL: link.operation,
  Event: link.event,
  Team: link.team,
  Service: link.service,
};

/** 드로어로 열 수 있는 종류 */
const SUMMARY = new Set<Found['type']>(['API', 'Event', 'Service']);

/** 도메인에는 페이지가 없어, 그 도메인으로 거른 서비스 목록을 연다. */
const domainItems = () =>
  Object.entries(catalog.domains).map(([id, { title, description = '' }]) => ({
    ...{ type: 'Domain', ref: id, id, name: title, address: '', summary: description, fields: [], text: '' },
    href: link.domain(id),
  }));

export const GET = () => {
  const { items, synonyms } = catalog.search;
  const found = items.map((item) => {
    const href = HREF[item.type](item.ref);
    return { ...item, href, ...(SUMMARY.has(item.type) && { peek: link.summary(href) }) };
  });
  return Response.json({ items: [...found, ...domainItems()], synonyms });
};
