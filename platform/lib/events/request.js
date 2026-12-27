// 토픽 신청서를 따로 두지 않는다. 신청은 AsyncAPI를 고치는 MR이고, 여기서는 그 초안을 만든다.
import { teamOf } from '../catalog.js';
import { eventSchema } from '../compatibility/compat.js';
import { declared, keep } from '../contracts/fields.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Document, parseDocument } from 'yaml';
import { fail } from '../fail.js';
import { jsonFile, NAMESPACE, otherVersion, ownerOf, PREFIX, protoFile, protoPackage, TOPIC, TOPIC_FORM, typeName } from '../names.js';
import { didYouMean } from '../discovery/near.js';
import { policy } from '../policy.js';

const pascal = (text) => text.split(/[-.]/).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
const snake = (text) => text.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const lower = (text) => text[0].toLowerCase() + text.slice(1);

/** 이 서비스의 이벤트 문서에 적힌 팀(own)과, 다른 계약과 policy.yaml에 적힌 팀(others) */
export function teamsOf(catalog, service) {
  const id = `${service}-asyncapi`, others = [...catalog.docs].filter(([other]) => other !== id).map(([, doc]) => teamOf(doc));
  return { own: teamOf(catalog.docs.get(id)), others: [...new Set([...others, ...Object.keys(policy.approval?.teams ?? {})].filter(Boolean))] };
}

/** 팀의 이름을 고를 수 있게 지금 쓰는 이름을 적는다. */
export const teamsInUse = (teams, most = 20) => (teams.length ? ` Teams in use: ${teams.toSorted().slice(0, most).join(', ')}${teams.length > most ? ` and ${teams.length - most} more` : ''}.` : '');

/** 이벤트를 처음 쓰는 서비스는 담당 팀을 적어 문서를 새로 만든다. */
const emptyDoc = (service, team) => new Document({
  asyncapi: '3.0.0', info: { title: `${service} events`, version: '1.0.0', contact: { name: team } },
  servers: { local: { host: 'localhost:9092', protocol: 'kafka' } }, channels: {}, operations: {},
});

function editDoc(root, service, team, teams, change) {
  const file = `specs/asyncapi/${service}.yaml`, exists = existsSync(`${root}/${file}`);
  if (!exists && /^\s*<[^>]*>\s*$/.test(team ?? '')) fail(`Replace ${team.trim()} in --team with the name of the team that owns ${service}. It is written in the contract, and approvals look for it`);
  if (!exists && !team) fail(`${service} has no AsyncAPI document yet. Add --team <owning team> to create one.${teamsInUse(teams)}`);
  const doc = exists ? parseDocument(readFileSync(`${root}/${file}`, 'utf8')) : emptyDoc(service, team);
  change((path, value) => {
    if (doc.hasIn(path)) fail(`Already exists: ${path.join('.')}`);
    doc.setIn(path, doc.createNode(value));
  });
  mkdirSync(dirname(`${root}/${file}`), { recursive: true });
  writeFileSync(`${root}/${file}`, doc.toString({ indentSeq: false, lineWidth: 0 }));
  return file;
}

const message = (topic, format, key, payload) => ({
  name: topic, contentType: format === 'json' ? 'application/json' : 'application/protobuf',
  bindings: { kafka: { key: { type: 'string', description: key }, bindingVersion: '0.5.0' } },
  payload: format === 'json' ? { $ref: payload } : { schemaFormat: 'application/vnd.google.protobuf;version=3', schema: payload },
});

/** 새 주 버전을 신청할 때 적지 않은 값은 이전 버전의 것을 쓴다. 이전 버전이 없으면 비어 있다. */
export function earlier(catalog, topic) {
  const id = otherVersion(topic, [...catalog.topics.values()].filter((t) => t.owner && t.message).map((t) => t.address), (v, wanted) => v < wanted), before = catalog.topics.get(id);
  if (!before) return {};
  const kept = before.channel.bindings?.kafka?.topicConfiguration?.['retention.ms'];
  return { service: before.owner, format: catalog.byId.get(id)?.type === 'PROTOBUF' ? 'protobuf' : 'json', key: before.message.bindings?.kafka?.key?.description, purpose: before.purpose, ...(kept && { days: kept / 86_400_000 }) };
}

/** 새 주 버전의 초안은 이전 버전의 스키마에서 시작한다. */
function previous(root, service, event, version, name) {
  const file = `${root}/specs/json-schema/${service}.${event}.v${version - 1}.schema.json`;
  return existsSync(file) ? { ...JSON.parse(readFileSync(file, 'utf8')), $id: `urn:${NAMESPACE}:${service}.${event}:v${version}`, title: name } : null;
}

