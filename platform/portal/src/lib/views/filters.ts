// 필터에서 고를 수 있는 필드와 값. value는 platform/lib/filter.js가 받는 값이다.
import type { Translate } from '@/i18n/translate';
import { catalog } from '@/lib/catalog/store';
import type { Found } from '@/lib/catalog/types';
import { NONE } from '../../../../lib/filter.js';

type Choice = { value: string; label: string };
export type FilterField = { field: string; label: string; values: Choice[] };
type Name = 'type' | 'relation' | 'team' | 'domain' | 'access' | 'personal';

/** 화면마다 쓰는 필드만 골라 받는다. relation은 맵에서 관계의 종류를 고르는 type이다. */
export function filterFields(t: Translate, names: Name[]): FilterField[] {
  const { services, teams, domains, graphql } = catalog;
  const none = (label: string, missing: boolean) => (missing ? [{ value: NONE, label }] : []);
  const all: Record<Name, FilterField> = {
    type: {
      field: 'type',
      label: t('search.type'),
      values: [
        { value: 'api', label: t('search.typeApi') },
        { value: 'event', label: t('search.typeEvent') },
        { value: 'graphql', label: t('search.typeGraphql') },
        { value: 'service', label: t('search.typeService') },
        { value: 'team', label: t('search.typeTeam') },
      ],
    },
    relation: {
      field: 'type',
      label: t('map.relations'),
      values: [
        { value: 'api', label: t('map.restCalls') },
        ...(graphql.length ? [{ value: 'graphql', label: t('map.graphqlCalls') }] : []),
        { value: 'event', label: t('map.events') },
      ],
    },
    team: {
      field: 'team',
      label: t('common.team'),
      values: [
        ...teams.map((team) => ({ value: team, label: team })),
        ...none(
          t('common.noTeam'),
          services.some((s) => !s.team),
        ),
      ],
    },
    domain: {
      field: 'domain',
      label: t('common.domain'),
      values: [
        ...Object.entries(domains).map(([value, { title }]) => ({ value, label: title })),
        ...none(
          t('common.noDomain'),
          services.some((s) => !s.domain),
        ),
      ],
    },
    access: {
      field: 'access',
      label: t('search.access'),
      values: [
        { value: 'ready', label: t('common.ready') },
        { value: 'approval', label: t('common.approval') },
        { value: 'draft', label: t('common.draft') },
      ],
    },
    personal: {
      field: 'personal',
      label: t('search.personalData'),
      values: [
        { value: 'true', label: t('search.included') },
        { value: 'false', label: t('search.notIncluded') },
      ],
    },
  };
  // 도메인을 하나도 정하지 않은 카탈로그에서는 도메인으로 거를 수 없다.
  return names.filter((name) => name !== 'domain' || Object.keys(domains).length).map((name) => all[name]);
}

/** 목록의 한 줄을 거를 때 보는 값. 검색과 같은 값을 써서 같은 필터에 같은 항목이 남게 한다. */
export function filterItem(type: Found['type'], ref: string) {
  const found = catalog.search.items.find((x) => x.type === type && x.ref === ref);
  const { team, domain, approval, draft, personal } = found ?? {};
  return JSON.stringify({ type, team, domain, approval, draft, personal });
}
