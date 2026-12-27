// 저장소를 바꾸는 명령과 MCP 도구가 함께 쓰는 잠금
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './catalog.js';
import { withLock } from './lock.js';

/**
 * 한 저장소의 ojak.yaml과 생성 코드는 한 번에 하나의 ojak만 바꾼다. 에이전트는 add_api를 동시에 여러 번 부른다.
 * 먼저 끝난 변경을 지우지 않도록, 계약과 ojak.yaml은 work 안에서 읽어야 한다.
 */
export const exclusive = (work) => withLock(join(tmpdir(), `ojak-${process.getuid?.() ?? ''}-${createHash('sha256').update(realpathSync(ROOT)).digest('hex').slice(0, 16)}.lock`), work, {
  staleMs: 15 * 60_000, waiting: (pid) => console.error(`Waiting for another ojak that is changing this repository${pid ? ` (process ${pid})` : ''}.`),
});
