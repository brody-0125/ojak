// 서비스 맵의 화면. 조건이 바뀔 때마다 무엇을 그릴지 정하고(lib/map), 그리고(draw), 옆 칸과 조건 목록을 맞춘다.
import { copy } from '@/client/clipboard';
import { getJson } from '@/client/data';
import { make, need } from '@/client/dom';
import { storeFilter } from '@/client/filter/address';
import { onClear } from '@/client/filter/applied';
import { listen } from '@/client/filter/builder';
import { t } from '@/client/i18n';
import { choose } from '@/lib/map/choose';
import type { Placed } from '@/lib/map/geometry';
import { type Graph, narrowed, NONE, type Node, pairsOf } from '@/lib/map/graph';
import { lookup } from '@/lib/map/lookup';
import { mermaid } from '@/lib/map/mermaid';
import { move } from '@/lib/map/moves';
import type { Packed } from '@/lib/map/packed';
import { labelled, type MapSource } from '@/lib/map/source';
import { groupOf, overview } from '@/lib/map/state';
import { showConditions, showResets } from './conditions';
import { controls, find, form } from './controls';
import { draw, highlight } from './draw';
import { savePng, saveSvg } from './export';
import { minimap } from './minimap';
import { describe } from './panel';
import { serviceFlow } from './flow';
import { viewport } from './viewport';

/** 이보다 좁으면 위에서 아래로 배치한다. */
const NARROW = 640;
/** 서비스가 이보다 많으면 도메인이나 팀부터 보여 준다. */
const MANY = 60;

const { source, whole } = await getJson<{ source: MapSource; whole: Record<string, Packed> }>('/map.json').catch(
  (error) => {
    need('[data-note]').textContent = t('map.loadFailed');
    throw error;
  },
);
const data = labelled(source, t);
const pairs = pairsOf(data.messages);
const hrefs = new Map([...data.services, ...data.messages].map((x) => [x.id, x.href]));

const map = need('[data-map]');
const frame = need('[data-map-frame]');
const panel = need('[data-panel]');
const note = need('[data-note]');
const said = need('[data-said]');
const copied = need<HTMLTextAreaElement>('[data-copied]');

/** 화면에 그린 것과, 옮기기 전과 후의 자리 */
let drawn: Graph = { nodes: [], lines: [] };
let placed: Placed | undefined;
let shown: Placed | undefined;
let wasDown = false;

const down = () => (controls.moved() ? controls.movedDown() : map.getBoundingClientRect().width < NARROW);
const say = (text: string) => {
  said.textContent = text;
};
const hrefOf = (n: Node) =>
  n.shape === 'group' ? `?${groupOf(controls.state().view)}=${encodeURIComponent(n.id)}` : hrefs.get(n.id)!;

const screen = viewport(map, (view) => {
  mini.follow(view);
  flow.view(view);
});
const flow = serviceFlow(map, data, hrefOf, screen.panTo, dragCard);
const mini = minimap(need<SVGSVGElement>('[data-minimap]'), screen.center);

function paint() {
  const empty: Placed = { nodes: [], edges: [], groups: [], box: { x: 0, y: 0, w: 1, h: 1 }, tagged: true };
  const now = placed ? move(placed, controls.moves()) : empty;
  const { focus, group } = controls.state();
  shown = placed && now;
  const look = { focus, groupedBy: group, cross: controls.checked('cross'), animate: controls.checked('animate') };
  flow.paint(now, look);
  mini.draw(now, focus);
  showResets();
  return now;
}

/** refit이 거짓이면 보던 곳과 배율을 지킨다. step이 참이면 뒤로 가기로 돌아올 수 있게 기록을 더한다. */
function show({ refit = true, step = false } = {}) {
  // 고른 것이 있으면 도메인이나 팀이 아니라 서비스를 그린다.
  if (narrowed(controls.state()) && overview(controls.state().view)) controls.field('view').value = 'services';
  const state = controls.state();
  // 옆 칸이 열리고 닫히면 맵의 너비가 바뀌므로 자리를 정하기 전에 그린다.
  describe(panel, state.focus, data, pairs);
  need('[data-do=details]').hidden = panel.hidden;

  const choice = choose(data, whole, state, down(), t);
  ({ placed, drawn } = choice);
  map.classList.remove('focused');
  note.textContent = choice.note;
  say('');
  copied.hidden = true;
  showConditions(state, data, drawn);
  const list = need('[data-relation-list]');
  list.hidden = !drawn.lines.length;
  const kinds = { api: t('map.restCalls'), graphql: t('map.graphqlCalls'), event: t('map.events') };
  need('ul', list).replaceChildren(
    ...drawn.lines.map(({ from, to, items, kind }) =>
      make('li', {}, `${kinds[kind]}: ${from} → ${to} (${items.length}) · ${items.join(', ')}`),
    ),
  );
  controls.save(step);

  const now = paint();
  wasDown = down();
  if (refit) screen.open(now.box, startOf(now, state.focus));
  else screen.extend(now.box);
}

