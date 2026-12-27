// 맵 위의 도구 모음. 고른 조건은 이 폼과 주소에만 둔다.
import { need } from '@/client/dom';
import { keep, restore } from '@/client/query';
import { openFilter, storeFilter } from '@/client/filter/address';
import { filter, put } from '@/client/filter/builder';
import { narrowed, type State } from '@/lib/map/graph';
import { type Moves, readMoves, writeMoves } from '@/lib/map/moves';
import { groupOf, overview } from '@/lib/map/state';

type Field = HTMLInputElement | HTMLSelectElement;
export type Name = keyof State | 'cross' | 'animate' | 'at' | 'way';

export const form = need<HTMLFormElement>('[data-map-tools]');
export const find = need<HTMLInputElement>('[data-find]');

const field = (name: Name) => form.elements.namedItem(name) as Field;
const checked = (name: Name) => (field(name) as HTMLInputElement).checked;

/** 처음 여는 화면은 서비스의 수에 따라 달라, 데이터를 받은 뒤에 정한다. */
let defaults: Record<string, string> = { depth: '1', view: 'services' };

export const controls = {
  field,
  checked,
  state: (): State => ({
    focus: field('focus').value,
    filter: filter(),
    depth: Number(field('depth').value),
    view: field('view').value,
    group: field('group').value,
  }),
  /** 주소에 적힌 조건으로 폼을 채운다. */
  open(search: string, view = defaults.view) {
    defaults = { ...defaults, view };
    form.reset();
    field('focus').value = '';
    this.forgetMoves();
    field('view').value = view;
    restore(form, search);
    openFilter(search);
  },
  save: (step = false) => keep(form, defaults, step),

  /** 묶음을 고르면 그 안의 서비스로, 서비스나 메시지를 고르면 그 관계로 좁힌다. */
  select(id: string, group: boolean) {
    if (group) {
      const now = filter();
      const place = { field: groupOf(field('view').value), comparison: 'EQUALS', value: id };
      const nested = now.conditions.some((x) => 'conditions' in x);
      // 다른 조건은 남기고 더한다. OR 안에 그룹이 있으면 한 번 더 묶을 수 없어 새로 고른 것만 남긴다.
      const others = now.operator === 'AND' ? now.conditions : nested ? [] : [now];
      put({ operator: 'AND', conditions: [...others, place] });
      storeFilter();
    } else field('focus').value = id;
    this.forgetMoves();
  },
  clearFocus() {
    field('focus').value = '';
    this.widen();
  },
  /** 고른 것이나 필터를 뺀 뒤에 볼 화면을 정한다. */
  widen() {
    // 서비스가 많으면 전체를 한 번에 그리지 못하므로 처음 화면으로 돌아간다.
    if (overview(defaults.view) && !narrowed(this.state())) field('view').value = defaults.view;
    this.forgetMoves();
  },

  /** 옮긴 카드. 옮길 때의 방향도 함께 두어, 폭이 다른 화면에서도 같은 자리에 놓이게 한다. */
  moves: () => readMoves(field('at').value),
  moved: () => Boolean(field('at').value),
  movedDown: () => field('way').value === 'down',
  saveMoves(moves: Moves, down: boolean) {
    if (!field('at').value) field('way').value = down ? 'down' : '';
    field('at').value = writeMoves(moves);
  },
  forgetMoves() {
    field('at').value = '';
    field('way').value = '';
  },
};
