// 여러 ojak이 같은 파일을 함께 바꾸지 않게 하는 잠금. 명령과 MCP 서버, 여러 에이전트가 한 컴퓨터에서 동시에 실행된다.
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const ownerOf = (path) => { try { return Number(readFileSync(path, 'utf8')); } catch { return 0; } };
/** 잠금을 만든 ojak이 끝났거나 너무 오래됐으면 남은 잠금으로 본다. */
function abandoned(path, staleMs) {
  try {
    if (Date.now() - statSync(path).mtimeMs > staleMs) return true;
    const owner = ownerOf(path);
    if (owner) process.kill(owner, 0);
    return false;
  } catch (e) { return e.code === 'ESRCH'; }
}

/**
 * 남은 잠금을 지운다. 여럿이 함께 지우면 늦은 쪽이 먼저 잠근 프로세스의 새 파일을 지우므로, 한 번에 하나만 다시 확인하고 지운다.
 * 지우다가 끝난 프로세스의 표시는 BREAK_MS가 지나면 치운다.
 */
const BREAK_MS = 10_000;
function takeOver(path, staleMs) {
  const breaking = `${path}.break`;
  try { closeSync(openSync(breaking, 'wx', 0o600)); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    try { if (Date.now() - statSync(breaking).mtimeMs > BREAK_MS) rmSync(breaking, { force: true }); } catch { /* 그 사이에 지워졌다. */ }
    return false;
  }
  try {
    if (abandoned(path, staleMs)) rmSync(path, { force: true });
    return true;
  } finally { rmSync(breaking, { force: true }); }
}

/** 이 프로세스 안에서 같은 잠금을 기다리는 일. 파일만 보면 순서가 바뀐다. */
const queues = new Map();
/** path를 잠그고 work를 실행한다. 다른 프로세스를 1초 넘게 기다리면 waiting에 그 프로세스의 번호를 준다. */
export function withLock(path, work, { staleMs = 90_000, waiting = () => {} } = {}) {
  const turn = (queues.get(path) ?? Promise.resolve()).then(async () => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    for (let tries = 0; ; tries += 1) {
      try {
        const handle = openSync(path, 'wx', 0o600);
        writeFileSync(handle, String(process.pid));
        closeSync(handle);
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        if (!abandoned(path, staleMs) || !takeOver(path, staleMs)) await new Promise((done) => { setTimeout(done, 50); });
        if (tries === 20) waiting(ownerOf(path));
      }
    }
    // 너무 오래 걸려 다른 ojak이 넘겨받았으면 그 잠금은 지우지 않는다.
    try { return await work(); } finally { if (ownerOf(path) === process.pid) rmSync(path, { force: true }); }
  });
  queues.set(path, turn.catch(() => {}));
  return turn;
}

const undo = new Set();
const SIGNALS = { SIGINT: 130, SIGTERM: 143 };
function stop(signal) {
  for (const restore of [...undo].reverse()) { try { restore(); } catch { /* 나머지도 되돌린다. */ } }
  process.exit(SIGNALS[signal]);
}
/** 실행하는 동안 Ctrl+C나 종료 신호를 받으면 restore를 부르고 끝낸다. 기다리지 않으므로 restore는 동기 함수여야 한다. */
export async function restoring(restore, work) {
  if (!undo.size) for (const signal of Object.keys(SIGNALS)) process.on(signal, stop);
  undo.add(restore);
  try { return await work(); } finally {
    undo.delete(restore);
    if (!undo.size) for (const signal of Object.keys(SIGNALS)) process.off(signal, stop);
  }
}
