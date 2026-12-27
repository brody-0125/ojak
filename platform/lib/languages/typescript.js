// TypeScript의 생성 규칙. ojak.yaml에 client를 적은 브라우저 앱의 API 코드는 orval.js가 만든다.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { outFolder } from '../modules.js';
import { variableOf } from '../names.js';
import { nearest } from '../paths.js';
import { outputOf, ownedOf } from '../places.js';
import { protocTs } from '../protoc.js';
import { camel, HEAD, keyOf, localRuntime, NOT_PUBLIC, once, OUTBOX, Pascal, POLICY, receiveTitle, runtime, sendTitle, single } from './common.js';

const { package: GATEWAY, version } = runtime.typescript;
const LOCKS = { 'pnpm-lock.yaml': 'pnpm add', 'yarn.lock': 'yarn add', 'bun.lock': 'bun add', 'bun.lockb': 'bun add', 'package-lock.json': 'npm install' };
/** 프로젝트가 쓰는 패키지 관리자의 설치 명령. 다른 관리자로 설치하면 lock 파일이 하나 더 생긴다. 가까운 폴더부터 저장소의 맨 위까지 찾는다. */
export function installCommand(root, from) {
  for (let dir = posix.normalize(from || '.'); ; dir = posix.dirname(dir)) {
    const at = `${root}/${dir}`, name = existsSync(`${at}/package.json`) && /^(pnpm|yarn|bun|npm)@/.exec(JSON.parse(readFileSync(`${at}/package.json`, 'utf8')).packageManager ?? '')?.[1];
    if (name) return name === 'npm' ? 'npm install' : `${name} add`;
    const lock = Object.keys(LOCKS).find((file) => existsSync(`${at}/${file}`));
    if (lock) return LOCKS[lock];
    if (dir === '.' || dir === '/' || dir.startsWith('..')) return 'npm install';
  }
}
/** runtime/node/package.json의 버전과 같게 둔다. */
export const PROTOBUF = '@bufbuild/protobuf@^2.13.0';
/** pnpm과 Yarn은 공통 패키지가 쓰는 패키지를 프로젝트에서 가져오지 못하게 한다. 생성한 Protobuf 코드는 이 패키지를 직접 가져온다. */
function protobufRequires(root, base, events) {
  const command = installCommand(root, posix.relative(root, base)), name = PROTOBUF.slice(0, PROTOBUF.lastIndexOf('@'));
  if (!/^(pnpm|yarn)/.test(command) || !events?.topics.some((t) => t.type === 'PROTOBUF')) return [];
  const file = nearest(root, base, 'package.json');
  return file && readFileSync(`${file}/package.json`, 'utf8').includes(`"${name}"`) ? [] : [`Generated Protobuf code imports ${name}. Install it in this project too: ${command} '${PROTOBUF}'`];
}
const install = (root, from) => {
  const path = localRuntime(root, from, 'node');
  if (runtime.distribution === 'public') return `Install the common package: ${installCommand(root, from)} ${GATEWAY}@${version}`;
  return `Install the common package: ${installCommand(root, from)} ${path ?? `${GATEWAY}@${version}\n${NOT_PUBLIC}`}`;
};
/** package.json이 ES 모듈이 아니면 예시의 await를 컴파일할 수 없다. */
const needsModule = (root, base) => { const dir = nearest(root, base, 'package.json'); return dir && JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')).type !== 'module' ? '// await at the top level needs "type": "module" in package.json.\n' : ''; };
const property = (t) => `${t.name[0].toLowerCase()}${t.name.slice(1)}`;
const tsTopics = (e, protos) => {
  const of = (ids, type) => e.topics.filter((t) => ids.includes(t.id) && t.type === type), reads = of(e.consumes, 'JSON'), writes = of(e.produces, 'JSON');
  const messages = new Map(protos.map((t) => [t.id, { file: `./${t.file.replace('.proto', '_pb.ts')}`, schema: `${/^message (\w+)/m.exec(t.content)[1]}Schema` }]));
  const line = (t, json, proto) => `  [topics.${property(t)}]: ${t.type === 'JSON' ? json : proto},`;
  const helpers = [reads.length && 'jsonReader', writes.length && 'jsonWriter'].filter(Boolean), models = [...reads.map((t) => `${t.name}FromJSON`), ...writes.flatMap((t) => [`type ${t.name}`, `${t.name}ToJSON`])];
  const binary = [of(e.consumes, 'PROTOBUF').length && 'fromBinary', of(e.produces, 'PROTOBUF').length && 'toBinary', of(e.produces, 'PROTOBUF').length && 'type MessageShape'].filter(Boolean);
  return `// ${HEAD}
${[binary.length && `import { ${binary.join(', ')} } from '@bufbuild/protobuf';`, helpers.length && `import { ${helpers.join(', ')} } from '${GATEWAY}/kafka';`,
    ...[...messages.values()].map((m) => `import { ${m.schema} } from '${m.file}';`), models.length && `import { ${models.join(', ')} } from './models/index.ts';`].filter(Boolean).join('\n')}

export const topics = {
${e.topics.map((t) => `  ${property(t)}: '${t.id}',`).join('\n')}
} as const;
export const delivery = { group: '${e.group}', consumes: ${JSON.stringify(e.consumes)}, attempts: ${e.attempts}, deadLetter: '${e.deadLetter}', compression: '${e.compression}' } as const;

/** Reads a received body as the generated type. Fails if a required field is missing. */
export const readers = {
${e.topics.filter((t) => e.consumes.includes(t.id)).map((t) => line(t, `jsonReader('${t.name}', ${t.name}FromJSON)`, `(body: Uint8Array) => fromBinary(${messages.get(t.id)?.schema}, body)`)).join('\n')}
};
/** Turns an event to send into a body that matches the contract. */
export const writers = {
${e.topics.filter((t) => e.produces.includes(t.id)).map((t) => line(t, `jsonWriter<${t.name}>(${t.name}ToJSON)`, `(event: MessageShape<typeof ${messages.get(t.id)?.schema}>) => toBinary(${messages.get(t.id)?.schema}, event)`)).join('\n')}
};
`.replaceAll('{\n\n}', '{}');
};

const tsUrl = (s, url) => `  ${/-/.test(s) ? `'${s}'` : s}: ${single(url ?? '')},`;
const tsClient = (s) => `    ${/-/.test(s) ? `'${s}'` : s}: new ${Pascal(s)}Api(new ${Pascal(s)}Config(connection('${s}', ${camel(s)}Policies))),`;
const apiFolder = (p, s) => `${outputOf(p, s)}/${s}/generated`;
const ownedPath = (p, s) => ownedOf(p, s) ?? `${outputOf(p, s)}/clients.ts`;
const tsImport = (p, s, path) => {
  const to = posix.relative(posix.dirname(path), apiFolder(p, s)), from = to.startsWith('.') ? to : `./${to}`;
  return `import { callPolicies as ${camel(s)}Policies } from '${from}/policy.ts';\nimport { ${Pascal(s)}Api, Configuration as ${Pascal(s)}Config } from '${from}/index.ts';`;
};
const ownedText = (p, path, services, urls) => `// This file is owned by this project. Regeneration does not change it.
// Call the APIs through remote('${services[0]}', ...) of ${GATEWAY}. The kind of its RemoteError tells whether the service rejected the request, did not respond, or sent a response that differs from the contract.
import { serviceConnection } from '${GATEWAY}';
${services.map((s) => tsImport(p, s, path)).join('\n')}

const urls = {
${services.map((s) => tsUrl(s, urls[s])).join('\n')}
};
// The <SERVICE>_URL environment variable, such as ${variableOf(services[0])}, overrides an address. The service key is read from SERVICE_KEY, and the service does not start without it.
const connection = serviceConnection({ urls });
export const clients = {
${services.map(tsClient).join('\n')}
};
`;

const signed = (s) => `{ ${Object.entries(s).map(([k, v]) => `${k}: ${typeof v === 'string' ? single(v) : v}`).join(', ')} }`;

/** 폼의 배열은 값마다 같은 이름으로 보낸다. 생성기는 쉼표로 이어 하나로 보낸다. */
export const eachInForm = (text) => text.replace(/formParams\.append\(('.*?'), (requestParameters\['.*?'\])!\.join\(runtime\.COLLECTION_FORMATS\["csv"\]\)\);/g, '$2!.forEach((element) => formParams.append($1, element as any));');

/**
 * 필수 필드가 없거나, null을 허용하지 않는 필수 필드가 null인 응답과 이벤트는 읽지 않는다. 생성기는 검사하지 않아 스펙의 타입과 다른 값을 돌려준다.
 * 하나로 정한 enum을 검사하는 줄은 JSON의 이름과 null을 몰라, oneOf에서 맞는 스키마를 고르지 못한다.
 */
export const complete = (text) => {
  const names = Object.fromEntries([...text.matchAll(/^ {8}'(\w+)': .*?json\['((?:[^'\\]|\\.)*)'\]/gm)].map(([, name, json]) => [name, json]));
  const fields = [...text.matchAll(/^ {4}(?:readonly )?(\w+): (.*);$/gm)].filter(([, name]) => name in names).map(([, name, type]) => ({ json: names[name], nullable: /\bnull$|^any$/.test(type) }));
  const check = (name, some, missing) => (some.length ? `    for (const name of [${some.map((f) => `'${f.json}'`).join(', ')}]) if (json[name] ${missing}) throw new Error(\`${name} is missing a required field: \${name}\`);\n` : '');
  // 정하지 않은 필드도 받는 객체는 값을 통째로 옮긴다. 이름이 바뀐 필드가 두 이름으로 함께 가지 않게 뺀다.
  const renamed = Object.entries(names).filter(([name, json]) => name !== json), rest = (from, list) => `...Object.fromEntries(Object.entries(${from}).filter(([name]) => ![${list.map((n) => `'${n}'`).join(', ')}].includes(name))),`;
  return text
    .replace(/^( +)\.\.\.(json|value),$/gm, (line, indent, from) => (renamed.length ? `${indent}${rest(from, renamed.map(([name, json]) => (from === 'json' ? json : name)))}` : line))
    .replace(/^(export function (\w+)FromJSONTyped\(json: any, .*\{\n    if \(json == null\) \{\n        return json;\n    \}\n)/gm, (_, head, name) => head + check(name, fields.filter((f) => !f.nullable), '== null') + check(name, fields.filter((f) => f.nullable), '=== undefined'))
    .replace(/^    if \(value\['(\w+)'\] !== (.+)\) return false;$/gm, (line, name, only) => {
      const nullable = fields.some((f) => f.json === names[name] && f.nullable), value = names[name] && names[name] !== name ? `((value as Record<string, any>)['${name}'] ?? (value as Record<string, any>)['${names[name]}'])` : `value['${name}']`;
      return nullable || !value.startsWith('value[') ? `    if (${nullable ? `${value} != null && ` : ''}${value} !== ${only}) return false;` : line;
    });
};

const PROPERTY = /^\s*((?:public|private|protected|readonly)(?:\s+readonly)?)\s+(\w+)(\??:(?:[^=]|=>)*?)(\s*=(?!>)[^]*)?$/;
/** 괄호 안의 쉼표는 두고 인자를 나눈다. */
function splitArguments(text) {
  const found = ['']; let depth = 0;
  for (const c of text.replaceAll('=>', '\u0000')) {
    if ('(<{['.includes(c)) depth++;
    if (')>}]'.includes(c)) depth--;
    if (c === ',' && !depth) found.push(''); else found[found.length - 1] += c;
  }
  return found.map((x) => x.replaceAll('\u0000', '=>'));
}
/**
 * 생성자의 인자에 적은 필드(constructor(private x: X))를 따로 적는다.
 * Node.js가 타입만 지우고 실행하는 방식과 tsconfig의 erasableSyntaxOnly는 그 문법을 받지 않는다.
 */
export const erasable = (text) => text.replace(/^( *)constructor\((.*)\) \{(\}|\n(?: *super\(.*\);\n)?)/gm, (whole, indent, list, body) => {
  const all = splitArguments(list).map((one) => ({ one, found: one.match(PROPERTY) })), fields = all.filter((x) => x.found).map((x) => x.found);
  if (!fields.length) return whole;
  const args = all.map(({ one, found }) => (found ? `${found[2]}${found[3]}${found[4] ?? ''}` : one.trim())).join(', ');
  const set = fields.map(([, , name]) => `${indent}    this.${name} = ${name};\n`).join('');
  return `${fields.map(([, modifier, name, type]) => `${indent}${modifier} ${name}${type};\n`).join('')}${indent}constructor(${args}) {${body === '}' ? `\n${set}${indent}}` : `${body}${set}`}`;
});

/**
 * 생성기의 코드에는 쓰지 않는 import가 있어 tsconfig의 noUnusedLocals 같은 엄격한 옵션을 켠 프로젝트가 컴파일되지 않는다.
 * 타입은 그대로 쓸 수 있고 이 파일 안의 오류만 알리지 않는다. 생성 코드 자체는 이 표시를 뺀 채 시험한다.
 */
export const UNCHECKED = '// @ts-nocheck: strict options of the project do not apply to generated code\n';
const settle = (edit, files) => files.forEach((file) => edit(file, (text) => UNCHECKED + (file.endsWith('/runtime.ts') ? erasable(text) : text)));

export default {
  files: ['package.json'],
  init(dir) {
    const { dependencies = {} } = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
    if (!dependencies.react) { const out = outFolder(dir, 'src'); return { output: out ? `${out}/client` : 'src/clients' }; }
    return { client: dependencies['@tanstack/react-query'] ? 'react-query' : 'fetch', output: 'src/api' };
  },
  layout: (p) => ({ api: (s) => apiFolder(p, s), events: p.config.eventsOutput ?? `${p.output}/events/generated` }),
  api: () => ({ generatorName: 'typescript-fetch', additionalProperties: { importFileExtension: '.ts', useSingleRequestParameter: true } }),
  taken: (name) => ['Array', 'Set', 'Map', 'Date', 'Blob', 'Promise', 'Record', 'Object'].includes(name),
  models: () => ({ generatorName: 'typescript-fetch', globalProperty: { models: '', supportingFiles: 'index.ts:runtime.ts' }, additionalProperties: { importFileExtension: '.ts' } }),
  installApi({ copy, edit }, a, to) {
    copy(a.out, to, '{*.ts,apis/**,models/**}');
    settle(edit, globSync('{*.ts,apis/**/*.ts,models/**/*.ts}', { cwd: a.out }).map((file) => `${to}/${file}`));
    for (const file of globSync('apis/*Api.ts', { cwd: a.out })) edit(`${to}/${file}`, eachInForm);
    for (const file of globSync('models/*.ts', { cwd: a.out })) edit(`${to}/${file}`, complete);
  },
  async installEvents({ copy, put, edit, compile }, to, { events, models, protos }) {
    if (models) { copy(models, to, '{*.ts,models/**}'); for (const file of globSync('models/*.ts', { cwd: models })) edit(`${to}/${file}`, complete); settle(edit, globSync('{*.ts,models/**/*.ts}', { cwd: models }).map((file) => `${to}/${file}`)); }
    if (protos.length) copy(await compile(protocTs, 'ts'), to);
    put(`${to}/topics.ts`, tsTopics(events, protos));
  },
  policyFile: (p, dir, s, rows, headers = []) => ({ path: `${dir}/policy.ts`, text: `// ${HEAD}
import type { CallPolicy${headers.length ? ', HeaderRule' : ''} } from '${GATEWAY}';
${headers.length ? `
const headers: readonly HeaderRule[] = [
${headers.map((h) => `  { name: ${single(h.name)}, kind: ${single(h.kind)}, source: ${single(h.source)}${h.sign ? `, sign: ${signed(h.sign)}` : ''} },`).join('\n')}
];
` : ''}
/** ${POLICY} */
export const callPolicies: readonly CallPolicy[] = [
${rows.map((r) => `  { method: ${single(r.method)}, path: ${single(r.path)}, timeoutMs: ${r.timeoutMs}, attemptMs: ${r.attemptMs}, attempts: ${r.attempts}${r.headers ? ', headers' : ''} },`).join('\n')}
];
` }),
  ownedPath,
  ownedText,
  ownedMark: (s) => `${Pascal(s)}Api`,
  addSnippet: (p, s, url) => `Code to add to ${ownedPath(p, s)}:\n${tsImport(p, s, ownedPath(p, s))}\nIn urls:\n${tsUrl(s, url)}\nIn clients:\n${tsClient(s)}`,
  receive(p, { topics, first, events, root, base }) {
    const handlers = topics.map((t) => `  [topics.${property(t)}]: async (event, { id }) => {\n    // ${once('id')}\n  },`).join('\n');
    return `${receiveTitle(first, topics)}\n${first ? `import { connect } from '${GATEWAY}/kafka';\nimport { delivery, readers, topics } from './${events}/topics.ts';\n\n${needsModule(root, base)}const kafka = await connect('${p.name}', delivery);\nawait kafka.consume(readers, {\n${handlers}\n});\n// Leave the consumer group on exit. Otherwise a restarted service receives nothing until Kafka drops the old member, about 30 seconds.\nfor (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void kafka.close().finally(() => process.exit(0)));` : handlers}`;
  },
  send(p, { topics, events, connected, root, base }) {
    const calls = topics.map((t) => `await kafka.publish({ id: randomUUID(), topic: topics.${property(t)}, key: ${keyOf(t, (k) => `event.${k}`, (value) => `String(${value})`) ?? "'<key>'"}, body: writers[topics.${property(t)}](event), at: new Date() });`).join('\n');
    return `${sendTitle(topics)}\nimport { randomUUID } from 'node:crypto';\n${connected ? '' : `import { connect } from '${GATEWAY}/kafka';\n`}import { ${connected ? '' : 'delivery, '}topics, writers } from './${events}/topics.ts';\n\n${connected ? '// kafka is the connection you receive events with.' : `${needsModule(root, base)}const kafka = await connect('${p.name}', delivery);`}\n${OUTBOX.map((l) => `// ${l}`).join('\n')}\n${calls}`;
  },
  requires: (p, root, base, events) => protobufRequires(root, base, events),
  /** 모노레포는 상위 폴더의 package.json에 적기도 한다. */
  missing: ({ p, root, folders }) => (folders.some((dir) => existsSync(`${dir}/package.json`) && readFileSync(`${dir}/package.json`, 'utf8').includes(`"${GATEWAY}"`)) ? undefined
    : install(root, posix.relative(root, folders.find((dir) => existsSync(`${dir}/package.json`)) ?? posix.join(root, p.dir)))),
};
