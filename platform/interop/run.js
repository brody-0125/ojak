// 네 언어가 서로 메시지를 읽는지 실제 Kafka로 확인한다. policy.yaml이 허용한 조합이 하나라도 실패하면 종료 코드 1이다.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { withAdmin } from '../lib/kafka.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const PROGRAMS = { Java: [here('java/build/install/interop/bin/interop')], Go: [here('go/bin/interop')], Node: ['node', here('node/main.js')], Rust: [here('rust/target/debug/interop')] };
const policy = parse(readFileSync(here('../policy.yaml'), 'utf8')).delivery;
const run = (language, ...args) => new Promise((resolve) => {
  const [command, ...rest] = PROGRAMS[language];
  execFile(command, [...rest, ...args], { timeout: 50_000 }, (error, stdout, stderr) => resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr }));
});
// 작은 메시지는 클라이언트가 압축을 건너뛰므로 각 프로그램은 항목 100개짜리 메시지를 보낸다.
const prefix = `interop-${Date.now()}`;
const cases = [];
for (const codec of ['none', 'gzip', 'snappy', 'lz4', 'zstd']) for (const language of Object.keys(PROGRAMS)) cases.push({ language, codec, label: `${language} ${codec}`, allowed: policy.compression.includes(codec) });
// 발행자가 Snappy로 보내도 토픽 설정이 풀어서 저장하는지 본다.
cases.push({ language: 'Go', codec: 'snappy', broker: 'uncompressed', label: 'Go snappy, 토픽은 uncompressed', allowed: true });
for (const [body, label, allowed] of [['serde-default', 'Apicurio 직렬화기 기본값', false], ['serde-header', '스키마 ID만 헤더로', false], ['serde-standard', '스키마 ID는 헤더, 타입 정보 제거', true]]) {
  cases.push({ language: 'Java', codec: 'none', body, label: `Java ${label}`, allowed });
}
cases.forEach((c, i) => { c.topic = `${prefix}-${i}`; });

await withAdmin(async (admin) => {
  await admin.createTopics({ waitForLeaders: true, topics: cases.map((c) => ({ topic: c.topic, numPartitions: 1, replicationFactor: 1, configEntries: [{ name: 'compression.type', value: c.broker ?? 'producer' }] })) });
  try {
    const queue = [...cases];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const r = await run(c.language, 'produce', c.topic, c.codec, c.body ?? 'plain');
        if (r.code) c.failed = r.code === 3 ? '발행 미지원' : `발행 실패: ${(r.stdout || r.stderr).trim().split('\n').pop()}`;
      }
    }));
    const sent = cases.filter((c) => !c.failed);
    const results = Object.fromEntries(await Promise.all(Object.keys(PROGRAMS).map(async (language) =>
      [language, new Map((await run(language, 'consume', ...sent.map((c) => c.topic))).stdout.trim().split('\n').map((l) => l.split('\t')))])));
    const languages = Object.keys(PROGRAMS);
    console.log(`| 발행 | ${languages.join(' | ')} | 표준 |\n| --- | ${languages.map(() => '---').join(' | ')} | --- |`);
    let bad = 0;
    for (const c of cases) {
      if (c.failed === '발행 미지원') continue;
      const cells = languages.map((l) => c.failed ?? results[l].get(c.topic) ?? '결과 없음');
      if (c.allowed && cells.some((v) => v !== 'ok')) bad++;
      console.log(`| ${c.label} | ${cells.map((v) => (v === 'ok' ? '읽음' : v.startsWith('발행') ? v : '실패')).join(' | ')} | ${c.allowed ? '허용' : '금지'} |`);
      if (process.env.VERBOSE) cells.forEach((v, i) => v !== 'ok' && console.log(`    ${languages[i]}: ${v}`));
    }
    console.log(bad ? `표준에서 허용한 조합 ${bad}개가 실패했습니다.` : '표준에서 허용한 조합은 모든 언어가 읽습니다.');
    process.exitCode = bad ? 1 : 0;
  } finally {
    await admin.deleteTopics({ topics: cases.map((c) => c.topic) });
  }
});
