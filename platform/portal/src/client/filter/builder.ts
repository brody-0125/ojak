// 필터 화면과 필터(platform/lib/filter.js의 JSON) 사이를 옮긴다. 화면에 있는 조건이 곧 지금의 필터다.
import { type Condition, FIELDS, type Group } from '../../../../lib/filter.js';
import { need } from '../dom';
import { t } from '../i18n';

type Part = Condition | Group;

const root = need('[data-builder]');
const list = (group: Element) => need('[data-conditions]', group);
const field = (row: Element, name: 'field' | 'comparison' | 'value') => need<HTMLSelectElement>(`[data-${name}]`, row);
const parts = (group: Element) => [...list(group).children] as HTMLElement[];
const isGroup = (part: Element) => part.hasAttribute('data-group');
const copy = (selector: string) => need<HTMLTemplateElement>(selector).content.cloneNode(true) as DocumentFragment;

/** 그룹마다 하나씩 있는 AND와 OR의 선택 상자. 조건이 둘 이상일 때만 둘째 조건 앞에 나온다. */
const operators = new WeakMap<Element, HTMLSelectElement>();
function operator(group: Element) {
  const found = operators.get(group) ?? need<HTMLSelectElement>('select', copy('template[data-new=operator]'));
  operators.set(group, found);
  return found;
}
/** 조건 앞에 묶는 말을 적는다. 한 그룹은 모두 같은 말로 묶으므로 둘째 조건에서 고르고, 나머지는 그 말을 따라간다. */
function join(group: Element) {
  const select = operator(group);
  parts(group).forEach((part, i) => {
    const lead = need('[data-join]', part);
    lead.toggleAttribute('data-first', i === 0);
    if (i === 1) {
      // 이미 있는 자리에 다시 넣으면 초점을 잃는다.
      if (lead.firstChild !== select) lead.replaceChildren(select);
    } else lead.textContent = i ? select.selectedOptions[0].text : t('filter.where');
  });
}

/** 개인정보처럼 참과 거짓인 필드는 JSON에도 참과 거짓으로 적는다. */
const valueOf = (name: string, text: string) =>
  typeof FIELDS[name].allowed?.[0] === 'boolean' ? text === 'true' : text;

function fillValues(row: Element) {
  const value = field(row, 'value');
  value.replaceChildren(value.options[0], copy(`template[data-values="${field(row, 'field').value}"]`));
  value.value = '';
}
function condition(from?: Condition) {
  const row = copy('template[data-new=condition]').firstElementChild as HTMLElement;
  if (from) {
    const name = field(row, 'field');
    name.value = from.field;
    // 다른 화면의 필터를 옮겨 와, 이 화면에 없는 필드가 들어 있다.
    if (!name.value) throw new Error(from.field);
  }
  fillValues(row);
  if (from) {
    field(row, 'comparison').value = from.comparison;
    const value = field(row, 'value');
    const text = String(from.value);
    // 카탈로그에서 사라진 팀이나 도메인도 무엇을 골랐는지 보여 준다.
    if (![...value.options].some((o) => o.value === text)) value.add(new Option(text, text));
    value.value = text;
  }
  return row;
}
function group(from?: Group) {
  const box = copy('template[data-new=group]').firstElementChild as HTMLElement;
  operator(box).value = from?.operator ?? 'OR';
  list(box).append(
    ...(from?.conditions.length ? from.conditions.map((c) => condition(c as Condition)) : [condition()]),
  );
  join(box);
  return box;
}

/** 필터를 화면에 옮긴다. 이 화면에서 쓸 수 없는 필터면 오류를 내고 화면을 그대로 둔다. */
export function put(filter: Group) {
  const made = filter.conditions.map((part) => ('conditions' in part ? group(part) : condition(part)));
  operator(root).value = filter.operator;
  list(root).replaceChildren(...made);
  join(root);
}

