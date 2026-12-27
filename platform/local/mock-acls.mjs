// 모의 서버의 Kafka 계정과, 모의 이벤트를 받는 서비스 계정에 권한을 준다. mock.sh가 쓴다. 이미 있는 권한을 다시 주어도 그대로다.
// 사용법: node mock-acls.mjs <specs가 있는 폴더>. Kafka 관리자의 계정은 KAFKA_USERNAME과 KAFKA_PASSWORD로 받는다.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withAdmin } from '../lib/kafka.js';
import { mockAcls } from '../lib/mockacls.js';

const specs = resolve(process.argv[2] ?? '.', 'specs');
const contracts = readdirSync(specs, { recursive: true }).filter((file) => file.endsWith('.json') || /^asyncapi\/.+\.yaml$/.test(file))
  .map((file) => ({ type: file.endsWith('.json') ? 'JSON' : 'ASYNCAPI', owner: file.slice('asyncapi/'.length, -'.yaml'.length), file, content: readFileSync(join(specs, file), 'utf8') }));
await withAdmin((admin) => admin.createAcls({ acl: mockAcls(contracts) })).catch((e) => { console.error(e.message); process.exitCode = 1; });
