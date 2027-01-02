// 구독하는 코드를 시험할 수 있게, 계약의 예시로 만든 이벤트 하나를 이 컴퓨터의 Kafka에 보낸다.
import { randomUUID } from 'node:crypto';
import protobuf from 'protobufjs';
import { eventSchema, mainMessage } from './compatibility/compat.js';
import { messageChecker } from './datacontracts.js';
import { fail, unknownContract } from './fail.js';
import { connect, kafkaConfig, withAdmin } from './kafka.js';
import { exampleOf } from './mockexamples.js';
import { parseJsonNumbers } from './specs.js';
import { isDeadLetter } from './names.js';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const TIMESTAMP = 'google.protobuf.Timestamp';

// Protobuf integer checks need the original decimal tokens, even for nested values.
export function parseEventData(text) {
  const literals = new WeakMap();
  const { value, rounded } = parseJsonNumbers(text, literals);
  return { value, numbers: { literals, rounded } };
}

function decimalInteger(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : undefined;
  if (typeof value !== 'string') return;
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!match) return;
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return 0n;
  // Shift the decimal point exactly. No 64-bit value needs more than 20 digits.
  const shift = Number(exponent) - fraction.length;
  if (digits.length + shift > 20 || (shift < 0 && /[1-9]/.test(digits.slice(shift)))) return;
  return BigInt(sign + (shift < 0 ? digits.slice(0, shift) : digits + '0'.repeat(shift)));
}

const signed32 = [-2147483648, 2147483647], unsigned32 = [0, 4294967295];
const signed64 = [-9223372036854775808n, 9223372036854775807n], unsigned64 = [0n, 18446744073709551615n];
const ranges = new Map([
  ['int32', signed32], ['sint32', signed32], ['sfixed32', signed32], ['uint32', unsigned32], ['fixed32', unsigned32],
  ['int64', signed64], ['sint64', signed64], ['sfixed64', signed64], ['uint64', unsigned64], ['fixed64', unsigned64],
]);

function timestamp(value, path) {
  const match = typeof value === 'string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  const invalid = () => fail(path + ' must be an RFC 3339 timestamp with a timezone and at most 9 fractional digits');
  if (!match) invalid();
  const [, time, fraction = '', zone] = match;
  // Check the local calendar before applying the offset: Date.parse can normalize February 30.
  const local = new Date(time + 'Z');
  if (!Number.isFinite(local.getTime()) || !local.getUTCFullYear() || local.toISOString().slice(0, 19) !== time) invalid();
  const seconds = Date.parse(time + zone) / 1000;
  if (!Number.isFinite(seconds) || seconds < -62135596800 || seconds > 253402300799) invalid();
  return { seconds, nanos: Number(fraction.padEnd(9, '0')) };
}

// Only the named strings may produce a non-finite value. A finite JS
// number can still overflow when the writer converts it to binary32.
function floatingPoint(value, type, path) {
  if (['NaN', 'Infinity', '-Infinity'].includes(value)) return Number(value);
  if (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) value = Number(value);
  if (!Number.isFinite(value) || (type === 'float' && !Number.isFinite(Math.fround(value)))) {
    fail(`${path} must be a number in the ${type} range or "NaN", "Infinity" or "-Infinity"`);
  }
  return value;
}

function protobufBytes(value, path) {
  // Buffer.from silently ignores malformed input, including data after padding.
  if (typeof value !== 'string' || value.length % 4 === 1 || (value.endsWith('=') && value.length % 4 !== 0)
      || (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) && !/^[A-Za-z0-9_-]*={0,2}$/.test(value))) {
    fail(`${path} must be a standard or URL-safe base64 string`);
  }
  return Buffer.from(value, 'base64');
}

function checkMapKey(type, key, map, path) {
  if (type === 'string') {
    if (!key.isWellFormed()) fail(path + ' must have a valid Unicode key');
    return;
  }
  if (type === 'bool') {
    if (key !== 'false' && key !== 'true') fail(path + ' must have a "false" or "true" key');
    return;
  }
  const [min, max] = ranges.get(type);
  const n = /^-?(?:0|[1-9]\d{0,19})$/.test(key) ? BigInt(key) : undefined;
  if (n === undefined || n < min || n > max) fail(path + ' must have an integer key in the ' + type + ' range');
  if (key === '-0' && Object.hasOwn(map, '0')) fail(path + ' must have distinct integer keys');
}

