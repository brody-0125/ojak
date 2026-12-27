// 사본에서 화면이 쓸 것을 고르는 함수. 어떻게 보여 줄지는 모른다.
import { catalog } from './store';

export const serviceById = (id?: string) => catalog.services.find((s) => s.id === id);
export const eventById = (id?: string) => catalog.events.find((e) => e.id === id);
export const specByFile = (file: string) => catalog.services.flatMap((s) => s.specs).find((x) => x.file === file);

/** 서비스 하나가 제공하고 쓰는 것 */
export const ofService = (id: string) => ({
  apis: catalog.apis.filter((a) => a.service === id),
  queries: catalog.graphql.filter((q) => q.service === id),
  published: catalog.events.filter((e) => e.owner === id),
  subscribed: catalog.events.filter((e) => e.subscribers.some((x) => x.service === id)),
});

/** 팀 하나가 맡은 것 */
export function ofTeam(name: string) {
  const mine = <T extends { team?: string }>(list: T[]) => list.filter((x) => x.team === name);
  return { services: mine(catalog.services), apis: mine(catalog.apis), events: mine(catalog.events) };
}

export const proposalsOf = (service?: string) => catalog.proposals.filter((p) => !service || p.service === service);
