// 잠금 파일과 ojak.yaml에 적힌 경로는 저장소 안만 가리킬 수 있다. MR로 들어온 값이 개발자의 다른 파일을 지우거나 덮어쓰지 않게 한다.
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

/** 받은 패키지와 빌드 결과. 여기에 복사된 ojak.yaml은 프로젝트가 아니다. */
const SKIPPED = new Set(['node_modules', 'vendor', 'build', 'target', 'dist']);
/** 저장소에서 이름이 같은 파일을 깊이에 상관없이 찾는다. 점으로 시작하는 폴더와 안에 든 다른 Git 저장소는 보지 않는다. */
export function findFiles(root, name) {
  const top = root.replace(/\/$/, ''), found = [], left = [''];
  while (left.length) {
    const dir = left.pop();
    let entries;
    try { entries = readdirSync(`${top}/${dir}`, { withFileTypes: true }); } catch (e) { if (dir && ['EACCES', 'ENOENT'].includes(e.code)) continue; throw e; }
    if (dir && entries.some((e) => e.name === '.git')) continue;
    for (const e of entries) {
      if (e.isDirectory()) { if (!e.name.startsWith('.') && !SKIPPED.has(e.name)) left.push(`${dir}${e.name}/`); }
      else if (e.name === name) found.push(`${dir}${name}`);
    }
  }
  return found.sort();
}

/** from부터 저장소의 맨 위까지 올라가며 test를 만족하는 첫 폴더. root와 from은 절대 경로다. */
export function nearest(root, from, file, test = () => true) {
  for (let at = resolve(from); at === root || at.startsWith(`${root}/`); at = dirname(at)) if (existsSync(`${at}/${file}`) && test(`${at}/${file}`)) return at;
  return undefined;
}

const linked = (path) => { try { lstatSync(path); return true; } catch { return false; } };

/** base에서 path를 따라갔을 때 root 밖에 닿는가. 심볼릭 링크는 운영체제처럼 그 자리에서 따라간 뒤 ..을 계산한다. */
export function escapes(root, base, path) {
  if (isAbsolute(String(path))) return true; // 붙여 쓰면 프로젝트 안에 같은 이름의 폴더가 생긴다.
  const top = realpathSync(root);
  let at = realpathSync(base);
  for (const part of String(path).split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') { at = dirname(at); continue; }
    const next = join(at, part);
    if (!linked(next)) { at = next; continue; }
    try { at = realpathSync(next); } catch { return true; } // 대상이 없는 링크에 쓰면 어디에 생기는지 알 수 없다.
  }
  return at !== top && !at.startsWith(`${top}${sep}`);
}

/** 여러 경로 가운데 root 밖에 닿는 것. 같은 폴더의 파일이 많으므로 폴더는 한 번만 따라간다. */
export function escaping(root, base, paths) {
  const folders = new Map();
  const outside = (folder) => folders.get(folder) ?? folders.set(folder, escapes(root, base, folder)).get(folder);
  const isLink = (path) => { try { return lstatSync(join(base, path)).isSymbolicLink(); } catch { return false; } };
  return paths.filter((path) => (path.split('/').includes('..') || isLink(path) ? escapes(root, base, path) : outside(dirname(path))));
}
