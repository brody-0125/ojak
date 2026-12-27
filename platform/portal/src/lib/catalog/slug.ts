/** 경로로 쓸 수 없는 글자를 바꾼다. 팀 이름은 사람이 자유롭게 적는다. */
const slug = (name: string) =>
  name
    .trim()
    .replace(/[\s/\\?#%]+/g, '-')
    .replace(/^\.+/, '');

/** 이름마다 다른 경로. 바꾼 이름이 비거나 겹치면 번호를 붙인다. */
export function slugsOf(names: string[]) {
  const made = new Map<string, string>();
  for (const name of names) {
    const base = slug(name) || 'team';
    const used = new Set(made.values());
    let found = base;
    for (let n = 2; used.has(found); n += 1) found = `${base}-${n}`;
    made.set(name, found);
  }
  return made;
}
