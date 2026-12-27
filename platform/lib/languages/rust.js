// Rust의 생성 규칙
import { existsSync, globSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { bodyFinder, mayBeEmpty } from '../bodies.js';
import { credentialsOf } from '../credentials.js';
import { ownerOf, protoPackage, variableOf } from '../names.js';
import { nearest } from '../paths.js';
import { outputOf } from '../places.js';
import { constant, HEAD, keyOf, localRuntime, messageOf, once, OUTBOX, POLICY, quote, receiveTitle, releaseTag, runtime, sendTitle } from './common.js';

const { kafka: KAFKA, http: HTTP, version, git, registry } = runtime.rust;
/** 플랫폼 코드가 같은 저장소에 있으면 경로로, 없으면 git 태그나 크레이트 저장소에서 받는다. */
const dependency = (root, from, name, folder) => {
  if (registry === 'crates-io') return `${name} = "${version}"`;
  const path = localRuntime(root, from, folder);
  return `${name} = { ${path ? `path = "${path}"` : git ? `git = "${git}", tag = "${releaseTag(version)}"` : `version = "${version}", registry = "${registry}"`} }`;
};
/** 한 Cargo workspace에서는 crate 이름이 겹칠 수 없어 바꿀 수 있게 한다. */
const crateOf = (p, s) => p.places[s]?.package ?? `${s}_client`;
const eventCrate = (p) => p.config.eventsPackage ?? 'events';
const apiFolder = (p, s) => `${outputOf(p, s)}/${s}-client`;
const eventsFolder = (p) => p.config.eventsOutput ?? `${p.output}/events`;
/** 스키마에 따라 생성 코드가 더 쓰는 crate */
const EXTRA = {
  serde_with: '{ version = "3", default-features = false, features = ["base64", "std", "macros"] }',
  serde_repr: '"0.1"', url: '{ version = "2", features = ["serde"] }', uuid: '{ version = "1", features = ["serde"] }',
};
/** 모델 밖에서만 쓰는 crate. 생성기는 모델에 있을 때만 Cargo.toml에 적는다. */
const API_EXTRA = { chrono: '{ version = "0.4", features = ["serde"] }', uuid: EXTRA.uuid };
const extraCrates = (folder, extra = EXTRA, files = '*.rs') => {
  const code = globSync(files, { cwd: folder }).map((file) => readFileSync(`${folder}/${file}`, 'utf8')).join('\n');
  return Object.entries(extra).filter(([crate]) => new RegExp(`\\b${crate}::`).test(code)).map(([crate, version]) => `${crate} = ${version}\n`).join('');
};
const rustCargo = (name, gateway, proto, extra) => `# ${HEAD}
[package]
name = "${name}"
version = "1.0.0"
edition = "2021"

[lib]
doctest = false

[dependencies]
${gateway}
chrono = { version = "0.4", features = ["serde"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
${extra}${proto ? `prost = "0.14"
prost-types = "0.14"

[build-dependencies]
prost-build = "0.14"
protox = "0.9"
` : ''}`;
const rustBuild = (protos) => `// ${HEAD}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo:rerun-if-changed=proto");
    let files = [${protos.map((t) => `"proto/${t.file}"`).join(', ')}];
    prost_build::Config::new().compile_fds(protox::compile(files, ["proto"])?)?;
    Ok(())
}
`;
/** Protobuf 타입을 담는 모듈. v2부터는 이름에 버전을 붙인다. */
const rustModule = (id) => ownerOf(id) + (id.endsWith('.v1') ? '' : `_${id.split('.').at(-1)}`);
const rustTopics = (e, json, protos) => `// ${HEAD}
#![allow(clippy::all, unused_imports)]
${json ? 'pub mod models;\n' : ''}${[...new Map(protos.map((t) => [protoPackage(t.id), rustModule(t.id)]))].map(([name, module]) => `pub mod ${module} {
    include!(concat!(env!("OUT_DIR"), "/${name}.rs"));
}
`).join('')}
${e.topics.map((t) => `pub const ${constant(t.name)}: &str = "${t.id}";`).join('\n')}

/// Delivery settings written in AsyncAPI
pub const DELIVERY: ${KAFKA}::kafka::Delivery = ${KAFKA}::kafka::Delivery {
    group: "${e.group}",
    consumes: &[${e.consumes.map((t) => `"${t}"`).join(', ')}],
    attempts: ${e.attempts},
    dead_letter: "${e.deadLetter}",
    compression: "${e.compression}",
};
`;

/** Rust는 \\u{..} 표기만 받는다. */
const text = (value) => quote(value).replace(/\\\\|\\u([0-9a-f]{4})|\\b|\\f/g, (m, hex) => (m === '\\\\' ? m : `\\u{${hex ?? (m === '\\b' ? '8' : 'c')}}`));
const signed = (s) => (s ? `Some(SignRule { account: ${text(s.account)}, account_env: ${text(s.accountEnv)}, salt_env: ${text(s.saltEnv)}, salt_file: ${text(s.saltFile)}, salt_encoding: ${text(s.saltEncoding)}, algorithm: ${text(s.algorithm)}, expires_in_seconds: ${s.expiresInSeconds}, milliseconds: ${s.milliseconds}, message: ${text(s.message)}, token: ${text(s.token)}, encoding: ${text(s.encoding)}, claims: ${text(s.claims)}, per_request: ${s.perRequest} })` : 'None');

const crateName = (s) => `${s}_client`.replaceAll('-', '_');
/** 스펙이 받는 자격 증명을 Configuration에 넣는 코드. 다른 언어는 공통 코드가 SERVICE_KEY를 읽어 넣지만 Rust는 직접 넣는다. 둘 다 받으면 서버가 쓰는 서비스 키를 넣는다. */
function credential(p, s, doc) {
  const wanted = p.apis.find((a) => a.service === s).operations, asked = Object.values(doc.paths ?? {}).flatMap(Object.values).filter((op) => wanted.includes(op?.operationId) && (op.security ?? doc.security)).map((op) => credentialsOf(doc, op));
  const token = asked.find((c) => c.tokenOnly)?.tokens[0];
  if (token) return `${doc.components.securitySchemes[token].type === 'http' ? 'bearer' : 'oauth'}_access_token: Some(access_token), `;
  return asked.some((c) => c.keyHeaders.length) ? `api_key: Some(${crateName(s)}::apis::configuration::ApiKey { prefix: None, key: std::env::var("SERVICE_KEY")? }), ` : '';
}
const snippet = (p, s, owner, path, doc) => `Line to add to ${owner ? `${owner}/` : ''}Cargo.toml:\n${s}_client = { path = "${path}", default-features = false, features = ["rustls"]${crateOf(p, s) === `${s}_client` ? '' : `, package = "${crateOf(p, s)}"`} }\nCode that connects to ${s}:\n${/_access_token/.test(credential(p, s, doc)) ? `// access_token is the token that the login server issued for the caller.\n` : ''}let address = std::env::var("${variableOf(s)}")?;\nlet ${s.replaceAll('-', '_')} = ${crateName(s)}::apis::configuration::Configuration { client: ${HTTP}::client(&address, ${crateName(s)}::policy::CALL_POLICIES), base_path: address, ${credential(p, s, doc)}..Default::default() };`;

/** 생성기의 Rust 코드는 폼의 배열을 쉼표로 잇고, |나 공백으로 잇는 배열도 쉼표로 잇고, 모든 글을 JSON 문자열로 보낸다. 없는 모듈을 적기도 한다. */
export function sent(text, doc) {
  const bodyOf = bodyFinder(doc);
  return text.replaceAll('models::serde_json::', 'serde_json::').replaceAll('models::models::', 'models::')
    .replace(/(match "(pipes|space|ssv)" \{\n.*\n.*)\.join\(","\)/g, (_, before, kind) => `${before}.join("${kind === 'pipes' ? '|' : ' '}")`)
    .replaceAll('let mut multipart_form_params = std::collections::HashMap::new();', 'let mut multipart_form_params: Vec<(&str, String)> = Vec::new();')
    .replace(/multipart_form_params\.insert\((".*?"), (\w+)\.into_iter\(\)\.map\(\|p\| p\.to_string\(\)\)\.collect::<Vec<String>>\(\)\.join\(","\)\.to_string\(\)\);/g, 'multipart_form_params.extend($2.into_iter().map(|p| ($1, p.to_string())));')
    .replace(/multipart_form_params\.insert\((".*?"), (.*)\);/g, 'multipart_form_params.push(($1, $2));')
    .replace(/multipart_form = multipart_form\.text\((".*?"), (\w+)\.into_iter\(\)\.map\(\|p\| p\.to_string\(\)\)\.collect::<Vec<String>>\(\)\.join\(","\)\.to_string\(\)\);/g, 'for value in $2 {\n        multipart_form = multipart_form.text($1, value.to_string());\n    }')
    .replace(/(req_builder\.header\(".*?", )param_value\.join\(","\)/g, '$1param_value.iter().map(|p| p.to_string()).collect::<Vec<String>>().join(",")')
    .replace(/^pub async fn \w+\(.*$[\s\S]*?^}/gm, (fn) => fn.replace(/req_builder\.query\(&\[\("[^"]*", &serde_json::to_string\(param_value\)\?\)\]\)/g, (query, at) => {
      const from = [...fn.slice(0, at).matchAll(/if let Some\(ref param_value\) = p_query_(\w+) /g)].at(-1)?.[1];
      return new RegExp(`\\b${from}: Option<std::collections::HashMap<String, (String|bool|i32|i64|f32|f64)>>`).test(fn) ? 'req_builder.query(&param_value.iter().map(|(key, value)| (key.to_owned(), value.to_string())).collect::<Vec<(String, String)>>())' : query;
    }))
    .replace(/^pub async fn [\s\S]*?^}/gm, (fn) => {
      const body = bodyOf(/reqwest::Method::(\w+),/.exec(fn)?.[1], /format!\("\{\}(.*?)"/.exec(fn)?.[1]);
      if (body?.type.startsWith('text/')) return fn.replace(/req_builder\.json\(&(p_body_\w+)\);/, `req_builder.header(reqwest::header::CONTENT_TYPE, ${quote(body.type)}).body($1.to_string());`);
      return (body?.json ?? []).reduce((text, name) => text.replaceAll(`multipart_form.text(${quote(name)}, `, `multipart_form.part(${quote(name)}, `)
        .replace(/(multipart_form\.part\("(?:[^"\\]|\\.)*", )(\w+)\.to_string\(\)\);/g, '$1reqwest::multipart::Part::text(serde_json::to_string(&$2)?).mime_str("application/json")?);'), fn)
        .replace('.body(reqwest::Body::wrap_stream(stream));', `${body && !/^(multipart|\*)\//.test(body.type) ? `.header(reqwest::header::CONTENT_TYPE, ${quote(body.type)})` : ''}.body(reqwest::Body::wrap_stream(stream));`);
    });
}

/** 본문이 없거나 null일 수 있는 응답은 Option으로 돌려준다. 생성기의 코드는 204와 text/csv 같은 글을 오류로 읽는다. */
export function received(text, doc) {
  const empty = mayBeEmpty(doc);
  return text.replace(/^pub async fn [\s\S]*?^}/gm, (one) => {
    const fn = /-> Result<String, /.test(one) ? one.replace(/ContentType::Text => return Err\(.*\),$/m, 'ContentType::Text => return Ok(content),') : one;
    const method = /reqwest::Method::(\w+),/.exec(fn)?.[1], path = /format!\("\{\}(.*?)"/.exec(fn)?.[1];
    if (!path || !fn.includes('match content_type {') || !empty(method, path)) return fn;
    return fn.replace(/-> Result<(?!Option<)(.*), (Error<\w+>)> \{$/m, '-> Result<Option<$1>, $2> {').replace(/^( *)let content = resp\.text\(\)\.await\?;$/m, '$&\n$1if content.is_empty() {\n$1    return Ok(None);\n$1}').replace('return Ok(content)', 'return Ok(Some(content))');
  });
}

/** serde_as는 읽는 함수를 스스로 정하므로 생성기가 함께 적은 deserialize_with와 쓰지 못한다. */
export const readOnce = (text) => text.replace(/^(    #\[serde_as\(.*\)\]\n    #\[serde\(.*), deserialize_with = "Option::deserialize"/gm, '$1')
  // null도 되는 바이트 필드가 하나 있으면 생성기는 없어도 되는 바이트 필드에도 그 읽는 방법을 적는다. 필드의 타입에 맞춘다.
  .replace(/#\[serde_as\(as = "(?:super::Double)?Option<(serde_with::base64::Base64)>"\)\](?=\n.*\n    pub \S+: (Option<Option<)?)/g, (line, as, both) => `#[serde_as(as = "${both ? 'super::DoubleOption' : 'Option'}<${as}>")]`);

export default {
  files: ['Cargo.toml'],
  init: () => ({ output: 'generated' }),
  layout: (p) => ({ api: (s) => apiFolder(p, s), events: eventsFolder(p) }),
  api: (p, s) => ({ generatorName: 'rust', library: 'reqwest', additionalProperties: { packageName: crateOf(p, s), preferUnsignedInt: false, supportMiddleware: true } }),
  taken: (name) => ['Option', 'Vec', 'String', 'Box', 'Result', 'Default', 'Self'].includes(name),
  models: () => ({ generatorName: 'rust', library: 'reqwest', globalProperty: { models: '', modelDocs: 'false' }, additionalProperties: { packageName: 'events', preferUnsignedInt: false } }),
  installApi({ copy, edit }, a, to) {
    copy(a.out, to, '{Cargo.toml,src/**}');
    edit(`${to}/Cargo.toml`, (text) => text.replace(/^\[dependencies\]\n/m, `$&${extraCrates(`${a.out}/src/apis`, API_EXTRA).split('\n').filter((line) => line && !new RegExp(`^${line.split(' ')[0]} *=`, 'm').test(text)).map((line) => `${line}\n`).join('')}`));
    for (const file of globSync('src/apis/*_api.rs', { cwd: a.out })) edit(`${to}/${file}`, (text) => received(sent(text, a.doc), a.doc));
    for (const file of globSync('src/models/*.rs', { cwd: a.out })) edit(`${to}/${file}`, readOnce);
    edit(`${to}/src/apis/mod.rs`, (text) => text.replace('content_type.starts_with("text/plain")', 'content_type.starts_with("text/")'));
  },
  /** 생성된 크레이트에 정책 표를 넣는다. */
  finishApi({ p, root, edit }, to) {
    edit(`${to}/Cargo.toml`, (text) => text.replace(/^\[dependencies\]$/m, `[dependencies]\n${dependency(root, `${p.dir}/${to}`, HTTP, 'rust-http')}`));
    edit(`${to}/src/lib.rs`, (text) => `#![allow(clippy::all)]\n${text.trimEnd()}\npub mod policy;\n`);
  },
  installEvents({ p, root, copy, put, edit }, to, { events, models, protos }) {
    if (models) { copy(`${models}/src/models`, `${to}/src/models`); for (const file of globSync('*.rs', { cwd: `${models}/src/models` })) edit(`${to}/src/models/${file}`, readOnce); }
    for (const t of protos) put(`${to}/proto/${t.file}`, t.content);
    put(`${to}/Cargo.toml`, rustCargo(eventCrate(p), dependency(root, `${p.dir}/${to}`, KAFKA, 'rust'), protos.length > 0, models ? extraCrates(`${models}/src/models`) : ''));
    if (protos.length) put(`${to}/build.rs`, rustBuild(protos));
    put(`${to}/src/lib.rs`, rustTopics(events, models, protos));
  },
  policyFile: (p, dir, s, rows, headers = []) => ({ path: `${dir}/src/policy.rs`, text: `// ${HEAD}
use ${HTTP}::${headers.length ? `{CallPolicy, HeaderRule${headers.some((h) => h.sign) ? ', SignRule' : ''}}` : 'CallPolicy'};
${headers.length ? `
#[allow(dead_code)]
const HEADERS: &[HeaderRule] = &[
${headers.map((h) => `    HeaderRule { name: ${text(h.name)}, kind: ${text(h.kind)}, source: ${text(h.source)}, sign: ${signed(h.sign)} },`).join('\n')}
];
` : ''}
/// ${POLICY}
pub const CALL_POLICIES: &[CallPolicy] = &[
${rows.map((r) => `    CallPolicy { method: ${quote(r.method)}, path: ${quote(r.path)}, timeout_ms: ${r.timeoutMs}, attempt_ms: ${r.attemptMs}, attempts: ${r.attempts}, headers: ${r.headers ? 'HEADERS' : '&[]'} },`).join('\n')}
];
` }),
  /** 만드는 crate의 폴더와 이름 */
  crates: (p, events) => [...p.apis.map((a) => [apiFolder(p, a.service), crateOf(p, a.service)]), ...(events ? [[eventsFolder(p), eventCrate(p)]] : [])],
  addSnippet(p, s, url, root, doc) {
    // 다른 crate 안에 만들었으면 그 crate의 Cargo.toml에 적는다. 경로도 그 파일에서 본 것이어야 한다.
    const base = posix.join(root, p.dir), folder = posix.join(base, apiFolder(p, s)), owner = nearest(root.replace(/\/$/, ''), posix.dirname(folder), 'Cargo.toml', (f) => /^\[package\]/m.test(readFileSync(f, 'utf8'))) ?? base;
    return snippet(p, s, posix.relative(root, owner), posix.relative(owner, folder), doc);
  },
  receive(p, { topics, first, events, root }) {
    const crate = eventCrate(p).replaceAll('-', '_'), has = (type) => topics.some((t) => t.type === type);
    const arms = topics.map((t) => `        ${crate}::${constant(t.name)} => {\n            let event${t.type === 'JSON' ? `: ${crate}::models::${t.name} = serde_json::from_slice(&received.body)?` : ` = <${crate}::${rustModule(t.id)}::${messageOf(t.content)} as prost::Message>::decode(received.body.as_slice())?`};\n            // ${once('received.id')}\n        }`).join('\n');
    const cargo = [`${eventCrate(p)} = { path = "${events}" }`, dependency(root, p.dir, KAFKA, 'rust'), has('JSON') && 'serde_json = "1"', has('PROTOBUF') && 'prost = "0.14"'].filter(Boolean).join('\n');
    return first ? `Dependencies to add to Cargo.toml:\n${cargo}\n\n${receiveTitle(first, topics)}\n${KAFKA}::kafka::consume("${p.name}", &${crate}::DELIVERY, |received| async move {\n    match received.topic.as_str() {\n${arms}\n        _ => {}\n    }\n    Ok(())\n}).await?;` : `${receiveTitle(first, topics)}\n${arms}`;
  },
  send(p, { topics, events, root }) {
    const crate = eventCrate(p).replaceAll('-', '_'), has = (type) => topics.some((t) => t.type === type);
    const cargo = [`${eventCrate(p)} = { path = "${events}" }`, dependency(root, p.dir, KAFKA, 'rust'), 'chrono = "0.4"', 'uuid = { version = "1", features = ["v4"] }', has('JSON') && 'serde_json = "1"', has('PROTOBUF') && 'prost = "0.14"'].filter(Boolean).join('\n');
    const snakeCase = (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), calls = topics.map((t) => `let body = ${t.type === 'JSON' ? 'serde_json::to_vec(&event)?' : 'prost::Message::encode_to_vec(&event)'};\n${OUTBOX.map((l) => `// ${l}`).join('\n')}\npublisher.publish(${KAFKA}::kafka::Event { id: &uuid::Uuid::new_v4().to_string(), topic: ${crate}::${constant(t.name)}, key: ${keyOf(t, (k) => `&event.${snakeCase(k)}`, (value) => `${value}.to_string()`) ?? '"<key>"'}, payload: &body, time: chrono::Utc::now(), traceparent: &${KAFKA}::trace::current() }).await?;`).join('\n\n');
    return `Dependencies to add to Cargo.toml:\n${cargo}\n\n${sendTitle(topics)}\nlet publisher = ${KAFKA}::kafka::Publisher::connect("${p.name}", &${crate}::DELIVERY)?;\n${calls}`;
  },
  missing: ({ p, root, folders, apis }) => (!apis || folders.some((dir) => existsSync(`${dir}/Cargo.toml`) && new RegExp(`^${HTTP}\\s*=`, 'm').test(readFileSync(`${dir}/Cargo.toml`, 'utf8'))) ? undefined
    : `Add the common package to Cargo.toml: ${dependency(root, p.dir, HTTP, 'rust-http')}`),
};
