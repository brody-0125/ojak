import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// Set these before any registry or cache module is loaded in this test process.
const cache = mkdtempSync(join(tmpdir(), 'ojak-precision-'));
after(() => rmSync(cache, { recursive: true, force: true }));
Object.assign(process.env, {
  XDG_CACHE_HOME: cache, REGISTRY_GROUP: 'precision', REGISTRY_URL: 'http://127.0.0.1:1',
  KEYCLOAK_REALM_URL: 'http://127.0.0.1:2', OJAK_CLIENT_ID: 'fixture', OJAK_CLIENT_SECRET: 'fixture',
});

const schema = (number, artifactId = 'order.created.v1') => ({
  type: 'JSON', artifactId, owner: 'order', file: 'json-schema/' + artifactId + '.schema.json',
  contentType: 'application/json',
  content: '{"type":"object","properties":{"qty":{"type":"number","maximum":' + number + '}}}',
});
const bounds = [
  ['9007199254740993', '9007199254740992'], ['-9007199254740992', '-9007199254740993'],
  ['1.0000000000000001', '1'], ['1e-400', '0'], ['1e400', '1e401'], ['129', '128'], ['3.5', '3.25'],
];

test('JSON constraints retain their decimal value in comparisons and lock inputs', async () => {
  const { canonical, sameContent } = await import('../lib/specs.js');
  const digest = (c) => createHash('sha256').update(canonical(c)).digest('hex');
  for (const [a, b] of bounds) {
    assert.equal(sameContent(schema(a), schema(b)), false, a);
    assert.notEqual(digest(schema(a)), digest(schema(b)), a);
  }
  for (const [a, b] of [['7', '7.0'], ['0', '-0.0'], ['0.0001', '1e-4'],
    ['9007199254740993', '90071992547409930e-1'], ['1e-400', '10e-401']]) {
    assert.equal(canonical(schema(a)), canonical(schema(b)), a);
  }
  const ordinary = schema('3.25');
  assert.equal(canonical(ordinary), JSON.stringify(JSON.parse(ordinary.content), null, 2));
  assert.ok(sameContent(ordinary, { ...ordinary, content: canonical(ordinary) }));
  assert.ok(!sameContent(schema('"9007199254740993"'), schema('9007199254740993')));
  assert.ok(!sameContent(schema('"7.0"'), schema('"7"')));
  for (const type of ['GRAPHQL', 'OPENAPI', 'PROTOBUF']) {
    assert.ok(!sameContent({ ...schema('7'), type }, { ...schema('7.0'), type }));
  }
});

test('registry reads keep distinct bounds visible to dry runs and impact', async (t) => {
  const { impact } = await import('../lib/deployment/impact.js');
  const { fetchContract, registered, oneCommand } = await import('../lib/registry.js');
  let before, reads = 0;
  const dryRuns = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.includes('.well-known')) return Response.json({});
    if (pathname.endsWith('/token')) return Response.json({ access_token: 'fixture', expires_in: 600 });
    if (searchParams.get('dryRun') === 'true') {
      dryRuns.push(JSON.parse(options.body).content.content);
      return Response.json({});
    }
    assert.equal(options.method, 'GET');
    const artifact = { artifactId: before.artifactId, artifactType: 'JSON', labels: { owner: 'order' } };
    const version = { ...artifact, version: '1', globalId: 123, createdOn: '2026-01-01' };
    if (pathname.includes('/search/')) {
      const items = searchParams.get('groupId') === 'precision' ? [version] : [];
      return Response.json({ count: items.length, versions: items, artifacts: items });
    }
    if (pathname.endsWith('/branch=latest')) return Response.json(version);
    if (pathname.endsWith('/versions/disabled/content')) {
      return Response.json({ name: 'VersionNotFoundException' }, { status: 404 });
    }
    if (pathname.endsWith('/versions/disabled')) return Response.json({ state: 'DISABLED', contentId: 42 });
    if (pathname.endsWith('/content') || pathname.endsWith('/ids/contentIds/42')) {
      reads++;
      return new Response(before.content, { headers: { 'Content-Type': 'application/json' } });
    }
    return Response.json(artifact);
  });
  let index = 0;
  for (const [a, b] of [...bounds.flatMap(([x, y]) => [[x, y], [y, x]]), ['7', '7.0']]) {
    const id = 'order.event' + (++index) + '.v1';
    before = schema(a, id);
    const after = schema(b, id), changed = a !== '7';
    dryRuns.length = 0;
    const changes = await impact({ own: [after], contracts: [after], projects: [], draft: true }, 'dev');
    assert.deepEqual(changes.map((c) => c.id), changed ? [id] : [], a);
    assert.deepEqual(dryRuns, changed ? [after.content] : [], a);
  }

  before = schema('9007199254740993');
  const disabled = await fetchContract(before.artifactId, 'disabled');
  assert.match(disabled.content, /9007199254740993/);
  reads = 0;
  oneCommand();
  const fresh = await registered();
  assert.match(fresh.contracts[0].content, /9007199254740993/);
  assert.equal((await fetchContract(before.artifactId, '1')).content, fresh.contracts[0].content);
  oneCommand();
  assert.deepEqual(await registered(), fresh);
  assert.equal(reads, 1);
});