function forProtobuf(type, value, numbers, at = '', label = 'The event') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be a JSON object`);
  return Object.fromEntries(Object.entries(value).map(([name, v]) => {
    const field = Object.hasOwn(type.fields, name) ? type.fields[name] : fail(`The event has no such field: ${at}${name}. Fields: ${Object.keys(type.fields).join(', ')}`);
    const range = ranges.get(field.type);
    const floating = field.type === 'float' || field.type === 'double';
    const one = (x, key) => {
      const path = at + name + (field.map ? '[*]' : field.repeated ? `[${key}]` : '');
      if (field.map) checkMapKey(field.keyType, key, v, path);
      if (x === null && !field.map && !field.repeated && (range || floating || field.type === TIMESTAMP || field.type === 'bool' || field.type === 'string' || field.type === 'bytes')) return null;
      if (field.type === 'string') {
        if (typeof x !== 'string') fail(`${path} must be a string`);
        // The writer can silently replace an unpaired surrogate with U+FFFD.
        if (!x.isWellFormed()) fail(`${path} must be valid Unicode`);
        return x;
      }
      if (field.type === 'bool' && typeof x !== 'boolean') fail(`${path} must be a boolean`);
      if (field.type === 'bytes') return protobufBytes(x, path);
      if (floating) return floatingPoint(x, field.type, path);
      const raw = numbers?.get(field.map || field.repeated ? v : value)?.get(String(key)) ?? x;
      if (range) {
        const [min, max] = range;
        const wide = typeof max === 'bigint';
        if (wide && Number.isInteger(x) && !Number.isSafeInteger(x)) {
          fail(`${path} must be a quoted decimal string for ${field.type} values outside the safe integer range`);
        }
        const n = decimalInteger(raw);
        if (n === undefined || n < min || n > max) fail(`${path} must be an integer in the ${field.type} range (${min} to ${max})`);
        return wide ? String(n) : Number(n);
      }
      if (field.type === TIMESTAMP) return timestamp(x, path);
      const inner = field.resolve().resolvedType;
      if (inner instanceof protobuf.Enum) {
        if (x === null && !field.map && !field.repeated) return null;
        // fromObject drops unknown names or replaces them with the first enum value.
        const valid = typeof x === 'string' ? Object.hasOwn(inner.values, x) : decimalInteger(raw) !== undefined;
        if (!valid) fail(`${path} must be a declared enum name or an integer`);
      }
      return inner instanceof protobuf.Type ? forProtobuf(inner, x, numbers, path + '.', at + name) : x;
    };
    if (field.repeated && !Array.isArray(v)) fail(`${at}${name} must be an array`);
    if (field.map && (v === null || typeof v !== 'object' || Array.isArray(v))) fail(`${at}${name} must be a JSON object`);
    return [name, field.map ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, one(x, k)])) : field.repeated ? v.map(one) : one(v, name)];
  }));
}

/** 계약의 형식으로 만든 본문. 계약과 다른 값이면 알리고 멈춘다. */
export function encode(contract, value, numbers) {
  let body;
  if (contract.type === 'PROTOBUF') {
    const { root, package: name } = protobuf.parse(contract.content, { keepCase: true });
    root.addJSON(protobuf.common.get('google/protobuf/timestamp.proto').nested);
    const type = mainMessage(root, name), message = type.fromObject(forProtobuf(type, value, numbers?.literals)), wrong = type.verify(message);
    if (wrong) fail(`The event differs from the contract: ${wrong}`);
    // protobufjs passes map keys to the writer as strings. Both "true" and "false" are truthy.
    const writer = protobuf.Writer.create();
    const writeBool = writer.bool.bind(writer);
    writer.bool = (v) => writeBool(v === 'false' ? false : v);
    body = Buffer.from(type.encode(message, writer).finish());
  } else {
    if (numbers?.rounded) fail('Cannot send: unsupported JSON number precision in the event body');
    body = Buffer.from(JSON.stringify(value));
  }
  const problems = messageChecker(contract)(body);
  return problems.length ? fail(`The event ${problems.join('; ')}`) : body;
}

/** 순서를 정하는 필드의 값. 바인딩에는 orderId로 적고 Protobuf에는 order_id로 적은 필드도 찾는다. */
export const keyOf = (value, field) => value?.[Object.keys(value).find((name) => name === field || protobuf.util.camelCase(name) === field)];

/**
 * 이벤트 하나를 보내고 보낸 내용을 돌려준다. given이 없으면 계약의 예시를 보낸다.
 * 다른 서비스가 받는 Kafka에 거짓 이벤트를 보내지 않도록 이 컴퓨터의 Kafka에만 보낸다.
 */
export async function sendEvent(catalog, id, given, numbers) {
  if (isDeadLetter(id)) fail(`${id} keeps events that a service could not handle, so it has no contract. Send an event the service subscribes to`);
  const contract = catalog.byId.get(id) ?? unknownContract(id, [...catalog.topics.keys()]), topic = catalog.topics.get(id);
  if (!topic || !['JSON', 'PROTOBUF'].includes(contract.type)) fail(`${id} is not an event. Give the name of an event, such as ${[...catalog.topics.keys()].find((t) => catalog.byId.has(t))}`);
  const { brokers } = kafkaConfig(), far = brokers.filter((b) => !LOCAL.test(b.trim()));
  if (far.length) fail(`ojak send-event sends only to Kafka on this computer, so that no other service receives a made-up event. KAFKA_BROKERS is ${brokers.join(',')}`);
  const value = given === undefined
    ? topic.message?.examples?.find((e) => e.payload !== undefined)?.payload ?? exampleOf(eventSchema(contract))
    : given;
  const body = encode(contract, value, numbers);
  await withAdmin(async (admin) => {
    if (!(await admin.listTopics()).includes(id)) await admin.createTopics({ waitForLeaders: true, topics: [{ topic: id, numPartitions: topic.kafka.partitions, replicationFactor: 1 }] });
  });
  const event = { id: randomUUID(), key: String(keyOf(value, topic.key) ?? id), value }, producer = connect().producer({ allowAutoTopicCreation: false });
  await producer.connect();
  try {
    await producer.send({ topic: id, messages: [{ key: event.key, value: body, headers: { ce_id: event.id, ce_type: id, ce_source: contract.owner ?? topic.owner, ce_time: new Date().toISOString() } }] });
  } finally { await producer.disconnect(); }
  return { ...event, brokers };
}