/** 화면의 조건 하나나 그룹 하나를 읽는다. 값을 아직 고르지 않은 조건은 없는 것으로 본다. */
type Change = { row?: Element; value?: string; without?: Element };
function read(part: Element, change: Change): Part | undefined {
  if (part === change.without) return undefined;
  if (isGroup(part)) {
    const conditions = parts(part).flatMap((x) => read(x, change) ?? []);
    return conditions.length ? { operator: operator(part).value, conditions } : undefined;
  }
  const name = field(part, 'field').value;
  const text = part === change.row ? change.value! : field(part, 'value').value;
  if (!text) return undefined;
  return { field: name, comparison: field(part, 'comparison').value, value: valueOf(name, text) };
}
/** 지금의 필터. change를 넘기면 그렇게 바꾸었을 때의 필터를 돌려준다. */
export const filter = (change: Change = {}): Group => ({
  operator: operator(root).value,
  conditions: parts(root).flatMap((part) => read(part, change) ?? []),
});

/** 값을 고른 조건과 그룹을 화면의 요소와 함께 돌려준다. */
export const applied = () =>
  parts(root).flatMap((element) => {
    const part = read(element, {});
    return part ? [{ element, part, text: textOf(element) }] : [];
  });
const chosen = (select: HTMLSelectElement) => select.selectedOptions[0];
/** 옆에 적은 결과 수를 뺀 이름 */
const nameOf = (option: HTMLOptionElement) => (option.dataset.name ??= option.text);
function textOf(part: Element): string {
  if (isGroup(part)) {
    const join = operator(part).value === 'OR' ? 'filter.joinOr' : 'filter.joinAnd';
    return parts(part)
      .filter((row) => field(row, 'value').value)
      .map(textOf)
      .reduce((a, b) => t(join, { a, b }));
  }
  const name = chosen(field(part, 'field')).text;
  const value = nameOf(chosen(field(part, 'value')));
  return t(field(part, 'comparison').value === 'EQUALS' ? 'filter.is' : 'filter.isNot', { name, value });
}

/** 값을 고르기 전에 결과가 몇 건인지 알 수 있게 한다. 결과가 없는 값은 고를 수 없다. */
export function showCounts(count: (filter: Group) => number) {
  for (const row of root.querySelectorAll('[data-condition]'))
    for (const option of field(row, 'value').options) {
      if (!option.value) continue;
      const left = count(filter({ row, value: option.value }));
      option.text = t('filter.option', { name: nameOf(option), count: left });
      option.disabled = left === 0 && !option.selected;
    }
}

/** 메뉴 밖에서 조건이나 그룹을 뺀다. */
export function removePart(part: Element) {
  part.remove();
  join(root);
}

/** 지운 자리의 다음 조건으로, 없으면 조건 추가 버튼으로 초점을 옮긴다. */
function drop(part: Element) {
  const box = part.closest('[data-conditions]')!;
  const next = part.nextElementSibling ?? part.previousElementSibling;
  part.remove();
  const inner = box.closest('[data-group]');
  if (!next && inner) return drop(inner);
  join(inner ?? root);
  (next?.querySelector<HTMLElement>('[data-drop]') ?? need('[data-add]', root)).focus();
}

export function listen(change: () => void) {
  root.addEventListener('change', (e) => {
    const row = (e.target as Element).closest('[data-condition]');
    if (row && e.target === field(row, 'field')) fillValues(row);
    join((e.target as Element).closest('[data-group]') ?? root);
    change();
  });
  root.addEventListener('click', (e) => {
    const target = e.target as Element;
    const dropped = target.closest('[data-drop]');
    const add = target.closest<HTMLElement>('[data-add]');
    if (dropped) drop(dropped.closest('[data-condition], [data-group]')!);
    if (add) {
      const made = add.dataset.add === 'group' ? group() : condition();
      const box = add.closest('[data-group]') ?? root;
      list(box).append(made);
      join(box);
      need(made.matches('[data-group]') ? '[data-conditions] select' : '[data-field]', made).focus();
    }
    if (dropped || add) change();
  });
  // 처음 펼치면 조건 하나를 바로 고를 수 있게 한다.
  root.closest('details')!.addEventListener('toggle', () => {
    if (!parts(root).length) {
      list(root).append(condition());
      join(root);
      change();
    }
  });
}
