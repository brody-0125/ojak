import type { Translate } from '@/i18n/translate';
import type { Api } from '@/lib/catalog/types';

/** 지금 쓸 수 있는지. 구현하지 않은 API는 승인이 필요 없어도 쓸 수 있다고 적지 않는다. */
export function accessOf({ callers, draft }: Pick<Api, 'callers' | 'draft'>, t: Translate) {
  if (draft) return t(callers ? 'common.draftApproval' : 'common.draft');
  return t(callers ? 'common.approval' : 'common.ready');
}

type Label = { tone: 'quiet' | 'plain' | 'warn'; text: string };
/** 화면에 붙이는 라벨. 여러 개일 수 있다. */
export function labelsOf(api: Pick<Api, 'callers' | 'draft' | 'serverOnly' | 'deprecated'>, t: Translate) {
  const { callers, draft, serverOnly, deprecated } = api;
  const all: (Label | false | null)[] = [
    draft && { tone: 'warn', text: t('common.draft') },
    deprecated && { tone: 'warn', text: t('common.deprecated') },
    callers && { tone: 'plain', text: t('common.approval') },
    !draft && !callers && { tone: 'quiet', text: t('common.ready') },
    serverOnly && { tone: 'plain', text: t('common.serverOnly') },
  ];
  return all.filter((x) => Boolean(x)) as Label[];
}
