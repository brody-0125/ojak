// 고른 조건으로 무엇을 그릴지 정한다. 너무 많으면 범위를 줄이고 그 이유를 적는다.
import type { Key, Translate } from '@/i18n/translate';
import { conditionsOf } from '../../../../lib/filter.js';
import type { Placed } from './geometry';
import { type Data, graph, type Graph, narrowed, type State } from './graph';
import { layout, small } from './layout';
import { cut, type Packed, unpack } from './packed';
import { EVERYTHING, overview } from './state';

export type Choice = { placed?: Placed; drawn: Graph; note: string };
const NOTHING: Graph = { nodes: [], lines: [] };

/** 그릴 것이 많을 때 차례로 줄여 보는 범위와 그때 알릴 말 */
function steps(s: State): { state: State; note?: Key }[] {
  return [
    { state: s },
    ...(s.depth > 2 ? [{ state: { ...s, depth: 2 }, note: 'mapNote.onlyTwoSteps' as const }] : []),
    ...(s.depth > 1 ? [{ state: { ...s, depth: 1 }, note: 'mapNote.onlyDirect' as const }] : []),
    ...(s.view === 'messages'
      ? [{ state: { ...s, depth: 1, view: 'events' }, note: 'mapNote.apisAsLines' as const }]
      : []),
    { state: { ...s, depth: 1, view: 'services' }, note: 'mapNote.messagesAsLines' },
  ];
}

/** 그린 것의 수 */
function summary({ nodes }: Graph, data: Data, s: State, t: Translate) {
  const count = (shape: string) => nodes.filter((n) => n.shape === shape).length;
  const some = (key: Key, shape: string) => (count(shape) ? [t(key, { count: count(shape) })] : []);
  const first =
    count('group') && overview(s.view)
      ? t(`mapNote.${s.view}`, { count: count('group') })
      : t('mapNote.services', { count: count('service'), total: data.services.length });
  let note = [
    first,
    ...some('mapNote.event', 'event'),
    ...some('mapNote.api', 'api'),
    ...some('mapNote.graphql', 'graphql'),
  ].join(', ');
  if (!nodes.length) note = t('mapNote.nothing', { note });
  const personal = conditionsOf(s.filter).some(
    (x) => x.field === 'personal' && x.value === (x.comparison === 'EQUALS'),
  );
  if (personal && data.messages.some((m) => m.kind === 'graphql')) note = t('mapNote.graphqlLeftOut', { note });
  return note;
}

export function choose(data: Data, whole: Record<string, Packed>, s: State, down: boolean, t: Translate): Choice {
  const known = (id: string) => data.services.some((x) => x.id === id) || data.messages.some((x) => x.id === id);
  const draw = (drawn: Graph, placed: Placed): Choice => ({ placed, drawn, note: summary(drawn, data, s, t) });
  if (s.focus && !known(s.focus)) return { drawn: NOTHING, note: t('mapNote.notFound', { name: s.focus }) };

  if (narrowed(s)) {
    for (const { state, note } of steps(s)) {
      const found = graph(data, state, t);
      if (!small(found)) continue;
      const choice = draw(found, layout(found, down));
      return note ? { ...choice, note: t(note, { note: choice.note }) } : choice;
    }
    return { drawn: NOTHING, note: t('mapNote.tooManyServices') };
  }

  const all = graph(data, s, t);
  const ready = whole[`${s.view} ${overview(s.view) ? '' : s.group}`];
  const filtered = s.filter.conditions.length > 0;
  if (small(all) && (down || filtered || !ready)) return draw(all, layout(all, down));
  if (!ready) return { drawn: NOTHING, note: t('mapNote.tooManyItems', { count: all.nodes.length }) };
  if (!filtered) return draw(all, unpack(all, ready));
  // 거르기 전의 배치에서 남은 것만 보여 준다.
  return draw(all, cut(unpack(graph(data, { ...s, filter: EVERYTHING.filter }, t), ready), all));
}
