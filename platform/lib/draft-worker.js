// 공용 MCP 서버의 초안 검사. 큰 초안을 읽는 동안 다른 요청이 멈추지 않도록 별도 스레드에서 실행한다.
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { fail } from './fail.js';

/** 검사 하나의 제한 시간과 메모리, 동시에 실행할 검사 수. 컨테이너의 메모리 상한은 이 값에 맞춘다. */
const LIMITS = { ms: 20_000, heapMb: 256, all: 2, each: 1 };
const running = new Map();
const count = (who) => running.get(who) ?? 0;
/** 방금 끝난 검사에 걸린 시간. 다음 검사를 언제 다시 보낼지 알릴 때 쓴다. */
let lastMs = 1000;
const total = () => [...running.values()].reduce((a, b) => a + b, 0);

/** 검사 모듈을 미리 불러 둔 스레드 하나. 스레드마다 새로 불러오면 검사 하나에 0.3초가 더 걸린다. */
let spare;
function start(heapMb) {
  const worker = new Worker(new URL(import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: heapMb } });
  worker.heapMb = heapMb;
  worker.on('error', () => {});
  worker.once('exit', () => { if (spare === worker) spare = undefined; });
  worker.unref();
  return worker;
}

export async function checkInWorker(catalog, args, who = '', limits = LIMITS) {
  if (count(who) >= limits.each || total() >= limits.all) {
    const retryAfter = Math.ceil(Math.min(lastMs, limits.ms ?? LIMITS.ms) / 1000);
    throw Object.assign(new Error(`Another draft is being checked. Send it again in ${retryAfter} second${retryAfter > 1 ? 's' : ''}`), { expected: true, kind: 'BUSY', retryAfter });
  }
  running.set(who, count(who) + 1);
  const worker = spare?.heapMb === limits.heapMb ? spare : start(limits.heapMb);
  if (spare === worker) spare = undefined;
  worker.ref();
  const started = Date.now();
  let timer;
  try {
    const answer = await new Promise((done, stop) => {
      timer = setTimeout(() => stop(Object.assign(new Error(`The draft could not be checked within ${limits.ms / 1000} seconds. Split the contract or run ojak impact in the repository`), { expected: true })), limits.ms);
      worker.once('message', done);
      worker.once('error', (e) => stop(e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? Object.assign(new Error('The draft is too large to check. Split the contract or run ojak impact in the repository'), { expected: true }) : e));
      worker.once('exit', (code) => stop(new Error(`The thread checking the draft exited (${code})`)));
      worker.postMessage({ root: catalog.root, contracts: catalog.contracts, args });
    });
    if (answer.error) throw Object.assign(new Error(answer.error.message), answer.error);
    return answer.report;
  } finally {
    clearTimeout(timer);
    lastMs = Math.max(1, Date.now() - started);
    await worker.terminate();
    spare ??= start(limits.heapMb);
    if (count(who) > 1) running.set(who, count(who) - 1); else running.delete(who);
  }
}

if (!isMainThread) {
  const modules = Promise.all([import('./catalog.js'), import('./explore.js'), import('./lint.js')]);
  modules.catch(() => {});
  parentPort.once('message', async ({ root, contracts, args }) => {
    try {
      const [{ loadCatalog }, { checkDraft }] = await modules;
      parentPort.postMessage({ report: await checkDraft(loadCatalog(root, contracts), args) });
    } catch (e) {
      parentPort.postMessage({ error: { message: e.message, expected: e.expected, hint: e.hint, status: e.status, kind: e.kind, detail: e.detail } });
    }
  });
}
