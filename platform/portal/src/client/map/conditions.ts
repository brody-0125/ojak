// 지금 적용한 조건의 목록과, 조건에 따라 보이고 숨는 도구
import { chip, conditionText } from '@/client/chip';
import { need } from '@/client/dom';
import { showApplied } from '@/client/filter/applied';
import { t } from '@/client/i18n';
import { type Data, type Graph, isPlace, narrowed, type State } from '@/lib/map/graph';
import { overview } from '@/lib/map/state';
import { conditionsOf } from '../../../../lib/filter.js';
import { controls } from './controls';

export function showConditions(s: State, data: Data, drawn: Graph) {
  const name = data.messages.find((m) => m.id === s.focus)?.name ?? s.focus;
  showApplied({
    first: s.focus ? [chip(conditionText(t('map.selected'), name), { 'data-clear': 'focus' })] : [],
    // 카드를 고르면 서비스를 고르는 조건은 쓰지 않는다.
    used: (part) => !s.focus || !('conditions' in part ? conditionsOf(part) : [part]).every(isPlace),
  });
  need('[data-move-card]').hidden = !s.focus;
  need('[data-one]').hidden = !s.focus || !conditionsOf(s.filter).some(isPlace);
  need('[data-near]').hidden = !narrowed(s);
  need('[data-cards]').hidden = overview(s.view);
  for (const option of (controls.field('view') as HTMLSelectElement).options)
    if (overview(option.value)) option.disabled = narrowed(s);

  const kinds = new Set<string>([...drawn.nodes.map((n) => n.shape), ...drawn.lines.map((l) => `${l.kind} line`)]);
  for (const key of document.querySelectorAll<HTMLElement>('[data-key]')) key.hidden = !kinds.has(key.dataset.key!);
}

export function showResets() {
  need('[data-do=tidy]').hidden = !controls.moved();
  need('[data-do=reset]').hidden = !location.search;
}
