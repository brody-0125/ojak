import { ofService } from '@/lib/catalog/select';
import { catalog } from '@/lib/catalog/store';
import type { Service } from '@/lib/catalog/types';
import type { Translate } from '@/i18n/translate';

const rowOf = (service: Service) => {
  const { apis, published, subscribed } = ofService(service.id);
  return { service, apis: apis.length, published: published.length, subscribed: subscribed.length };
};

/** 도메인마다 묶은 서비스. 도메인을 하나도 적지 않았으면 제목 없는 표 하나가 된다. */
export function serviceGroups(t: Translate) {
  const { services, domains } = catalog;
  const groups: { title?: string; description?: string; list: Service[] }[] = [
    ...Object.entries(domains).map(([id, domain]) => ({ ...domain, list: services.filter((s) => s.domain === id) })),
    {
      title: Object.keys(domains).length ? t('common.noDomain') : undefined,
      list: services.filter((s) => !s.domain),
    },
  ];
  return groups.filter((g) => g.list.length).map(({ list, ...group }) => ({ ...group, rows: list.map(rowOf) }));
}
