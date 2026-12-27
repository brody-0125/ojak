// 맵에서 고른 조건. 폼과 주소에 이 값만 남긴다.
import type { State } from './graph';

export const EVERYTHING: State = {
  focus: '',
  filter: { operator: 'AND', conditions: [] },
  depth: 1,
  view: 'services',
  group: '',
};
/** 서비스 대신 도메인이나 팀을 그리는 화면인지 */
export const overview = (view: string): view is 'domains' | 'teams' => view === 'domains' || view === 'teams';
/** 화면의 이름은 묶음의 이름에 s를 붙인 것이다. */
export const groupOf = (view: string) => view.slice(0, -1);
