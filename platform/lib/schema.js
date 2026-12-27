// ojak.yaml의 JSON Schema. 편집기가 이 파일로 자동 완성하고 틀린 값을 표시한다. 이름과 값의 목록은 ojak이 검사할 때 쓰는 것을 그대로 가져온다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { CALL, KEYS, SERVICE_NAME, USES } from './catalog.js';
import { PATH } from './contracts/fields.js';
import { ALGORITHMS, KINDS, SIGN } from './headers.js';
import { LANGUAGES } from './languages/index.js';
import { CLIENTS } from './orval.js';
import { policy } from './policy.js';

export const FILE = '.ojak/ojak.schema.json';
const text = (description, more) => ({ type: 'string', minLength: 1, description, ...more });
/** 비워 둔 값과 빈 목록은 쓰는 것이 없다는 뜻이다. */
const map = (additionalProperties, description) => ({ type: ['object', 'array', 'null'], maxItems: 0, additionalProperties, ...(description && { description }) });
const only = (names, properties) => ({ type: 'object', additionalProperties: false, properties: Object.fromEntries(names.map((name) => [name, properties[name] ?? {}])) });
const whole = (description, more) => ({ type: 'integer', minimum: 1, description, ...more });

export function schema({ http: { limits }, delivery: { attempts } } = policy) {
  const place = {
    output: text('Folder of the generated code, from the folder of ojak.yaml. For Kotlin and Java, a source folder such as infrastructure/src/main/kotlin'),
    package: text('Package of the generated code for Kotlin and Java. Under uses, also the crate name for Rust'),
    owned: text('File that sets addresses and authentication. ojak creates it once and never changes it'),
  };
  const call = {
    timeoutMs: whole('Total time limit including retries, in milliseconds', { maximum: limits.timeoutMs }),
    attemptMs: whole('Time limit of one attempt, in milliseconds', limits.attemptMs && { maximum: limits.attemptMs }),
    attempts: whole('Maximum number of tries', { maximum: limits.attempts }),
  };
  const fields = { description: 'Response fields that your code uses, or all', anyOf: [{ const: 'all' }, { type: 'array', minItems: 1, items: { type: 'string', pattern: PATH.source } }, { type: 'null' }] };
  const operations = { type: 'array', items: { type: 'string', minLength: 1 } };
  const apis = (value, description) => ({ description, anyOf: [operations, { type: 'null' }, { type: 'object', additionalProperties: value }] });
  const graphql = { description: 'Query files, as a path pattern from the root of the repository', anyOf: [{ type: 'string', minLength: 1 }, { type: 'array', items: { type: 'string', minLength: 1 } }] };
  const sign = only(SIGN, {
    account: text('Account to sign'), accountEnv: text('Environment variable that holds the account'), saltEnv: text('Environment variable that holds the salt'), saltFile: text('File that holds the salt'),
    saltEncoding: { enum: ['text', 'hex', 'base64'] }, algorithm: { enum: ALGORITHMS }, expiresInSeconds: whole('Lifetime of the token in seconds'), timeUnit: { enum: ['seconds', 'milliseconds'] },
    message: text('Text to sign, with {account}, {issuedAt}, {expiresAt} or {salt}'), token: text('Header value, with {signature}'), encoding: { enum: ['hex', 'base64', 'base64url'] }, claims: { type: 'object', description: 'Fixed claims of a JWT' },
  });
  const header = { ...only(KINDS, {
    env: text('Environment variable that holds the value'), file: text('File that holds the value'), value: text('Fixed value. Do not write secrets here'), sign, provider: text('Name of a function in your code that returns the value'),
  }), minProperties: 1, maxProperties: 1 };
  const properties = {
    service: text('Name of this service, as used in contract names', { pattern: SERVICE_NAME.source }),
    language: { enum: Object.keys(LANGUAGES), description: 'Language of the generated code' },
    client: { enum: Object.keys(CLIENTS), description: 'For browser apps in TypeScript: React Query hooks or fetch functions' },
    ...place,
    eventsOutput: text('Folder of the event code. Without it, the code goes under output'),
    eventsPackage: text('Package of the event code for Kotlin and Java, or its crate name for Rust'),
    configuration: { enum: ['create', 'none'], description: 'none generates only clients, without the file that sets addresses and authentication' },
    uses: map({ ...only(USES, { ...place, apis: apis({ anyOf: [...fields.anyOf, only(CALL, { fields, ...call })] }, 'APIs to call, with the fields you use or with call options'), graphql, headers: { ...map(header, 'Headers to add to every request to this service'), propertyNames: { minLength: 1 } } }) }, 'Services that this service calls'),
    events: map(fields, 'Fields used from each subscribed event. Subscriptions themselves are declared in AsyncAPI'),
    delivery: { type: ['object', 'null'], additionalProperties: false, description: 'Handling of subscribed events', properties: { attempts: { type: 'integer', minimum: attempts.min, maximum: attempts.max, description: `Tries before an event goes to the dead letter topic. ${attempts.default} when left out` } } },
    installed: { type: 'boolean', description: 'true for apps installed on devices, whose earlier versions stay in use' },
  };
  return {
    $schema: 'http://json-schema.org/draft-07/schema#', title: 'ojak.yaml', description: 'Services and events that a project uses, and where ojak generates their code',
    ...only(KEYS, properties), required: ['service'],
    allOf: [{ if: { required: ['client'] }, then: { properties: { language: { const: 'typescript' } }, required: ['language'] } }],
  };
}

const content = () => `${JSON.stringify(schema(), null, 2)}\n`;
/** ojak.yaml의 첫 줄. YAML 편집기가 이 주석에서 스키마의 위치를 읽는다. */
export const schemaLine = (root, dir) => `# yaml-language-server: $schema=${relative(dir, `${root}/${FILE}`)}`;
/** missing, current, old */
export function schemaState(root) {
  if (!existsSync(`${root}/${FILE}`)) return 'missing';
  return readFileSync(`${root}/${FILE}`, 'utf8').replaceAll('\r\n', '\n') === content() ? 'current' : 'old';
}
/** 파일을 바꿨으면 true */
export function writeSchema(root) {
  if (schemaState(root) === 'current') return false;
  mkdirSync(dirname(`${root}/${FILE}`), { recursive: true });
  writeFileSync(`${root}/${FILE}`, content());
  return true;
}
