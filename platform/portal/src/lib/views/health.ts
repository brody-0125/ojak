import type { Translate } from '@/i18n/translate';
import { link } from '@/lib/catalog/links';
import { catalog } from '@/lib/catalog/store';
import type { GapKind } from '@/lib/catalog/types';

const CHECKS: { kind: GapKind; href: (id: string) => string }[] = [
  { kind: 'serviceWithoutTeam', href: link.service },
  { kind: 'serviceWithoutDescription', href: link.service },
  { kind: 'serviceWithoutDomain', href: link.service },
  { kind: 'serviceWithoutDeployment', href: link.service },
  { kind: 'operationWithoutCaller', href: link.operation },
  { kind: 'eventWithoutSubscriber', href: link.event },
];

type Item = { name: string; href: string };

/** 빠진 정보를 종류마다, 그 안에서는 맡은 팀마다 모은다. 팀이 없으면 team이 비어 있다. */
export const healthChecks = (t: Translate) =>
  CHECKS.map(({ kind, href }) => {
    const gaps = catalog.gaps.filter((g) => g.kind === kind);
    const teams = Map.groupBy(gaps, (g) => g.team);
    const nameOf = (team?: string) => team ?? t('common.noTeam');
    return {
      id: kind,
      title: t(`health.${kind}`),
      fix: t(`health.${kind}Fix`),
      count: gaps.length,
      teams: [...teams]
        .map(([team, list]) => ({
          name: nameOf(team),
          href: team === undefined ? undefined : link.team(team),
          items: list.map((g): Item => ({ name: g.id, href: href(g.id) })),
        }))
        .sort((a, b) => (a.name < b.name ? -1 : 1)),
    };
  });
