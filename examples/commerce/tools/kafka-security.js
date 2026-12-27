// 조합마다 ojak으로 토픽을 적용하고, 언어마다 서비스 하나를 띄워 소비자 그룹에 들어오는지 본다. tools/kafka-security.sh가 실행한다.
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { Kafka, logLevel } = createRequire(`${ROOT}platform/package.json`)('kafkajs');
const [ca] = process.argv.slice(2);
const SERVICES = {
  payment: ['Java', 'services/spring', ['java', '-Xmx256m', '-jar', 'payment/api/build/libs/payment.jar']],
  shipping: ['Go', 'services/shipping', ['bin/shipping']],
  display: ['Node', 'services/display', ['node', '--import', 'tsx', 'src/api/main.ts']],
  inventory: ['Rust', 'services/inventory', ['target/debug/inventory-api']],
};
const PORT = { tls: { sasl: 9192, none: 9194 }, clear: { sasl: 9193, none: 9195 } };
// 소비자 그룹은 인증이 없는 주소로 확인한다.
const admin = new Kafka({ brokers: [`localhost:${PORT.clear.none}`], logLevel: logLevel.NOTHING }).admin();
const members = async () => Object.fromEntries((await admin.describeGroups(Object.keys(SERVICES))).groups.map((g) => [g.groupId, g.state === 'Stable' ? g.members.length : 0]));
const until = async (done, seconds) => { for (let i = 0; i < seconds * 2; i++) { if (done(await members())) return true; await new Promise((r) => setTimeout(r, 500)); } return false; };

await admin.connect();
let failed = 0;
for (const tls of [false, true]) for (const mechanism of ['plain', 'scram-sha-256', 'scram-sha-512', 'none']) {
  const env = { ...process.env, KAFKA_BROKERS: `localhost:${PORT[tls ? 'tls' : 'clear'][mechanism === 'none' ? 'none' : 'sasl']}`, KAFKA_SASL_MECHANISM: mechanism, KAFKA_CA_FILE: tls ? ca : '' };
  const secret = (user) => (mechanism === 'none' ? { KAFKA_PASSWORD: '' } : { KAFKA_PASSWORD: `temp-${user}-kafka` });
  const applied = execFileSync('node', ['platform/ojak.js', 'topics', 'apply'], { cwd: ROOT, env: { ...env, ...secret('admin') }, encoding: 'utf8' }).trim().split('\n').at(-1);
  const running = Object.entries(SERVICES).map(([name, [, cwd, [command, ...args]]]) => spawn(command, args, { cwd: `${ROOT}${cwd}`, env: { ...env, ...secret(name), SERVICE_KEY: `temp-${name}-key` }, stdio: 'ignore' }));
  await until((m) => Object.keys(SERVICES).every((s) => m[s] > 0), 60);
  const joined = await members(), missing = Object.keys(SERVICES).filter((s) => !joined[s]);
  await Promise.all(running.map((p) => new Promise((r) => { if (p.exitCode !== null) return r(); p.on('exit', r); p.kill(); })));
  // 다음 조합이 이전 조합의 연결을 세지 않도록 그룹이 비기를 기다린다.
  if (!await until((m) => Object.values(m).every((n) => n === 0), 60)) throw new Error('이전 조합의 소비자가 남아 있습니다');
  if (missing.length) failed++;
  console.log(`${missing.length ? '실패' : '통과'} ${tls ? 'TLS' : 'TLS 없음'}, ${mechanism}: ${Object.entries(SERVICES).map(([s, [language]]) => `${language} ${joined[s] ? '연결' : '실패'}`).join(', ')}. ojak ${applied}`);
}
await admin.disconnect();
process.exitCode = failed ? 1 : 0;
