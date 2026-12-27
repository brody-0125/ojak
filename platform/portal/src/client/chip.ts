// 적용한 조건 하나. 누르면 그 조건을 뺀다. 맵과 검색 페이지가 함께 쓴다.
import { button } from '@/styles/classes';
import { make } from './dom';
import { t } from './i18n';

/** note에는 조건을 빼면 어떻게 되는지 적는다. */
export function chip(condition: string, attributes: Record<string, string>, note = '') {
  return make(
    'button',
    {
      type: 'button',
      class: `${button} max-w-full bg-accent/12! hover:bg-accent/20! active:bg-accent/25!`,
      'aria-label': t('filter.remove', { condition }) + (note && `, ${note}`),
      ...attributes,
    },
    make('span', { class: 'truncate' }, condition),
    make('span', { 'aria-hidden': 'true', class: 'text-muted' }, '×'),
    note && make('span', { 'aria-hidden': 'true', class: 'text-muted' }, note),
  );
}
export const conditionText = (name: string, value: string) => t('filter.is', { name, value });
