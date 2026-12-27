// gRPC 모의 서버. unary 호출에 예시로 답하고 reflection을 제공한다. 산출물이 바뀌면 서버를 새로 띄운다.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { ReflectionService } from '@grpc/reflection';
import protobuf from 'protobufjs';

const camel = (name) => name.replace(/_(\w)/g, (_, c) => c.toUpperCase());

/** 예시의 camelCase 필드 이름을 proto의 이름으로 바꾼다. */
function renamed(type, value) {
  if (!value || typeof value !== 'object' || !type.fields) return value;
  return Object.fromEntries(Object.values(type.fields).flatMap((field) => {
    const raw = value[field.name] ?? value[camel(field.name)];
    // proto3는 기본값을 보내지 않는다.
    if (raw === undefined || raw === 0 || raw === '' || raw === false) return [];
    field.resolve();
    const inner = field.resolvedType;
    const next = inner instanceof protobuf.Type && !inner.fullName.startsWith('.google.') ? (field.repeated ? raw.map((v) => renamed(inner, v)) : renamed(inner, raw)) : raw;
    return [[field.name, next]];
  }));
}

const criteria = (rule, values) => [...rule].sort().filter((name) => values?.[name] !== undefined && values[name] !== '' && values[name] !== 0 && values[name] !== false).map((name) => `?${name}=${values[name]}`).join('');

function handler(method, examples) {
  method.resolve();
  const input = method.resolvedRequestType;
  // 입력 필드가 모두 scalar일 때만 값으로 예시를 고른다.
  const fields = input.fieldsArray.map((f) => f.resolve());
  const rule = fields.length && fields.every((f) => !f.resolvedType && !f.repeated && !f.map) ? fields.map((f) => f.name) : undefined;
  const list = Object.values(examples);
  return (call, done) => {
    const asked = rule && criteria(rule, call.request);
    // 맞는 예시가 없으면 첫 예시로 답한다.
    const example = (rule && list.find((e) => criteria(rule, renamed(input, e.request?.body)) === asked)) || list[0];
    if (!example) return done({ code: grpc.status.NOT_FOUND, details: 'No response found for the GRPC input request' });
    const status = Number(example.response?.status ?? 0);
    if (status > 0 && status <= 16) return done({ code: status, details: 'Mocked error' });
    done(null, renamed(method.resolvedResponseType, example.response?.body ?? {}));
  };
}

/** 스키마를 읽고 모든 타입이 있는지 확인한다. */
function rootOf(content) {
  const { root } = protobuf.parse(content, { keepCase: true });
  for (const name of ['timestamp', 'duration', 'wrappers', 'empty', 'struct', 'any', 'field_mask']) {
    const common = protobuf.common.get(`google/protobuf/${name}.proto`);
    if (common) root.addJSON(common.nested);
  }
  root.resolveAll();
  return root;
}

function namesOf(node, out = []) {
  for (const child of Object.values(node.nested ?? {})) {
    if (child.fullName.startsWith('.google.')) continue;
    if (child instanceof protobuf.Type || child instanceof protobuf.Enum || child instanceof protobuf.Service) out.push(child.fullName.slice(1));
    namesOf(child, out);
  }
  return out;
}

async function definitionsOf(content) {
  const dir = await mkdtemp(join(tmpdir(), 'seopdari-grpc-'));
  try {
    const file = join(dir, 'api.proto');
    await writeFile(file, content);
    return loadSync(file, { keepCase: true, enums: String, longs: String, defaults: false });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 띄울 수 없거나 다른 산출물과 이름이 겹치는 proto면 던진다. */
export async function checkProto({ title, version, content }, others) {
  const names = new Set(namesOf(rootOf(content)));
  await definitionsOf(content);
  for (const other of others.filter((o) => o.id !== `${title}:${version}`)) {
    let taken;
    try { taken = namesOf(rootOf(other.content)).find((name) => names.has(name)); } catch { continue; }
    if (taken) throw new Error(`${taken} is already defined by ${other.id}`);
  }
}

async function build(artifacts) {
  const server = new grpc.Server();
  const all = {};
  // 산출물마다 따로 읽어, 하나가 틀려도 나머지는 띄운다.
  for (const { id, title, content, examples } of artifacts) {
    try {
      const definitions = await definitionsOf(content);
      const service = rootOf(content).lookupService(title);
      const handlers = Object.fromEntries(service.methodsArray.filter((m) => !m.requestStream && !m.responseStream)
        .map((m) => [m.name, handler(m, Object.hasOwn(examples, m.name) ? examples[m.name] : {})]));
      // 구현하지 않은 streaming 호출은 NOT_FOUND로 답한다.
      for (const m of service.methodsArray) handlers[m.name] ??= (call, done) => {
        const error = { code: grpc.status.NOT_FOUND, details: 'No response found for the GRPC input request' };
        if (m.responseStream) call.emit('error', error); else done(error);
      };
      server.addService(definitions[title], handlers);
      Object.assign(all, definitions);
    } catch (e) {
      console.error(`Could not start the gRPC mock of ${id}: ${e.message}`);
    }
  }
  if (Object.keys(all).length) new ReflectionService(all).addToServer(server);
  return server;
}

export async function grpcMock(store, port) {
  let server, queue = Promise.resolve();
  const restart = async () => {
    const next = await build(await store.artifacts('grpc'));
    server?.forceShutdown();
    await new Promise((done, failed) => next.bindAsync(`0.0.0.0:${port}`, grpc.ServerCredentials.createInsecure(), (e) => (e ? failed(e) : done())));
    server = next;
  };
  const reload = () => (queue = queue.then(restart).catch((e) => console.error(`Could not start the gRPC mocks: ${e.message}`)));
  await reload();
  return { reload };
}
