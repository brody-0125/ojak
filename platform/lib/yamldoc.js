// 같은 글은 한 번만 풀고, 푼 결과를 내용의 해시로 저장한다. 내용이 같으면 결과도 같으므로 오래된 값이 될 수 없다.
// 돌려주는 문서는 호출한 곳끼리 함께 쓴다. 고치지 않는다.
import { createRequire } from 'node:module';
import { parse } from 'yaml';
import { load, save } from './cachestore.js';
import { fail } from './fail.js';
import { unreadable } from './text.js';

const memo = new Map();
// 파서를 올리면 같은 글도 다르게 풀 수 있어 사본의 key에 버전을 넣는다.
const VERSION = createRequire(import.meta.url)('yaml/package.json').version;
export function parsed(text) {
  if (memo.has(text)) return memo.get(text);
  const small = text.length < 2000;
  let doc = small ? undefined : load('docs-yaml', `${VERSION}\n${text}`);
  if (doc === undefined) {
    doc = parse(text);
    if (!small) save('docs-yaml', `${VERSION}\n${text}`, doc);
  }
  if (memo.size > 5000) memo.clear();
  memo.set(text, doc);
  return doc;
}

/** YAML 파서가 알린 오류의 첫 줄. 위치는 파일 이름 옆에 적으므로 뺀다. */
export const yamlError = (e) => `Cannot read the YAML: ${e.message.split('\n')[0].replace(/ at line \d+, column \d+:$/, '')}`;

/** 사람이 고치는 YAML 파일을 읽는다. 읽지 못하면 고칠 파일과 줄을 알리고 멈춘다. hint는 틀린 줄을 받아 덧붙일 안내를 돌려준다. */
export function readYaml(text, file, hint = () => '') {
  try { return parsed(text); } catch (e) {
    const line = e.linePos?.[0].line;
    return fail(unreadable(file, text, line, `${yamlError(e)}${hint(text.split('\n')[line - 1] ?? '')}`));
  }
}