/** 처음 보여 줄 곳. 고른 카드나 관계가 가장 많은 카드를 가운데에 두고, 이름이 10픽셀보다 작아지지 않게 한다. */
function startOf({ nodes, edges }: Placed, focus: string) {
  const lines = (id: string) => edges.filter((e) => e.from === id || e.to === id).length;
  const at = nodes.find((n) => n.id === focus) ?? nodes.toSorted((a, b) => lines(b.id) - lines(a.id))[0];
  return { x: at?.x ?? 0, y: at?.y ?? 0, most: nodes.some((n) => n.head || n.sub) ? 1.3 : 1.6 };
}

function dragCard(id: string, x: number, y: number) {
  const original = placed?.nodes.find((n) => n.id === id);
  if (!original) return;
  controls.saveMoves(controls.moves().set(id, { dx: x - original.x, dy: y - original.y }), down());
  controls.save();
  screen.extend(paint().box);
}

function exportMap() {
  const target = need<SVGSVGElement>('[data-print-map]');
  const { focus, group } = controls.state();
  draw(target, shown!, { focus, groupedBy: group, cross: controls.checked('cross'), animate: false }, data, hrefOf);
  return target;
}

function select(id: string, group = false) {
  controls.select(id, group);
  show({ step: true });
  focusCard(id);
}
const focusCard = (id: string) =>
  map.querySelector<SVGAElement>(`a[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
function clearFocus() {
  controls.clearFocus();
  show({ step: true });
}

/** 찾는 칸에 적은 것과 가장 가까운 것을 고른다. */
function choice() {
  const value = find.value.trim();
  if (!value) return;
  const [first, ...others] = lookup(data, value);
  if (!first) return say(t('mapNote.noMatch', { value }));
  find.value = '';
  select(first.id);
  if (first.rank && others.length) say(t('mapNote.firstMatch', { count: others.length + 1, value }));
}

// 도구 모음
form.addEventListener('input', (e) => {
  if (e.target === find) {
    // 목록에서 고르면 바로 찾고, 글을 적는 동안에는 맵을 그대로 둔다.
    const { inputType } = e as InputEvent;
    if ((!inputType || inputType === 'insertReplacementText') && hrefs.has(find.value)) choice();
    return;
  }
  // 필터는 아래의 listen이 받는다.
  if ((e.target as Element).closest('[data-builder]')) return;
  // 보기만 바꾸는 항목은 배치와 확대를 그대로 둔다.
  const { name } = e.target as HTMLInputElement;
  if (name === 'animate' || name === 'cross') return show({ refit: false });
  controls.forgetMoves();
  show({ step: true });
});
form.addEventListener('submit', (e) => e.preventDefault());
listen(() => {
  // 값을 고르지 않은 조건을 더하거나 지우면 그릴 것이 그대로다.
  if (!storeFilter()) return;
  controls.forgetMoves();
  show({ step: true });
});
onClear(() => {
  storeFilter();
  controls.widen();
  show({ step: true });
});
find.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  choice();
});

// Esc를 누르면 고른 것을 푼다. 열린 메뉴가 있으면 client/menus.ts가 먼저 닫는다.
document.addEventListener('keydown', (e) => {
  const at = e.target as Element;
  if (e.key !== 'Escape' || e.defaultPrevented || document.fullscreenElement) return;
  if (!controls.state().focus || at.matches('input, select, textarea') || at.closest('header')) return;
  clearFocus();
  find.focus({ preventScroll: true });
});

/** 화살표 키와 버튼이 한 번에 옮기는 거리 */
const STEP = 40;
const WAYS: Record<string, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/** 카드를 끌지 않고 옮긴다. */
function nudge(id: string, way: string) {
  if (!placed?.nodes.some((n) => n.id === id)) return;
  const [x, y] = WAYS[way];
  const { dx = 0, dy = 0 } = controls.moves().get(id) ?? {};
  controls.saveMoves(controls.moves().set(id, { dx: dx + x * STEP, dy: dy + y * STEP }), down());
  controls.save();
  const now = paint();
  screen.extend(now.box);
  screen.reveal(now.nodes.find((n) => n.id === id)!);
}
// 맵 안에 초점이 있을 때만 받는 키. 화살표는 화면을, Shift와 화살표는 카드를 옮긴다.
map.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const way = e.key.startsWith('Arrow') ? e.key.slice(5).toLowerCase() : '';
  const id = (e.target as Element).closest<SVGAElement>('a')?.dataset.id;
  if (way && e.shiftKey && id !== undefined) {
    nudge(id, way);
    focusCard(id);
  } else if (way) screen.pan(...WAYS[way]);
  else if (e.key === '+' || e.key === '=') screen.zoom(1.4);
  else if (e.key === '-') screen.zoom(0.7);
  else return;
  e.preventDefault();
});

const ACTIONS: Record<string, () => unknown> = {
  in: () => screen.zoom(1.4),
  out: () => screen.zoom(0.7),
  fit: () => screen.fit(),
  full: () => (document.fullscreenElement ? document.exitFullscreen() : frame.requestFullscreen()),
  details: () => panel.scrollIntoView({ block: 'start' }),
  tidy() {
    controls.forgetMoves();
    show();
  },
  reset() {
    controls.open('');
    show({ step: true });
  },
  async link() {
    say(t((await copy(location.href, copied)) ? 'mapNote.linkCopied' : 'mapNote.copyLinkBelow'));
  },
  async mermaid() {
    const titles =
      controls.state().group === 'domain'
        ? { ...data.domains, [NONE]: t('common.noDomain') }
        : { [NONE]: t('common.noTeam') };
    say(t((await copy(mermaid(drawn, titles), copied)) ? 'mapNote.mermaidCopied' : 'mapNote.copyMermaidBelow'));
  },
  svg: () => shown && saveSvg(exportMap(), shown.box),
  png: () => shown && savePng(exportMap(), shown.box).catch((e: Error) => say(e.message)),
};
/** 새 탭이나 새 창으로 여는 동작은 그대로 둔다. */
const opensElsewhere = (e: MouseEvent) => e.ctrlKey || e.metaKey || e.shiftKey;

frame.addEventListener('click', (e) => {
  const at = (selector: string) => (e.target as Element).closest<HTMLElement>(selector);
  const action = at('button[data-do]')?.dataset.do;
  const way = at('[data-move]')?.dataset.move;
  const picked = at('[data-pick]')?.dataset.pick;
  if (at('[data-clear=focus]')) {
    clearFocus();
    (form.querySelector<HTMLElement>('[data-clear]') ?? find).focus({ preventScroll: true });
  }
  if (action) {
    ACTIONS[action]();
    at('details')?.removeAttribute('open');
  }
  if (way) nudge(controls.state().focus, way);
  if (picked && !opensElsewhere(e)) {
    e.preventDefault();
    select(picked);
  }
});
if (!document.fullscreenEnabled) need('[data-do=full]').hidden = true;

// 카드
map.addEventListener('click', (e) => {
  const card = (e.target as Element).closest('a');
  if (card?.dataset.id === undefined || opensElsewhere(e)) return;
  e.preventDefault();
  select(card.dataset.id, card.classList.contains('group'));
});
map.addEventListener('focusin', (e) => {
  const card = (e.target as Element).closest('a');
  const node = card?.matches(':focus-visible') && shown?.nodes.find((n) => n.id === card.dataset.id);
  if (node) screen.reveal(node);
});
for (const type of ['pointerover', 'focusin'])
  map.addEventListener(type, (e) => highlight(map, (e.target as Element).closest?.('a')?.dataset.id));
for (const type of ['pointerleave', 'focusout']) map.addEventListener(type, () => map.classList.remove('focused'));

// 처음 열기
const domains = new Set(data.services.map((s) => s.domain));
const firstView = data.services.length <= MANY ? 'services' : domains.size > 1 ? 'domains' : 'teams';
controls.open(location.search, firstView);
show();
window.addEventListener('popstate', () => {
  controls.open(location.search);
  show();
});
new ResizeObserver(() => {
  if (down() !== wasDown) show();
  else screen.resized();
}).observe(map);
