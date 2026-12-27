// 적용한 필터를 버튼으로 늘어놓는다. 누르면 그 조건이나 그룹을 뺀다.
import type { Condition, Group } from '../../../../lib/filter.js';
import { chip } from '../chip';
import { make, need } from '../dom';
import { t } from '../i18n';
import { applied, filter, put, removePart } from './builder';

const form = need<HTMLFormElement>('[data-builder]').closest('form')!;
const chips = need('[data-chips]', form);
const reset = form.querySelector<HTMLButtonElement>('[data-reset]');
const buttons = () => [...chips.querySelectorAll('button')];
const shown = new WeakMap<Element, Element>();

type Options = {
  /** 조건마다 그것만 뺐을 때의 결과 수를 함께 적는다. */
  count?: (filter: Group) => number;
  /** 필터가 아닌 조건. 맨 앞에 놓는다. */
  first?: HTMLElement[];
  /** 지금 쓰이지 않는 조건은 적지 않는다. */
  used?: (part: Condition | Group) => boolean;
};
export function showApplied({ count, first = [], used = () => true }: Options = {}) {
  const all = applied().filter(({ part }) => used(part));
  const focused = buttons().indexOf(document.activeElement as HTMLButtonElement);
  const either = filter().operator === 'OR';
  chips.replaceChildren(
    ...first,
    ...all.flatMap(({ element, text }, i) => {
      const note = count && t('search.resultCount', { count: count(filter({ without: element })) });
      const made = chip(text, { 'data-clear': '' }, note);
      shown.set(made, element);
      return either && i > 0 ? [make('span', { class: 'text-small text-muted' }, t('filter.orWord')), made] : [made];
    }),
  );
  // 버튼을 새로 만들어도 초점이 있던 자리를 지킨다.
  if (focused >= 0)
    buttons()
      .at(Math.min(focused, buttons().length - 1))
      ?.focus({ preventScroll: true });
  if (reset) reset.hidden = !all.length;
  // 메뉴를 접어도 몇 개를 걸었는지 보이게 한다.
  need('[data-filters-label]', form).textContent = all.length
    ? t('filter.on', { count: all.length })
    : t('filter.title');
}

/** 누른 버튼은 사라지므로 초점을 옮긴다. 하나를 빼면 다음 조건으로, 남은 것이 없으면 찾는 칸으로 간다. */
export function onClear(change: () => void) {
  form.addEventListener('click', (e) => {
    const pressed = (e.target as Element).closest('[data-clear], [data-reset]');
    const part = pressed && shown.get(pressed);
    if (!pressed || (pressed !== reset && !part)) return;
    const at = buttons().indexOf(pressed as HTMLButtonElement);
    if (part) removePart(part);
    else put({ operator: 'AND', conditions: [] });
    change();
    (
      buttons()[at] ??
      buttons().at(-1) ??
      form.querySelector<HTMLElement>('[type=search]') ??
      need('summary', form)
    ).focus({ preventScroll: true });
  });
}
