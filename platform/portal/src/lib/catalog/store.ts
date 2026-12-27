// 포털 서버가 가진 사본. 화면은 이 파일과 select.ts로만 데이터를 읽는다.
import { AsyncLocalStorage } from 'node:async_hooks';
import { slugsOf } from './slug';
import type { Api, Data, Query } from './types';

// 요청마다 자기가 시작할 때의 사본만 본다. 화면을 만드는 도중에 사본이 바뀌어도 두 시점의 내용이 섞이지 않는다.
type Index = { apiById: Map<string, Api>; queryById: Map<string, Query>; teamSlugs: Map<string, string> };
type Copy = Index & { data: Data };

const current = new AsyncLocalStorage<Copy>();
const indexes = new WeakMap<object, Index>();

function copy() {
  const found = current.getStore();
  if (!found) throw new Error('This page is rendered only by the portal server.');
  return found;
}

export function within<T>(data: Data, run: () => T): T {
  let index = indexes.get(data.services);
  if (!index) {
    index = {
      apiById: new Map(data.apis.map((a) => [a.id, a])),
      queryById: new Map(data.graphql.map((q) => [q.id, q])),
      teamSlugs: slugsOf(data.teams),
    };
    indexes.set(data.services, index);
  }
  return current.run({ data, ...index }, run);
}

export const catalog = new Proxy({} as Data, { get: (_, name) => copy().data[name as keyof Data] });
export const apiById = (id: string) => copy().apiById.get(id);
export const queryById = (id: string) => copy().queryById.get(id);
export const teamSlug = (name: string) => copy().teamSlugs.get(name)!;
export const teamAt = (slug: string) => [...copy().teamSlugs].find(([, one]) => one === slug)?.[0];
