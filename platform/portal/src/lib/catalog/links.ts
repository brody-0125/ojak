// 포털 안의 주소. 화면마다 직접 적지 않고 여기에서만 만든다.
import { queryById, teamSlug } from './store';
import type { Query } from './types';

const encode = encodeURIComponent;

export const queryAnchor = (q: Query) => q.id.slice(q.service.length + 1);

export const link = {
  service: (id: string) => `/services/${encode(id)}/`,
  api: (id: string) => `/apis/${encode(id)}/`,
  event: (id: string) => `/events/${encode(id)}/`,
  team: (name: string) => `/teams/${encode(teamSlug(name))}/`,
  domain: (id: string) =>
    `/services/?${new URLSearchParams({
      filter: JSON.stringify({
        operator: 'AND',
        conditions: [{ field: 'domain', comparison: 'EQUALS', value: id }],
      }),
    })}`,
  /** 드로어에 보일 요약. 종류의 이름은 페이지의 주소와 같다. */
  summary: (page: string) => `/summary${page}`,
  map: (chosen: Record<string, string>) => `/map/?${new URLSearchParams(chosen)}`,
  spec: (service: string, type: string) => `/services/${encode(service)}/${type}/`,
  specFile: (file: string) => `/specs/${file}`,
  query: (q: Query) => `/services/${encode(q.service)}/graphql/#${encode(queryAnchor(q))}`,
  /** REST API나 GraphQL 항목. 둘은 ID의 모양이 같다. */
  operation: (id: string) => {
    const query = queryById(id);
    return query ? link.query(query) : link.api(id);
  },
};
