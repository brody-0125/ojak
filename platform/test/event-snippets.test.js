// 이벤트를 보내고 받는 예시 코드가 이름이 같은 메시지, 문자열이 아닌 키, 밑줄이 든 키에서도 컴파일되는 모양인지 본다. 네트워크는 필요 없다.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { workspace } from './support.js';
import java from '../lib/languages/java.js';
import kotlin from '../lib/languages/kotlin.js';
import rust from '../lib/languages/rust.js';
import typescript, { erasable } from '../lib/languages/typescript.js';
import { lint } from '../lib/lint.js';
import { requestTopic } from '../lib/events/request.js';

let w;
before(() => { w = workspace(); });
after(() => w.remove());

const project = { name: 'order', dir: 'services/order', config: {}, events: {}, consumes: [], produces: [], apis: [] };
const proto = (version, type) => ({ id: `commerce.order.moved.v${version}`, name: `OrderMovedV${version}`, type: 'PROTOBUF', key: 'order_id', content: `syntax = "proto3";\npackage commerce.order.v${version};\noption java_package = "commerce.order.v${version}";\nmessage OrderMoved {\n  ${type} order_id = 1;\n}\n` });
const made = (lang, kind, topics) => lang[kind](project, { topics, first: true, connected: false, events: 'generated/events', root: w.root, base: project.dir });

test('버전만 다른 Protobuf 메시지는 이름이 같으므로 import하지 않고 패키지까지 적는다', () => {
  for (const lang of [java, kotlin]) for (const kind of ['send', 'receive']) {
    const text = made(lang, kind, [proto(1, 'string'), proto(2, 'string')]);
    assert.doesNotMatch(text, /import .*OrderMoved/);
    for (const v of [1, 2]) assert.ok(text.includes(`commerce.order.v${v}.OrderMoved`), text);
    assert.match(made(lang, kind, [proto(1, 'string')]), /import commerce\.order\.v1\.OrderMoved/);
  }
});
test('문자열이 아닌 키는 문자열로 바꿔 보내고, 문자열은 그대로 보낸다', () => {
  for (const [lang, number, text] of [[java, 'String.valueOf(event.getOrderId())', 'event.getOrderId()'], [kotlin, 'event.orderId.toString()', 'event.orderId'], [typescript, 'String(event.orderId)', 'event.orderId'], [rust, '&event.order_id.to_string()', '&event.order_id']]) {
    assert.ok(made(lang, 'send', [proto(1, 'int64')]).includes(` ${number},`), number);
    assert.ok(made(lang, 'send', [proto(1, 'string')]).includes(` ${text},`), text);
  }
});
test('Protobuf만 받는 서비스의 예시에는 쓰지 않는 ObjectMapper가 없다', () => {
  for (const lang of [java, kotlin]) assert.doesNotMatch(made(lang, 'receive', [proto(1, 'string')]), /ObjectMapper/);
});
test('밑줄이 든 메시지 키로 신청한 토픽이 규칙 검사를 통과하고, 본문에 없는 키는 알린다', async () => {
  for (const format of ['json', 'protobuf']) requestTopic(w.root, `commerce.order.probe-${format}.v1`, 'order', { format, key: 'order_id', purpose: '시험' });
  assert.deepEqual(await lint(w.catalog()), []);
  w.edit('specs/asyncapi/order.yaml', 'description: order_id', 'description: order_no');
  assert.match((await lint(w.catalog()))[0].message, /The message key order_no is not in the body/);
});
test('본문을 allOf로 나누어 적은 이벤트에서도 메시지 키를 찾는다', async () => {
  const file = 'specs/json-schema/order.confirmed.v1.schema.json', original = readFileSync(`${w.root}/${file}`, 'utf8'), { type, required, properties, ...rest } = JSON.parse(original);
  const split = { ...rest, type, allOf: [{ type, required, properties: { ...properties, orderId: { type: 'integer' } } }, { type, properties: { note: { type: 'string' } } }] };
  writeFileSync(`${w.root}/${file}`, JSON.stringify(split));
  try { assert.deepEqual((await lint(w.catalog())).filter((p) => p.rule === 'delivery' && p.message.includes('orderId')), []); } finally { writeFileSync(`${w.root}/${file}`, original); }
  assert.ok(made(java, 'send', [{ id: 'commerce.order.confirmed.v1', name: 'OrderConfirmed', type: 'JSON', key: 'orderId', content: JSON.stringify(split) }]).includes('String.valueOf(event.getOrderId())'));
});

test('Node에서 이벤트를 받는 예시는 끝낼 때 소비자 그룹에서 나간다', () => {
  assert.match(made(typescript, 'receive', [proto(1, 'string')]), /for \(const signal of \['SIGINT', 'SIGTERM'\] as const\) process\.once\(signal, \(\) => void kafka\.close\(\)/);
});

test('TypeScript: 생성자의 인자에 적은 필드를 따로 적어 타입만 지워도 실행된다', () => {
  const source = `class Base {
    constructor(protected configuration: Configuration = DefaultConfig) {
        this.middleware = configuration.middleware;
    }
}
class Failed extends Error {
    constructor(public readonly response: Response, private pick: (a: Map<string, number>, b: any) => void = (a, b) => {}, msg?: string) {
        super(msg);

        this.fix();
    }
}
class Plain {
    constructor(url: string) {}
}
`;
  assert.equal(erasable(source), `class Base {
    protected configuration: Configuration;
    constructor(configuration: Configuration = DefaultConfig) {
        this.configuration = configuration;
        this.middleware = configuration.middleware;
    }
}
class Failed extends Error {
    public readonly response: Response;
    private pick: (a: Map<string, number>, b: any) => void;
    constructor(response: Response, pick: (a: Map<string, number>, b: any) => void = (a, b) => {}, msg?: string) {
        super(msg);
        this.response = response;
        this.pick = pick;

        this.fix();
    }
}
class Plain {
    constructor(url: string) {}
}
`);
});
