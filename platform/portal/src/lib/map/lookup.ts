import type { Data } from './graph';

/** 이름이 같은 것, 이름이 그 글로 시작하는 것, 이름이나 설명에 그 글이 있는 것 순서로 찾는다. */
export function lookup({ services, messages }: Data, value: string) {
  const asked = value.trim().toLowerCase();
  if (!asked) return [];
  const rank = (id: string, about: string) => {
    const name = id.toLowerCase();
    if (name === asked) return 0;
    if (name.startsWith(asked)) return 1;
    return `${name} ${about.toLowerCase()}`.includes(asked) ? 2 : 3;
  };
  return [
    ...services.map((s) => ({ id: s.id, rank: rank(s.id, s.title) })),
    ...messages.map((m) => ({ id: m.id, rank: rank(m.id, [m.name, m.head, m.about ?? ''].join(' ')) })),
  ]
    .filter((x) => x.rank < 3)
    .sort((a, b) => a.rank - b.rank);
}
