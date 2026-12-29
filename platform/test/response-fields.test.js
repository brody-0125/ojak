import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import './support.js';
import { pointed, target } from '../lib/contracts/openapi.js';
import { subset } from '../lib/generation/codegen.js';
import { generateOrval } from '../lib/orval.js';

const schema = { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } };
const example = { id: 'a', name: 'A' };
function fixture(mode = 'response', reverse = false) {
  const response = { description: 'OK', headers: { 'X-Count': { schema: { type: 'integer' } } }, content: {
    'application/json': { schema: mode === 'schema' ? { $ref: '#/components/schemas/Shared' } : structuredClone(schema), example },
    'text/plain': { schema: { type: 'string' }, example: 'ok' },
  } };
  const entry = () => mode === 'response' ? { $ref: '#/components/responses/Shared' } : structuredClone(response);
  const operations = [['/a', { get: { operationId: 'getA', responses: { 200: entry(), 201: entry() } } }],
    ['/b', { get: { operationId: 'getB', responses: { 200: entry(), 201: entry() } } }]];
  return { openapi: '3.1.0', info: { title: 'Example', version: '1.0.0' },
    paths: Object.fromEntries(reverse ? operations.reverse() : operations),
    components: mode === 'response' ? { responses: { Shared: response } } : mode === 'schema' ? { schemas: { Shared: schema } } : {} };
}

function check(mode, reverse, second) {
  const spec = fixture(mode, reverse), before = structuredClone(spec);
  const doc = subset(spec, ['getA', 'getB'], { getA: ['id'], getB: second });
  for (const [path, wanted, full] of [['/a', ['id'], false], ['/b', second === 'all' ? ['id', 'name'] : ['name'], second === 'all']]) {
    for (const status of [200, 201]) {
      const response = target(doc.paths[path].get.responses[status], doc);
      const media = response.content['application/json'];
      assert.deepEqual(Object.keys(target(media.schema, doc).properties), wanted);
      assert.deepEqual(media.example, full ? example : undefined);
      assert.deepEqual(response.headers, { 'X-Count': { schema: { type: 'integer' } } });
      assert.equal(response.description, 'OK');
      assert.deepEqual(response.content['text/plain'], { schema: { type: 'string' }, example: 'ok' });
    }
  }
  assert.deepEqual(spec, before);
  if (mode === 'response' && second === 'all')
    assert.deepEqual(pointed(doc, '#/components/responses/Shared'), before.components.responses.Shared);
  return doc;
}

for (const reverse of [false, true])
  for (const second of ['all', ['name']])
    test(`Shared response projections are independent (reverse=${reverse}, B=${second})`, () => check('response', reverse, second));

for (const mode of ['inline', 'schema'])
  test(`Independent ${mode} response projection remains unchanged`, () => check(mode, false, 'all'));

test('A projected response keeps its reference description override', () => {
  const spec = fixture();
  spec.paths['/a'].get.responses[200].description = 'A only';
  const doc = subset(spec, ['getA', 'getB'], { getA: ['id'], getB: 'all' });
  assert.equal(target(doc.paths['/a'].get.responses[200], doc).description, 'A only');
  assert.equal(target(doc.paths['/b'].get.responses[200], doc).description, 'OK');
});

test('Generated fetch consumer retains each operation response type', async () => {
  const doc = subset(fixture(), ['getA', 'getB'], { getA: ['id'], getB: 'all' });
  // Use a single JSON media type and status for the generator test. The tests above
  // independently exercise multiple statuses and media in the projected specification.
  for (const methods of Object.values(doc.paths)) delete methods.get.responses[201];
  for (const response of Object.values(doc.components.responses ?? {})) delete response.content['text/plain'];
  for (const methods of Object.values(doc.paths)) {
    const response = target(methods.get.responses[200], doc);
    delete response.content['text/plain']; delete response.headers;
  }
  const app = mkdtempSync(join(tmpdir(), 'ojak-response-fields-')), out = join(app, 'src/api/example');
  try {
    mkdirSync(out, { recursive: true });
    // The consumer owns its HTTP mutator; this fixture checks generated types,
    // not the default mutator's browser API compatibility.
    writeFileSync(join(app, 'src/api/http.ts'), 'export async function http<T>(path: string, init: RequestInit = {}): Promise<T> { throw new Error("Type-only fixture"); }\n');
    await generateOrval([{ p: { name: 'response-example', config: { client: 'fetch' }, output: 'src/api' },
      apis: [{ service: 'example', doc, out }], app, base: app }]);
    const probe = join(app, 'probe.ts');
    writeFileSync(probe, `import { getA, getB } from './src/api/example/index.ts';
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type A = Assert<Equal<keyof Awaited<ReturnType<typeof getA>>, 'id'>>;
type B = Assert<Equal<keyof Awaited<ReturnType<typeof getB>>, 'id' | 'name'>>;
`);
    execFileSync(new URL('../node_modules/.bin/tsc', import.meta.url).pathname,
      ['--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'Bundler', '--allowImportingTsExtensions', probe],
      { cwd: app, stdio: 'pipe', encoding: 'utf8' });
  } finally { rmSync(app, { recursive: true, force: true }); }
});
