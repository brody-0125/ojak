// 포털의 사본을 만드는 스레드. 레지스트리가 바뀌었는지 주기적으로 보고, 바뀌었으면 데이터와 맵의 배치를 모두 새로 만들어 넘긴다.
// 배치 계산은 몇 초가 걸리므로, 그동안 화면 요청이 멈추지 않게 따로 실행한다.
import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { readAbout } from './about.js';
import { openEverything } from './catalog.js';
import { histories } from './history.js';
import { policy } from './policy.js';
import { portalData } from './portal.js';
import { openProposals } from './proposals.js';
import { oneCommand, registryState, versionLists } from './registry.js';

const { entry, about, every } = workerData, { render } = await import(entry);
/** 요청마다 만들지 않고 미리 만들어 두는 답 */
const PREPARED = ['/map.json', '/search.json', '/llms.txt'];
const aboutText = () => { try { return readFileSync(about, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };

async function make(text) {
  oneCommand(); // 이번에 읽는 동안에만 목록을 다시 쓴다.
  const extra = readAbout(text), [catalog, versions] = await Promise.all([openEverything(undefined, { published: true }), versionLists()]);
  // 읽는 도중에 연결이 끊기면 디스크에 둔 옛 계약을 돌려준다. 새로 만든 것으로 보이지 않게 한다.
  if (catalog.stale) throw new Error('The registry cannot be reached');
  const data = portalData(catalog, { versions, histories: await histories(versions), values: policy.contractTest.values, approval: policy.approval, about: extra, proposals: await openProposals(catalog.byId) });
  const prepared = await Promise.all(PREPARED.map(async (path) => [path, await render(new Request(`http://localhost${path}`), data)]));
  for (const [path, { status }] of prepared) if (status !== 200) throw new Error(`Could not prepare ${path}`);
  return { data, prepared };
}

let last;
for (;;) {
  const checkedAt = new Date().toISOString();
  try {
    // 읽기 전의 상태를 기억해, 읽는 동안 바뀐 것은 다음에 다시 읽는다.
    const text = aboutText(), state = `${await registryState()} ${text}`, copy = state === last ? undefined : await make(text);
    last = state;
    parentPort.postMessage({ checkedAt, copy });
  } catch (e) { parentPort.postMessage({ failed: e.message }); }
  // 처음 읽지 못했으면 화면을 아직 열 수 없으므로 더 자주 다시 읽는다.
  await new Promise((done) => setTimeout(done, last === undefined ? Math.min(every, 3000) : every));
}
