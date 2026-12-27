// AGENTS.md에 넣는 에이전트 규칙과 커밋 훅. 표시한 곳의 안쪽만 고치고, 팀이 직접 쓴 글은 고치지 않는다.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fail } from './fail.js';
import { findFiles } from './paths.js';
import { FILE, schemaLine, writeSchema } from './schema.js';
import { newer, VERSION } from './version.js';

const template = (name) => readFileSync(new URL(`../init/${name}`, import.meta.url), 'utf8');
/** 판정과 선택의 절차. AGENTS.md와 MCP prompt plan_feature가 같은 글을 쓴다. */
export const procedure = () => template('procedure.md');
/** 뜻이 바뀐 것을 판단하는 절차. ojak impact --guide와 MCP prompt review_meaning이 같은 글을 쓴다. */
export const meaningProcedure = () => template('meaning.md');
export const hook = () => template('pre-commit');

const rules = () => `${template('AGENTS.md').trimEnd()}\n\n${procedure().trimEnd()}\n`;
const END = '<!-- ojak:end -->';
/** AGENTS.md에 넣는 글. 표시에는 만든 ojak의 버전을 적는다. */
export const block = () => `<!-- ojak:start ${VERSION}. ojak init --refresh replaces everything down to ojak:end. Write your own rules outside. -->\n${rules()}${END}\n`;

/** 표시를 넣기 전의 ojak이 쓴 제목. 이 제목부터 같은 단계의 다음 제목 앞까지가 규칙이다. */
const HEADING = '## Service integration rules';
function oldSection(text) {
  let at = 0, start = -1, fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (start >= 0 && !fenced && /^#{1,2} /.test(line)) return [start, at];
    if (start < 0 && line.trimEnd() === HEADING) start = at;
    at += line.length + 1;
  }
  return start < 0 ? undefined : [start, text.length];
}

/** 규칙의 상태와 위치. none(없음), unmarked(표시가 없는 이전 규칙), old, newer(더 새로운 ojak이 만듦), current */
function find(text) {
  const start = /^<!-- ojak:start (\d[\w.-]*?)\. .*-->$/m.exec(text);
  if (!start) { const at = oldSection(text); return at ? { state: 'unmarked', at } : { state: 'none' }; }
  const end = text.indexOf(END, start.index);
  if (end < 0) fail(`AGENTS.md has ojak:start without ojak:end. Put ${END} on its own line after the ojak rules, then run again`);
  const at = [start.index, end + END.length], body = text.slice(start.index + start[0].length + 1, end);
  return { at, state: newer(start[1], VERSION) ? 'newer' : body === rules() ? 'current' : 'old' };
}
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : '');
export const rulesState = (root) => find(read(`${root}/AGENTS.md`)).state;

/** ojak이 만든 이전 커밋 훅의 SHA-256. 팀이 고친 훅은 바꾸지 않는다. */
const OLD_HOOKS = ['6521686e14e1d5acd0aab03b1e8b3f63e22418abb24baf1cd0ad2746cb9fdfc4', '58c47e6270c279bdc428b809ffd9d9b37215c90bec34c9745d1fb7ba4515b345', 'e6c36e1b4273ca24245c8130d7e0f0d9a5698371fc09b29b47874f2377d1d3e7'];
const sha = (text) => createHash('sha256').update(text).digest('hex');
/** missing, current, old(ojak이 만든 그대로인 이전 훅), edited */
export function hookState(root) {
  const text = read(`${root}/.githooks/pre-commit`);
  return !text ? 'missing' : text === hook() ? 'current' : OLD_HOOKS.includes(sha(text)) ? 'old' : 'edited';
}

export const HOOK_LINE = 'OJAK_HOOK=1 ojak check';
/** 팀이 쓴 훅이 ojak을 실행하는지. 주석은 보지 않는다. */
export const hookRunsOjak = (root) => /^[^#\n]*\bojak\b/m.test(read(`${root}/.githooks/pre-commit`));
/** Git이 기본으로 읽는 폴더에 이미 있는 훅. 예시 파일은 실행되지 않는다. */
export function localHooks(root) {
  let dir;
  try { dir = resolve(root, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).trim(), 'hooks'); } catch { return []; }
  return existsSync(dir) ? readdirSync(dir).filter((name) => !name.endsWith('.sample')).sort().map((name) => `.git/hooks/${name}`) : [];
}

/** 저장소의 규칙과 커밋 훅을 이 ojak의 내용으로 바꾼다. */
export function refresh(root) {
  const file = `${root}/AGENTS.md`, text = read(file), { state, at } = find(text), changed = [], notes = [];
  if (state === 'newer') fail(`The rules in AGENTS.md were written by a newer ojak than ${VERSION}. Update ojak instead`);
  if (state === 'unmarked') {
    // 표시가 없으면 팀이 그 안에 쓴 글을 구분할 수 없다. 되돌릴 수 있게 커밋한 뒤에만 바꾼다.
    let clean = false;
    try { clean = execFileSync('git', ['status', '--porcelain', '--', 'AGENTS.md'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) === ''; } catch { /* Git 저장소가 아니다. */ }
    if (!clean) fail(`The ojak rules in AGENTS.md have no marks yet, so the whole section "${HEADING.slice(3)}" is replaced. Commit AGENTS.md first, so that you can compare and restore what your team wrote there`);
    notes.push(`The section "${HEADING.slice(3)}" had no marks and was replaced as a whole. If your team wrote something there, see git diff AGENTS.md and move it below ${END}.`);
  }
  if (state !== 'current') {
    const next = !at ? `${text && `${text.trimEnd()}\n\n`}${block()}` : `${text.slice(0, at[0])}${state === 'unmarked' && text.slice(at[1]) ? `${block()}\n` : block().trimEnd()}${text.slice(at[1])}`;
    writeFileSync(file, next.endsWith('\n') ? next : `${next}\n`);
    changed.push('AGENTS.md');
  }
  const mine = hookState(root);
  if (mine === 'old') { writeFileSync(`${root}/.githooks/pre-commit`, hook()); chmodSync(`${root}/.githooks/pre-commit`, 0o755); changed.push('.githooks/pre-commit'); }
  if (mine === 'edited') notes.push('.githooks/pre-commit differs from the one ojak creates, so it was not changed. To let people commit without a login, run the check in it as OJAK_HOOK=1 ojak check.');
  if (writeSchema(root)) changed.push(FILE);
  // ojak.yaml은 팀이 쓰는 파일이라 고치지 않고 넣을 줄을 알린다.
  const without = findFiles(root, 'ojak.yaml').filter((path) => !path.startsWith('platform/external/') && !read(`${root}/${path}`).includes('$schema='));
  if (without.length) notes.push(`To check ojak.yaml in your editor, add this as the first line of the file:\n${without.map((path) => `  ${path}: ${schemaLine(root, dirname(`${root}/${path}`))}`).join('\n')}`);
  return { changed, notes };
}