/** Protobuf는 버전이 패키지에 들어가므로 패키지와 메시지의 이름을 바꾼다. go_package는 이전 버전의 폴더를 가리키므로 옮기지 않는다. */
function previousProto(root, service, event, version, name, topic) {
  const before = topic.replace(/\d+$/, version - 1), file = `${root}/specs/${protoFile(before)}`;
  if (!existsSync(file)) return null;
  const text = readFileSync(file, 'utf8'), message = pascal(event) + (version === '2' ? '' : `V${version - 1}`), swap = (from, to) => (all) => all.replaceAll(new RegExp(`(?<![\\w.])${from.replaceAll('.', '\\.')}(?!\\w)`, 'g'), to);
  if (!new RegExp(`^message ${message}\\b`, 'm').test(text)) return null;
  return [swap(protoPackage(before), protoPackage(topic)), swap(before, topic), swap(message, name)].reduce((all, change) => change(all), text.replace(/^option go_package .*\n/m, ''));
}

/** 안내에 적힌 <reason>을 그대로 실행하면 뜻 없는 목적이 계약에 남는다. */
const requirePurpose = (purpose) => { if (/^\s*<[^>]*>\s*$/.test(purpose ?? '')) fail(`Replace ${purpose.trim()} in --purpose with the reason. People who read the contract see it`); };

/** parcel.sent처럼 줄여 적은 이름을 규칙에 맞춘 이름 */
function fullName(topic, service) {
  const { major = '1', rest } = /^(?<rest>.*?)(?:\.v(?<major>[1-9]\d*))?$/.exec(topic).groups;
  const words = rest.replace(PREFIX, '').split('.').filter(Boolean), event = (words[0] === service ? words.slice(1) : words).join('-').replace(/([a-z0-9])([A-Z])/g, '$1-$2').replaceAll('_', '-').toLowerCase();
  const name = `${PREFIX}${service}.${event}.v${major}`;
  return TOPIC.test(name) ? name : undefined;
}

/** 빠진 값을 하나씩 알리면 명령을 여러 번 고쳐야 한다. 이름을 먼저 확인하고, 빠진 값은 한 번에 채울 명령으로 알려 준다. */
export function requireTopic(root, topic, service, { format, key, purpose, days, team, teams = [] }) {
  if (!TOPIC.test(topic)) { const name = fullName(topic, service); fail(`A topic name has the form ${TOPIC_FORM}${name ? `, such as ${name}` : ''}`); }
  if (ownerOf(topic) !== service) fail(`The owner of ${topic} is ${ownerOf(topic)}`);
  const values = [['--key', key, '<field that decides the ordering>'], ['--purpose', purpose, '<why the event exists>'], ['--team', team ?? (existsSync(`${root}/specs/asyncapi/${service}.yaml`) || undefined), '<owning team>']];
  const missing = values.filter(([, value]) => value === undefined);
  if (missing.length) fail(`A new topic needs ${missing.map(([name]) => name).join(', ').replace(/, (?=[^,]*$)/, ' and ')}. Fill in this command and run it:\nojak request topic ${topic} --service ${service} --format ${format}${days ? ` --days ${days}` : ''} ${values.filter(([, value]) => value !== true).map(([name, value, hint]) => `${name} '${(value ?? hint).replaceAll("'", "'\\''")}'`).join(' ')}${missing.some(([name]) => name === '--team') && teams.length ? `\n${teamsInUse(teams).trim()}` : ''}`);
}

