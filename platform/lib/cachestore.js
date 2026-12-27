// 레지스트리 본문과 풀어 둔 문서를 사용자의 캐시에 둔다. 읽지 못하거나 내용이 깨진 파일은 없는 것으로 본다.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE } from './cache.js';

const KINDS = ['docs-yaml', 'bodies', 'merged-openapi', 'generated', 'topic-plans', 'graphql-read'];
const DAY = 24 * 60 * 60 * 1000, UNUSED = 30 * DAY;
const digest = (text) => createHash('sha256').update(text).digest('hex');
const fileOf = (kind, key) => join(CACHE, kind, `${digest(key)}.json`);
let swept = false;

/** 저장한 값. 없거나 깨졌으면 undefined. */
export function load(kind, key) {
  const file = fileOf(kind, key);
  try {
    const text = readFileSync(file, 'utf8'), at = text.indexOf('\n'), json = text.slice(at + 1);
    if (digest(json) !== text.slice(0, at)) return undefined;
    // 쓰는 파일은 지우지 않도록 하루에 한 번 시각을 고친다.
    if (Date.now() - statSync(file).mtimeMs > DAY) utimesSync(file, new Date(), new Date());
    return JSON.parse(json);
  } catch { return undefined; }
}

export function save(kind, key, value) {
  const file = fileOf(kind, key);
  try {
    let lossy = false;
    const json = JSON.stringify(value, (_, v) => { if (typeof v === 'number' && (!Number.isFinite(v) || Object.is(v, -0))) lossy = true; return v; });
    // JSON으로 옮기면 값이 달라지는 문서(.nan, .inf)는 저장하지 않는다.
    if (lossy || json === undefined) return;
    mkdirSync(join(CACHE, kind), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.${process.pid}`, `${digest(json)}\n${json}`, { mode: 0o600 });
    renameSync(`${file}.${process.pid}`, file);
    sweep();
  } catch { /* 저장하지 못해도 계속한다 */ }
}

/** 30일 동안 쓰지 않은 사본을 지운다. 새 사본을 만든 실행에서 하루에 한 번만 살핀다. */
export function sweep(now = Date.now()) {
  if (swept) return;
  swept = true;
  const marker = join(CACHE, '.swept');
  try { if (now - statSync(marker).mtimeMs < DAY) return; } catch { /* 처음 */ }
  writeFileSync(marker, '', { mode: 0o600 });
  utimesSync(marker, new Date(now), new Date(now));
  for (const kind of KINDS) {
    let names = [];
    try { names = readdirSync(join(CACHE, kind)); } catch { continue; }
    for (const name of names) {
      const file = join(CACHE, kind, name);
      try { if (now - statSync(file).mtimeMs > UNUSED) unlinkSync(file); } catch { /* 다른 실행이 먼저 지움 */ }
    }
  }
}