export function requestTopic(root, topic, service, { format, key, purpose, days, team, teams = [] }) {
  requireTopic(root, topic, service, { format, key, purpose, days, team, teams });
  const [, , event, version] = TOPIC.exec(topic);
  if (!['json', 'protobuf'].includes(format)) fail('The format is protobuf or json');
  const name = pascal(event) + (version === '1' ? '' : `V${version}`), qualified = typeName(topic), channel = lower(qualified); // 이벤트 이름이 같은 다른 서비스의 토픽과 겹치지 않게 소유 서비스를 넣는다.
  if (!/^[A-Za-z_]\w*$/.test(key)) fail(`--key must be a field name. Use only letters, digits and _, and do not start with a digit: ${key}`);
  requirePurpose(purpose);
  purpose = purpose.replace(/\s+/g, ' ').trim(); // 줄바꿈이 있으면 proto의 주석 밖으로 나온다.
  const schema = `specs/${format === 'json' ? jsonFile(topic) : protoFile(topic)}`;
  if (existsSync(`${root}/${schema}`)) fail(`This schema already exists: ${schema}`);
  const text = format === 'json'
    ? `${JSON.stringify(previous(root, service, event, version, qualified) ?? { $schema: 'http://json-schema.org/draft-07/schema#', $id: `urn:${NAMESPACE}:${service}.${event}:v${version}`, title: qualified, type: 'object', required: [key], properties: { [key]: { type: 'string' } } }, null, 2)}\n`
    : previousProto(root, service, event, version, name, topic) ?? `syntax = "proto3";\n\npackage ${protoPackage(topic)};\n\noption java_multiple_files = true;\noption java_package = "${protoPackage(topic)}";\n\n// ${topic}: ${purpose}\nmessage ${name} {\n  string ${snake(key)} = 1;\n}\n`;
  const doc = editDoc(root, service, team, teams, (set) => {
    set(['channels', channel], {
      address: topic, description: purpose, messages: { [qualified]: { $ref: `#/components/messages/${qualified}` } },
      ...(days && { bindings: { kafka: { topicConfiguration: { 'retention.ms': days * 86_400_000 }, bindingVersion: '0.5.0' } } }),
    });
    set(['operations', `publish${qualified}`], { action: 'send', channel: { $ref: `#/channels/${channel}` } });
    set(['components', 'messages', qualified], message(topic, format, key, format === 'json' ? `../${schema.slice('specs/'.length)}` : text));
  });
  mkdirSync(dirname(`${root}/${schema}`), { recursive: true });
  writeFileSync(`${root}/${schema}`, text);
  return [doc, schema];
}

export function requestSubscription(catalog, address, service, purpose, team, fields) {
  const topic = catalog.topics.get(address);
  if (!topic?.owner) fail(`This topic is not registered: ${address}.${didYouMean(address, [...catalog.topics.keys()])} Find topics with ojak search --kind event`);
  if (topic.subscribers.some((s) => s.service === service)) fail(`Already subscribed: ${address}`);
  requirePurpose(purpose);
  const { others } = teamsOf(catalog, service);
  // 문서도 없으면 팀까지 한 번에 알려 명령을 두 번 고치지 않게 한다.
  const noTeam = !team && !existsSync(`${catalog.root}/specs/asyncapi/${service}.yaml`);
  if (topic.privacy !== 'none' && !purpose) fail(`${address} holds personal data (${topic.privacy}). Give the reason for receiving it with --purpose${noTeam ? `, and the team that owns ${service} with --team.${teamsInUse(others)}` : ''}`);
  // 없는 필드를 적으면 파일을 고치기 전에 멈춘다.
  if (fields) keep(eventSchema(catalog.byId.get(address)), declared(fields, '--fields'));
  const name = typeName(address), channel = lower(name), id = `on${name}`;
  const files = [editDoc(catalog.root, service, team, others, (set) => {
    set(['channels', channel], { address });
    set(['operations', id], { action: 'receive', channel: { $ref: `#/channels/${channel}` }, ...(purpose && { description: purpose }) });
  })];
  const p = catalog.local(service);
  if (!p || p.events[address]) return files;
  // --fields가 없으면 어떤 필드를 쓸지 모른다. 전체로 적고, 처리 코드를 쓴 뒤 ojak fields로 줄인다.
  const config = parseDocument(readFileSync(`${catalog.root}/${p.file}`, 'utf8'));
  config.setIn(['events', address], fields ? declared(fields, '--fields') : 'all');
  writeFileSync(`${catalog.root}/${p.file}`, config.toString({ lineWidth: 0, flowCollectionPadding: false }));
  return [...files, p.file];
}

/** AsyncAPI는 Protobuf 파일을 참조할 수 없어 본문을 문서에 넣는다. 파일이 원본이고 문서의 사본을 여기서 맞춘다. */
export function syncProtobuf(catalog) {
  const changed = [];
  for (const c of catalog.own.filter((x) => x.type === 'ASYNCAPI')) {
    const doc = parseDocument(c.content), before = c.content;
    for (const [name, m] of Object.entries(doc.toJS().components?.messages ?? {})) {
      const contract = catalog.byId.get(m.name);
      if (contract?.type === 'PROTOBUF' && m.payload.schema !== contract.content) doc.setIn(['components', 'messages', name, 'payload', 'schema'], contract.content);
    }
    const after = doc.toString({ indentSeq: false, lineWidth: 0 });
    if (after === before) continue;
    writeFileSync(`${catalog.root}/specs/${c.file}`, after);
    changed.push(`specs/${c.file}`);
  }
  return changed;
}
