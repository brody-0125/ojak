// Exercise the public commands over real HTTP and MCP stdio, without shared state or Docker.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { parse as parseYaml } from 'yaml';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { buildSchema, parse, validate, validateSchema } from 'graphql';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const cli = process.env.OJAK_TEST_CLI ?? fileURLToPath(new URL('../ojak.js', import.meta.url));
const commerce = fileURLToPath(new URL('../../examples/commerce/', import.meta.url));

async function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'ojak-local-'));
  const calls = [];
  const state = { result: { items: [] }, artifacts: { count: 0, artifacts: [] } };
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const json = (body, code = 200) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    calls.push([req.method, url.pathname]);
    if (url.pathname === '/api/v1/availability') return json(state.result);
    if (state.mockRequests && url.pathname.startsWith('/rest/Fixture/1.0.0/')) {
      state.mockRequests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), idHeader: req.headers.id, prefer: req.headers.prefer });
      if (req.headers.prefer === 'code=404') {
        res.setHeader('preference-applied', 'code=404');
        return json({ selected: 404 }, 404);
      }
      return json({ selected: 200 });
    }
    if (url.pathname.endsWith('/.well-known/openid-configuration')) return json({});
    if (url.pathname.endsWith('/protocol/openid-connect/token')) return json({ access_token: 'local-fixture', expires_in: 300 });
    if (state.unavailable) return res.writeHead(500, { 'content-type': 'text/html' }).end('<html>io.apicurio.registry.SecretStackTrace</html>');
    if (state.mockProposal && url.pathname.includes('/groups/local-tests-proposals/artifacts/')) {
      const { id, type, content } = state.mockProposal;
      if (url.pathname.endsWith(`/artifacts/${id}`)) return json({ artifactType: type, labels: { owner: 'mockfixture' } });
      if (url.pathname.endsWith(`/artifacts/${id}/versions/proposal-fixture.1/content`)) return json(content);
    }
    if (state.mockCatalog && url.pathname.endsWith('/artifacts/mockfixture-openapi/versions/branch=latest')) return json({ name: 'ArtifactNotFoundException' }, 404);
    if (state.record && url.pathname.endsWith('/artifacts/prod.consumer/versions/branch=latest/content')) return json(state.record);
    for (const [service, record] of Object.entries(state.records ?? {})) {
      if (url.pathname.endsWith('/artifacts/prod.' + service + '/versions/branch=latest/content')) return json(record);
    }
    if (state.event && url.pathname.includes('/artifacts/commerce.member.withdrawn.v1')) {
      if (url.pathname.endsWith('/versions/branch=latest')) return json({ version: '1' });
      if (url.pathname.endsWith('/versions/1/content')) return json(state.event);
      if (url.pathname.endsWith('/commerce.member.withdrawn.v1')) return json({ artifactType: 'JSON', labels: { owner: 'member' } });
    }
    if (state.protoImpact) {
      const { id, content } = state.protoImpact;
      if (url.searchParams.get('groupId') === 'local-tests') {
        if (url.pathname.endsWith('/search/artifacts')) return json({ artifacts: [{ artifactId: id, artifactType: 'PROTOBUF', labels: { owner: 'mockfixture' } }], count: 1 });
        if (url.pathname.endsWith('/search/versions')) return json({ versions: [{ artifactId: id, version: '1', globalId: 1, state: 'ENABLED', createdOn: '2026-01-01T00:00:00Z' }], count: 1 });
      }
      if (url.pathname.endsWith('/artifacts/' + id + '/versions/branch=latest/content')) return res.writeHead(200, { 'content-type': 'text/plain' }).end(content);
      if (url.pathname.endsWith('/artifacts/' + id)) return json({ artifactType: 'PROTOBUF', labels: { owner: 'mockfixture' } });
      if (url.pathname.endsWith('/artifacts/' + id + '/versions/branch=latest')) return json({ version: '1' });
      if (url.pathname.endsWith('/artifacts/' + id + '/versions/1/content')) return res.writeHead(200, { 'content-type': 'text/plain' }).end(content);
      if (req.method === 'POST' && url.searchParams.get('dryRun') === 'true' && url.pathname.endsWith('/artifacts/' + id + '/versions')) return json({ version: '2' });
    }
    if (state.graphqlImpact && url.pathname.endsWith('/artifacts/example-graphql/versions/branch=latest')) return state.graphqlImpact.published ? json({ version: '1' }) : json({ name: 'ArtifactNotFoundException' }, 404);
    if (state.graphqlImpact && url.pathname.endsWith('/artifacts/example-graphql/versions/branch=latest/content')) return res.writeHead(200, { 'content-type': 'text/plain' }).end(state.graphql);
    if (state.graphqlImpact && req.method === 'POST' && url.searchParams.get('dryRun') === 'true' && (url.pathname.endsWith('/artifacts/example-graphql/versions') || url.pathname.endsWith('/groups/local-tests/artifacts'))) return json({ version: '2' });
    if (state.graphql && url.pathname.endsWith('/artifacts/example-graphql')) return json({ artifactType: 'GRAPHQL', labels: { owner: 'example' } });
    if (state.graphql && url.pathname.endsWith('/artifacts/example-graphql/versions/1/content')) return res.writeHead(200, { 'content-type': 'text/plain' }).end(state.graphql);
    if (state.contract && url.pathname.endsWith('/artifacts/provider-openapi')) return json({ artifactType: 'OPENAPI', labels: { owner: 'provider' } });
    if (state.contract && url.pathname.endsWith('/artifacts/provider-openapi/versions/1/content')) return json(state.contract);
    if (state.meaningAfter && url.pathname.endsWith('/artifacts/provider-openapi/versions/2/content')) return json(state.meaningAfter);
    if (state.meaningAfter && url.pathname.endsWith('/artifacts/provider-openapi/versions/branch=latest')) return json({ version: '1' });
    if (state.meaningAfter && req.method === 'POST' && url.searchParams.get('dryRun') === 'true' && url.pathname.endsWith('/artifacts/provider-openapi/versions')) return json({ version: '2' });
    if (url.pathname.endsWith('/search/versions')) {
      if (state.exactVersionLookup && req.method === 'POST') return json({ versions: [], count: 0 });
      if (state.mockProposal && url.searchParams.get('groupId') === 'local-tests-proposals') return json({
        versions: [{ artifactId: state.mockProposal.id, version: 'proposal-fixture.1', globalId: 1, labels: { proposal: 'fixture' } }], count: 1,
      });
      if (state.graphqlImpact && url.searchParams.get('groupId') === 'local-tests') return json(state.graphqlImpact.published ? { versions: [{ artifactId: 'example-graphql', version: '1', globalId: 1, state: 'ENABLED', createdOn: '2026-01-01T00:00:00Z' }], count: 1 } : { versions: [], count: 0 });
      if (state.publishedContract && url.searchParams.get('groupId') === 'local-tests') return json({ versions: [{ artifactId: 'provider-openapi', version: '1', globalId: 1, state: 'ENABLED', createdOn: '2026-01-01T00:00:00Z' }], count: 1 });
      return json({ versions: [], count: 0 });
    }
    if (url.pathname.endsWith('/search/artifacts')) {
      if (state.graphqlImpact && url.searchParams.get('groupId') === 'local-tests') return json(state.graphqlImpact.published ? { artifacts: [{ artifactId: 'example-graphql', artifactType: 'GRAPHQL', labels: { owner: 'example' } }], count: 1 } : { artifacts: [], count: 0 });
      if (state.publishedContract && url.searchParams.get('groupId') === 'local-tests') return json({ artifacts: [{ artifactId: 'provider-openapi', artifactType: 'OPENAPI', labels: { owner: 'provider' } }], count: 1 });
      return json(url.searchParams.has('labels') ? state.artifacts : { artifacts: [], count: 0 });
    }
    return json({ error: 'unexpected request' }, 400);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); server.closeAllConnections(); rmSync(home, { recursive: true, force: true }); });
  const address = 'http://127.0.0.1:' + server.address().port;
  const env = {
    PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home,
    REGISTRY_URL: address, KEYCLOAK_REALM_URL: address + '/realms/test',
    OJAK_CLIENT_ID: 'fixture', OJAK_CLIENT_SECRET: 'temp-fixture', REGISTRY_GROUP: 'local-tests',
  };
  const runWithEnv = (cwd, overrides, ...args) => new Promise((resolve, reject) => {
    execFile(process.execPath, [cli, ...args], { cwd, env: { ...env, ...overrides }, timeout: 20000 }, (err, out, stderr) => {
      if (err && !Number.isInteger(err.code)) return reject(err);
      resolve({ code: err?.code ?? 0, out, stderr });
    });
  });
  const run = (cwd, ...args) => runWithEnv(cwd, {}, ...args);
  return { run, runWithEnv, home, env, calls, state, address };
}

for (const [queryRoot, mutationRoot] of [['Query', 'Mutation'], ['CatalogQuery', 'CatalogMutation']]) {
  test(`GraphQL contract inspection distinguishes root names (${queryRoot}, ${mutationRoot})`, async (t) => {
    const { run, state, env, calls } = await fixture(t);
    state.graphql = `schema { query: ${queryRoot}, mutation: ${mutationRoot} }
` +
      `type ${queryRoot} { status: String, queryOnly: Int }
` +
      `type ${mutationRoot} { status: Boolean, mutateOnly: Boolean }`;
    assert.deepEqual(validateSchema(buildSchema(state.graphql)), []);
    const client = new Client({ name: 'graphql-root-inspection', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: commerce, env }));
    t.after(() => client.close());
    const show = (operation) => run(commerce, 'show', 'example-graphql', operation, '--version', '1', '--json');
    const get = (operation) => client.callTool({ name: 'get_contract', arguments: { id: 'example-graphql', operation, version: '1' } });
    const ambiguous = await show('status'), mcpError = await get('status');
    assert.equal(ambiguous.code, 2, JSON.stringify(ambiguous));
    assert.equal(ambiguous.out, '');
    assert.equal(mcpError.isError, true, JSON.stringify(mcpError));
    assert.equal(mcpError._meta['ojak/code'], 'INVALID_INPUT');
    for (const choice of [`${queryRoot}.status`, `${mutationRoot}.status`]) {
      assert.ok(ambiguous.stderr.includes(choice), ambiguous.stderr);
      assert.ok(mcpError.content[0].text.includes(choice), mcpError.content[0].text);
    }
    for (const [operation, root, field, type] of [
      [`${queryRoot}.status`, queryRoot, 'status', 'String'],
      [`${mutationRoot}.status`, mutationRoot, 'status', 'Boolean'],
      ['queryOnly', queryRoot, 'queryOnly', 'Int'],
      ['mutateOnly', mutationRoot, 'mutateOnly', 'Boolean'],
      [`${queryRoot}.queryOnly`, queryRoot, 'queryOnly', 'Int'],
    ]) {
      const result = await show(operation);
      assert.equal(result.code, 0, result.stderr);
      const report = JSON.parse(result.out), mcpResult = await get(operation);
      assert.equal(mcpResult.isError ?? false, false, JSON.stringify(mcpResult));
      assert.deepEqual(mcpResult.structuredContent, report);
      assert.deepEqual(report.operations.map((x) => x.address), [`${root}.${field}: ${type}`]);
      assert.equal(report.content, `type ${root} {\n  ${field}: ${type}\n}`);
    }
    assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')));
  });
}

test('contract-test --local checks the actual inventory response and rejects invalid JSON shapes', async (t) => {
  const { run, address, state, calls } = await fixture(t);
  const check = (op) => run(commerce, 'contract-test', 'inventory', '--local', '--endpoint', address + '/api/v1', '--operations', op);
  const good = await check('getAvailability');
  assert.equal(good.code, 0, good.stderr);
  assert.match(good.out, /PASSED getAvailability/);
  state.result = { items: 'not an array' };
  const bad = await check('getAvailability');
  assert.equal(bad.code, 1, bad.out + bad.stderr);
  assert.match(bad.out + bad.stderr, /items/);
  const typo = await check('getAvailabilityTypo');
  assert.equal(typo.code, 2);
  assert.match(typo.stderr, /getAvailabilityTypo/);
  assert.deepEqual(calls, [['GET', '/api/v1/availability'], ['GET', '/api/v1/availability']]);
});

test('CLI and MCP agree on empty deployment coverage and fail on invalid registry pages', async (t) => {
  const { run, home, env, calls, state } = await fixture(t);
  mkdirSync(join(home, 'specs'));
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: wishlist\nlanguage: typescript\noutput: src\n');
  const check = () => run(home, 'can-i-deploy', 'wishlist', '--env', 'prod', '--json');
  const client = new Client({ name: 'local-integration', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  const request = () => client.callTool({ name: 'can_i_deploy', arguments: { service: 'wishlist', env: 'prod' } });
  const empty = await check();
  assert.equal(empty.code, 0, empty.stderr);
  const report = JSON.parse(empty.out);
  assert.equal(report.verdict, 'NO_COMPARISONS');
  assert.equal(report.checked, 0);
  assert.equal(report.allowed, true);
  const mcp = await request();
  assert.deepEqual(mcp.structuredContent, report, JSON.stringify(mcp.content));
  assert.ok(calls.some(([, path]) => path.endsWith('/search/artifacts')));
  for (const invalid of [{}, { artifacts: [], count: 1 }, { artifacts: [{ artifactId: 'dev.wishlist' }], count: 1 }]) {
    state.artifacts = invalid;
    const failed = await check();
    assert.equal(failed.code, 2, JSON.stringify(failed));
    assert.equal(failed.out, '');
    assert.doesNotMatch(failed.stderr, /TypeError|\n +at /);
    const error = await request();
    assert.equal(error.isError, true);
    assert.equal(error._meta['ojak/code'], 'UPSTREAM_ERROR');
  }
  state.artifacts = { artifacts: [], count: 0 };
  assert.deepEqual((await request()).structuredContent, report);
});

test('missing provider records block production but remain report-only in staging', async (t) => {
  const { run } = await fixture(t);
  for (const [env, code] of [['prod', 1], ['staging', 0]]) {
    const r = await run(commerce, 'can-i-deploy', 'inventory', '--env', env, '--json');
    assert.equal(r.code, code, r.out + r.stderr);
    const report = JSON.parse(r.out);
    assert.equal(report.verdict, 'UNKNOWN');
    assert.equal(report.safe, false);
    assert.equal(report.allowed, code === 0);
    assert.ok(report.contracts.length > 0);
  }
});

test('check and update explain missing configuration locally and allow empty CI projects', async (t) => {
  const { run, home, env } = await fixture(t);
  mkdirSync(join(home, '.git'));
  for (const command of ['check', 'update']) {
    env.CI = '';
    const local = await run(home, command);
    assert.equal(local.code, 2, local.stderr);
    assert.match(local.stderr, /ojak init/);
    env.CI = 'true';
    const ci = await run(home, command);
    assert.equal(ci.code, 0, ci.stderr);
  }
});

test('check warns about retained events without prescribing a fixed wait', async (t) => {
  const { run, home, state } = await fixture(t);
  for (const dir of ['platform', 'specs/asyncapi', 'specs/json-schema']) mkdirSync(join(home, dir), { recursive: true });
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  const source = 'specs/asyncapi/member.yaml', file = 'specs/json-schema/member.withdrawn.v1.schema.json';
  const doc = parseYaml(readFileSync(join(commerce, source), 'utf8'));
  doc.channels = { memberWithdrawn: doc.channels.memberWithdrawn };
  doc.operations = { publishMemberWithdrawn: doc.operations.publishMemberWithdrawn };
  doc.components.messages = { MemberWithdrawn: doc.components.messages.MemberWithdrawn };
  state.event = JSON.parse(readFileSync(join(commerce, file), 'utf8'));
  const schema = structuredClone(state.event);
  schema.properties.channel = { type: 'string' };
  schema.required.push('channel');
  writeFileSync(join(home, file), JSON.stringify(schema));
  for (const policy of [['compact'], ['delete'], ['compact', 'delete'], undefined]) for (const ms of [0, 259200000]) {
    doc.channels.memberWithdrawn.bindings.kafka.topicConfiguration = { 'cleanup.policy': policy, 'retention.ms': ms };
    writeFileSync(join(home, source), JSON.stringify(doc));
    const result = await run(home, 'check');
    assert.equal(result.code, 0, result.stderr + result.out);
    assert.match(result.out, /WARNING commerce\.member\.withdrawn\.v1: required field added: channel/);
    assert.match(result.out, /optional/);
    assert.match(result.out, /every publisher/);
    assert.match(result.out, /read all retained messages with the new schema/);
    assert.match(result.out, /last value for a key/);
    assert.doesNotMatch(result.out, /days must pass/);
  }
  schema.required.pop();
  for (const control of [schema, state.event]) {
    writeFileSync(join(home, file), JSON.stringify(control));
    const result = await run(home, 'check');
    assert.equal(result.code, 0, result.stderr + result.out);
    assert.doesNotMatch(result.out, /required field added/);
  }
  state.unavailable = true;
  const failure = await run(home, 'check');
  assert.notEqual(failure.code, 0);
  assert.match(failure.stderr, /500/);
});

test('registry failures only include the upstream HTML body in debug mode', async (t) => {
  const { run, home, env, state } = await fixture(t);
  mkdirSync(join(home, '.git'));
  state.unavailable = true;
  const result = await run(home, 'search', 'x');
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /500.*registry could not process the request/);
  assert.doesNotMatch(result.out + result.stderr, /apicurio|SecretStackTrace/);
  env.OJAK_DEBUG = '1';
  const debug = await run(home, 'search', 'x');
  assert.equal(debug.code, 2);
  assert.match(debug.out + debug.stderr, /SecretStackTrace/);
});

test('CLI and MCP allow parameter media type case changes but block incompatible schemas', async (t) => {
  const { run, home, env, state } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  const api = (media, type) => ({
    openapi: '3.1.1', info: { title: 'Fixture', version: '1.0.0' },
    paths: { '/x': { get: { operationId: 'x', responses: { 204: { description: 'No content' } },
      parameters: [{ in: 'query', name: 'q', required: true, content: { [media]: { schema: { type } } } }] } } },
  });
  state.contract = api('application/json', 'string');
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  state.record = { service: 'consumer', env: 'prod', running: [
    { service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'provider-openapi': '1' }, provides: {},
      uses: { apis: [{ id: 'provider-openapi', operations: ['x'] }], events: {}, queries: [] } },
  ] };
  const client = new Client({ name: 'parameter-content-integration', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  for (const [type, verdict, allowed] of [['string', 'COMPATIBLE', true], ['integer', 'INCOMPATIBLE', false]]) {
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(api('Application/JSON', type)));
    const cliResult = await run(home, 'can-i-deploy', 'provider', '--env', 'prod', '--json');
    const mcpResult = await client.callTool({ name: 'can_i_deploy', arguments: { service: 'provider', env: 'prod' } });
    const report = JSON.parse(cliResult.out);
    assert.equal(report.checked, 1);
    assert.deepEqual(mcpResult.structuredContent, report, JSON.stringify(mcpResult.content));
    assert.deepEqual([report.verdict, report.allowed, cliResult.code], [verdict, allowed, allowed ? 0 : 1]);
    if (!allowed) assert.deepEqual(report.contracts[0].problems.map(p => [p.level, p.path]), [['block', 'x q']]);
  }
});

test('CLI and MCP compare the deployed consumer against fractional integer bounds', async (t) => {
  const { run, home, env, state } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  const api = (schema) => ({
    openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' },
    paths: { '/x': { post: { operationId: 'x', requestBody: { required: true, content: { 'application/json': { schema } } }, responses: { 204: { description: 'No content' } } } } },
  });
  const old = api({ type: 'integer', exclusiveMaximum: 2.5 });
  state.contract = old;
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  state.record = { service: 'consumer', env: 'prod', running: [
    { service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'provider-openapi': '1' }, provides: {},
      uses: { apis: [{ id: 'provider-openapi', operations: ['x'] }], events: {}, queries: [] } },
  ] };
  const client = new Client({ name: 'integer-bounds-integration', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  for (const [maximum, verdict, allowed] of [[1.8, 'INCOMPATIBLE', false], [2, 'COMPATIBLE', true]]) {
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(api({ type: 'integer', maximum })));
    const cliResult = await run(home, 'can-i-deploy', 'provider', '--env', 'prod', '--json');
    const mcpResult = await client.callTool({ name: 'can_i_deploy', arguments: { service: 'provider', env: 'prod' } });
    const report = JSON.parse(cliResult.out);
    assert.equal(report.checked, 1);
    assert.deepEqual(mcpResult.structuredContent, report, JSON.stringify(mcpResult.content));
    assert.deepEqual([report.verdict, report.allowed, cliResult.code], [verdict, allowed, allowed ? 0 : 1]);
    if (!allowed) assert.deepEqual(report.contracts.map(({ id, service, problems }) => [id, service, problems.map(({ path, level }) => [path, level])]), [['provider-openapi', 'consumer', [['x request', 'block']]]]);
    else assert.deepEqual(report.contracts, []);
  }
});

test('CLI and MCP check oneOf against a recorded consumer, including split coverage', async (t) => {
  const { run, home, env, state } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  const api = (schema) => ({
    openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' },
    paths: { '/x': { post: { operationId: 'x', requestBody: { required: true, content: { 'application/json': { schema } } }, responses: { 204: { description: 'No content' } } } } },
  });
  const choice = (...values) => ({ type: 'string', enum: values });
  state.contract = api(choice('A', 'B'));
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  state.record = { service: 'consumer', env: 'prod', running: [
    { service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'provider-openapi': '1' }, provides: {},
      uses: { apis: [{ id: 'provider-openapi', operations: ['x'] }], events: {}, queries: [] } },
  ] };
  const client = new Client({ name: 'oneof-integration', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  for (const [schema, verdict, allowed] of [
    [{ oneOf: [choice('A', 'C'), choice('B', 'C')] }, 'COMPATIBLE', true],
    [{ oneOf: [choice('A', 'B'), choice('B', 'C')] }, 'INCOMPATIBLE', false],
  ]) {
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(api(schema)));
    const cliResult = await run(home, 'can-i-deploy', 'provider', '--env', 'prod', '--json');
    const mcpResult = await client.callTool({ name: 'can_i_deploy', arguments: { service: 'provider', env: 'prod' } });
    const report = JSON.parse(cliResult.out);
    assert.equal(report.checked, 1);
    assert.deepEqual(mcpResult.structuredContent, report, JSON.stringify(mcpResult.content));
    assert.deepEqual([report.verdict, report.allowed, cliResult.code], [verdict, allowed, allowed ? 0 : 1]);
    if (!allowed) assert.deepEqual(report.contracts.map(({ id, service, problems }) => [id, service, problems.map(({ path, level }) => [path, level])]), [['provider-openapi', 'consumer', [['x request', 'block']]]]);
    else assert.deepEqual(report.contracts, []);
  }
});

test('CLI and MCP preserve adjacent OpenAPI 3.1 request reference constraints', async (t) => {
  const { run, home, env, state } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  const api = (schema, maximum) => ({
    openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' },
    components: { schemas: { Base: { type: 'integer', maximum } } },
    paths: { '/x': { post: { operationId: 'x', requestBody: { required: true, content: { 'application/json': { schema } } }, responses: { 204: { description: 'No content' } } } } },
  });
  state.contract = api({ type: 'integer', maximum: 5 }, 5);
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  state.record = { service: 'consumer', env: 'prod', running: [
    { service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'provider-openapi': '1' }, provides: {},
      uses: { apis: [{ id: 'provider-openapi', operations: ['x'] }], events: {}, queries: [] } },
  ] };
  const client = new Client({ name: 'reference-integration', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  for (const [maximum, verdict, allowed] of [[3, 'INCOMPATIBLE', false], [5, 'COMPATIBLE', true]]) {
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(api({ $ref: '#/components/schemas/Base', maximum: 5 }, maximum)));
    const cliResult = await run(home, 'can-i-deploy', 'provider', '--env', 'prod', '--json');
    const mcpResult = await client.callTool({ name: 'can_i_deploy', arguments: { service: 'provider', env: 'prod' } });
    const report = JSON.parse(cliResult.out);
    assert.equal(report.checked, 1);
    assert.deepEqual(mcpResult.structuredContent, report, JSON.stringify(mcpResult.content));
    assert.deepEqual([report.verdict, report.allowed, cliResult.code], [verdict, allowed, allowed ? 0 : 1]);
    if (!allowed) assert.deepEqual(report.contracts.map(({ id, service, problems }) => [id, service, problems.map(({ path, level }) => [path, level])]), [['provider-openapi', 'consumer', [['x request', 'block']]]]);
    else assert.deepEqual(report.contracts, []);
  }
});

test('CLI and MCP retain changed unsupported assertions alongside structural request findings', async (t) => {
  const { run, home, env, state } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  const api = (maximum, assertion = {}, moved = false) => ({
    openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' }, paths: { '/x': { post: {
      operationId: 'x', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: {
        bound: { type: 'integer', maximum }, value: { type: 'string', enum: ['A', 'B'], ...assertion },
        'a.b': { type: 'string', ...(!moved && { not: { const: 'B' } }) },
        a: { type: 'object', properties: { b: { type: 'string', ...(moved && { not: { const: 'B' } }) } } },
      } } } } }, responses: { 204: { description: 'No content' } },
    } } },
  });
  state.contract = api(5);
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  state.record = { service: 'consumer', env: 'prod', running: [
    { service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'provider-openapi': '1' }, provides: {},
      uses: { apis: [{ id: 'provider-openapi', operations: ['x'] }], events: {}, queries: [] } },
  ] };
  const client = new Client({ name: 'assertion-review-integration', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  for (const [maximum, assertion, verdict, allowed, findings, moved] of [
    [5, {}, 'COMPATIBLE', true, []],
    [5, { not: { const: 'B' } }, 'COMPATIBLE', true, [['x request.value', 'warn']]],
    [3, { not: { const: 'B' } }, 'INCOMPATIBLE', false, [['x request.bound', 'block'], ['x request.value', 'warn']]],
    [5, {}, 'COMPATIBLE', true, [['x request["a.b"]', 'warn'], ['x request.a.b', 'warn']], true],
    [3, { not: { const: 'B' } }, 'INCOMPATIBLE', false, [['x request.bound', 'block'], ['x request["a.b"]', 'warn'], ['x request.value', 'warn'], ['x request.a.b', 'warn']], true],
  ]) {
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(api(maximum, assertion, moved)));
    const cliResult = await run(home, 'can-i-deploy', 'provider', '--env', 'prod', '--json');
    const mcpResult = await client.callTool({ name: 'can_i_deploy', arguments: { service: 'provider', env: 'prod' } });
    const report = JSON.parse(cliResult.out);
    assert.equal(report.checked, 1);
    assert.deepEqual(mcpResult.structuredContent, report, JSON.stringify(mcpResult.content));
    assert.deepEqual([report.verdict, report.allowed, cliResult.code], [verdict, allowed, allowed ? 0 : 1]);
    assert.deepEqual(report.contracts.map(({ id, service, problems }) => [id, service, problems.map(({ path, level }) => [path, level])]), findings.length ? [['provider-openapi', 'consumer', findings]] : []);
  }
});

test('CLI and MCP retain reachable bounded tuple request checks', async (t) => {
  const { run, home, env, state } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  const api = (schema) => ({
    openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' },
    paths: { '/x': { post: { operationId: 'x', requestBody: { required: true, content: { 'application/json': { schema } } }, responses: { 204: { description: 'No content' } } } } },
  });
  const int = { type: 'integer' }, text = { type: 'string' };
  const a = { type: 'array', prefixItems: [int, text], items: int, maxItems: 2 };
  const b = { ...a, prefixItems: [int], items: text };
  const ordered = { type: 'array', maxItems: 2, allOf: [{ prefixItems: [{ type: 'number' }] }, { prefixItems: [int] }] };
  const reversed = { ...ordered, allOf: [...ordered.allOf].reverse() };
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  state.record = { service: 'consumer', env: 'prod', running: [
    { service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'provider-openapi': '1' }, provides: {},
      uses: { apis: [{ id: 'provider-openapi', operations: ['x'] }], events: {}, queries: [] } },
  ] };
  for (const [old, now, path] of [[a, b, null], [b, a, null], [a, { ...b, items: int }, 'x request[1]'], [b, { ...b, items: int }, 'x request[]'], [a, { ...a, maxItems: 1 }, 'x request'], [ordered, reversed, null], [reversed, ordered, null]]) {
    state.contract = api(old);
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(api(now)));
    const cliResult = await run(home, 'can-i-deploy', 'provider', '--env', 'prod', '--json');
    // Each scenario represents an independent deployed version; a fresh MCP
    // session avoids reusing previously cached registry content for version 1.
    const client = new Client({ name: 'tuple-positions-integration', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
    const mcpResult = await client.callTool({ name: 'can_i_deploy', arguments: { service: 'provider', env: 'prod' } }).finally(() => client.close());
    const report = JSON.parse(cliResult.out);
    assert.equal(report.checked, 1);
    assert.deepEqual(mcpResult.structuredContent, report, JSON.stringify(mcpResult.content));
    assert.deepEqual([report.verdict, report.allowed, cliResult.code], path ? ['INCOMPATIBLE', false, 1] : ['COMPATIBLE', true, 0]);
    assert.deepEqual(report.contracts.map(({ id, service, problems }) => [id, service, problems.map(({ path, level }) => [path, level])]), path ? [['provider-openapi', 'consumer', [[path, 'block']]]] : []);
  }
});

test('MCP mock diagnostics identify distinct literal and nested request fields without contacting a mock', async (t) => {
  const { home, env, calls, address } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  const num = { type: 'integer' };
  const spec = { openapi: '3.0.3', info: { title: 'Fixture', version: '1.0.0' },
    paths: { '/x': { post: { operationId: 'x', requestBody: { required: true, content: { 'application/json': {
      schema: { type: 'object', properties: { 'a.b': num, a: { type: 'object', properties: { b: num } }, 'region/zone': num } },
    } } }, responses: { 204: { description: 'No content' } } } } } };
  writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(spec));
  const client = new Client({ name: 'mock-path-integration', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'],
    env: { ...env, MOCK_SERVER_URL: address }, cwd: home }));
  t.after(() => client.close());
  const result = await client.callTool({ name: 'call_mock', arguments: { id: 'provider-openapi', operation: 'x',
    body: { 'a.b': 'x', a: { b: 'x' }, 'region/zone': 'x' } } });
  assert.equal(result.isError, true, JSON.stringify(result));
  const message = result.content[0].text;
  assert.match(message, /body differs from the spec/);
  assert.ok(message.includes('["a.b"] must be integer'), message);
  assert.ok(message.includes('a.b must be integer'), message);
  assert.ok(message.includes('["region/zone"] must be integer'), message);
  assert.deepEqual(calls, []);
});

// Read only synthetic registry records through the same catalog and JSON route as the portal.
for (const published of [false, true]) {
  test(`Portal combines active REST field declarations (${published ? 'external' : 'local'})`, async (t) => {
    const { home, env, state, calls } = await fixture(t);
    mkdirSync(join(home, 'specs/openapi'), { recursive: true });
    mkdirSync(join(home, 'platform'));
    writeFileSync(join(home, 'platform/policy.yaml'), '{}');
    const op = (operationId) => ({ get: { operationId, responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' }, price: { type: 'integer' } } } } } } } } });
    state.contract = { openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' }, paths: { '/product': op('getProduct'), '/other': op('getOther') } };
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(state.contract));
    state.publishedContract = published;
    state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
    const record = (revision, fields, operations = ['getProduct']) => ({ service: 'consumer', env: 'prod', revision, consumes: { 'provider-openapi': '1' }, provides: {}, uses: { apis: [{ id: 'provider-openapi', service: 'provider', operations, ...(fields === undefined ? {} : { fields }) }], events: {}, queries: [] } });
    const read = async (running, local) => {
      state.record = { service: 'consumer', env: 'prod', running };
      if (!published) writeFileSync(join(home, 'ojak.yaml'), `service: consumer\nuses:\n  provider:\n    apis:\n      getProduct: ${JSON.stringify(local)}\n`);
      const source = `import { openEverything } from ${JSON.stringify(new URL('../lib/catalog.js', import.meta.url).href)};
        import { portalData } from ${JSON.stringify(new URL('../lib/portal.js', import.meta.url).href)};
        import { answer } from ${JSON.stringify(new URL('../lib/portal-api.js', import.meta.url).href)};
        const data = portalData(await openEverything('prod', { published: ${published} }));
        const snapshot = data.apis.map(({ id, users }) => [id, users]);
        const api = await Promise.all(data.apis.map(async ({ id }) => {
          const response = await answer(data, {}, '/operations/' + id, new URLSearchParams());
          return [id, response.status, JSON.parse(response.body).users];
        }));
        console.log(JSON.stringify({ snapshot, api }));`;
      const out = await new Promise((resolve, reject) => execFile(process.execPath, ['--input-type=module', '-e', source], { cwd: home, env: { ...env, OJAK_ROOT: home }, timeout: 20000 }, (error, stdout, stderr) => error ? reject(new Error(stderr, { cause: error })) : resolve(JSON.parse(stdout))));
      assert.deepEqual(out.api, out.snapshot.map(([id, users]) => [id, 200, users]));
      const fieldsOf = (id) => out.snapshot.find(([name]) => name === 'provider.' + id)[1].find(u => u.service === 'consumer')?.fields;
      const normal = (fields) => Array.isArray(fields) ? [...fields].sort() : fields;
      return [normal(fieldsOf('getProduct')), normal(fieldsOf('getOther'))];
    };
    const old = record('v1', { getProduct: ['name'], getOther: ['name'] }, ['getProduct', 'getOther']);
    const next = record('v2', { getProduct: ['price'] });
    const cases = [
      ['two revisions', [old, next], ['price'], [['name', 'price'], ['name']]],
      ['reversed', [next, old], ['price'], [['name', 'price'], ['name']]],
      ['duplicate fields', [record('v1', { getProduct: ['price', 'name'] }), next], ['price'], [['name', 'price'], undefined]],
      ['all', [record('v1', { getProduct: 'all' }), next], ['price'], ['all', undefined]],
      ['unknown operation fields', [record('v1', {}), next], ['price'], [null, undefined]],
      ['unknown field map', [record('v1', undefined), next], ['price'], [null, undefined]],
      ['operation absent', [record('v1', { getOther: ['name'] }, ['getOther']), next], ['price'], [['price'], ['name']]],
      ['retired old revision', [next], ['price'], [['price'], undefined]],
      ['unknown latest', [old, record('v2', {})], ['price'], [null, ['name']]],
      ['all latest', [old, record('v2', { getProduct: 'all' })], ['price'], ['all', ['name']]],
      ['unknown and all', [record('v1', {}), record('v2', { getProduct: 'all' })], ['price'], [null, undefined]],
      ['single unknown field map', [record('v1', undefined)], ['price'], [null, undefined]],
      ...(!published ? [['current local declaration', [old], ['price'], [['name', 'price'], ['name']]]] : []),
    ];
    const results = [];
    for (const [name, running, local, expected] of cases) {
      const actual = await read(running, local);
      results.push({ name, expected, actual });
    }
    assert.deepEqual(results.filter(({ expected, actual }) => !isDeepStrictEqual(expected, actual)), [], JSON.stringify(results));
    assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')));
  });
}

for (const [label, operation, params, status, expected, error] of [
  ['independent values', 'required', { path: { id: 'item-1' }, query: { id: 'filter-2' }, header: { id: 'trace-3' } }, undefined,
    { path: '/rest/Fixture/1.0.0/items/item-1', query: { id: 'filter-2' }, idHeader: 'trace-3', prefer: undefined }],
  ['optional omitted', 'optional', { path: { id: 'item-1' } }, undefined,
    { path: '/rest/Fixture/1.0.0/optional/item-1', query: {}, idHeader: undefined, prefer: undefined }],
  ['ambiguous bare key', 'required', { id: 'item-1' }, undefined, null, /Ambiguous parameter.*id.*path.*query.*header/],
  ['optional collision with bare key', 'optional', { id: 'item-1' }, undefined, null, /Ambiguous parameter.*id.*path.*query/],
  ['all required values missing', 'required', {}, undefined, null, /params needs a value for path id, query id.*"path":\{"id":.*"query":\{"id":/],
  ['mixed input formats rejected', 'required', { path: { id: 'item-1' }, id: 'filter-2' }, undefined, null, /Input validation error/],
  ['missing located key', 'required', { path: { id: 'item-1' } }, undefined, null, /params needs a value for query id/],
  ['unknown located key', 'required', { path: { id: 'item-1' }, query: { typo: 'filter-2' } }, undefined, null, /not in the spec: query typo/],
  ['unique bare key and status', 'single', { id: 'item-1', page: '2' }, 404,
    { path: '/rest/Fixture/1.0.0/single/item-1', query: { page: '2' }, idHeader: undefined, prefer: 'code=404' }],
  ['literal path parameter name stays valid', 'literal', { path: 'test' }, undefined,
    { path: '/rest/Fixture/1.0.0/literal/test', query: {}, idHeader: undefined, prefer: undefined }],
]) {
  test(`MCP mock parameter identity: ${label}`, async (t) => {
    const { home, env, state, address } = await fixture(t);
    mkdirSync(join(home, 'specs/openapi'), { recursive: true });
    mkdirSync(join(home, 'platform'));
    writeFileSync(join(home, 'platform/policy.yaml'), '{}');
    writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
    const parameter = (name, place, required = false) => ({ name, in: place, required, schema: { type: 'string' } });
    const get = (operationId, parameters) => ({ get: { operationId, parameters, responses: {
      200: { description: 'OK' }, 404: { description: 'Not found' },
    } } });
    state.mockRequests = [];
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify({
      openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' }, paths: {
        '/items/{id}': { parameters: [parameter('id', 'path', true), parameter('id', 'query')], ...get('required', [parameter('id', 'query', true), parameter('id', 'header')]) },
        '/optional/{id}': get('optional', [parameter('id', 'path', true), parameter('id', 'query')]),
        '/single/{id}': get('single', [parameter('id', 'path', true), parameter('page', 'query')]),
        '/literal/{path}': get('literal', [parameter('path', 'path', true)]),
      },
    }));
    const client = new Client({ name: 'mock-parameter-identity', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: home, env: { ...env, MOCK_SERVER_URL: address } }));
    t.after(() => client.close());
    const result = await client.callTool({ name: 'call_mock', arguments: { id: 'provider-openapi', operation, params, ...(status && { status }) } });
    if (error) {
      assert.equal(result.isError, true, JSON.stringify(result));
      assert.match(result.content[0].text, error);
      assert.deepEqual(state.mockRequests, []);
    } else {
      assert.equal(result.isError ?? false, false, JSON.stringify(result));
      assert.deepEqual(state.mockRequests, [expected]);
      assert.equal(result.structuredContent.status, status ?? 200);
      assert.equal(result.structuredContent.request, 'GET ' + address + expected.path + (Object.keys(expected.query).length ? '?' + new URLSearchParams(expected.query) : ''));
    }
  });
}

for (const [name, kinds] of [
  ['GraphQL only', { graphql: true }],
  ['JSON event only', { event: true }],
  ['REST only', { rest: true }],
  ['mixed', { rest: true, graphql: true, event: true }],
  ['empty', {}],
  ['Protobuf event only', { protobuf: true }],
]) {
  test(`mock registers supported contract kinds: ${name}`, async (t) => {
    const { run, home, env, state } = await fixture(t);
    state.mockCatalog = true;
    const { writeMockCatalog } = await import('./mock-catalog-fixture.js');
    const { createApp } = await import('../seopdari/app.js');
    const { messages } = await import('../seopdari/events.js');
    writeMockCatalog(home, kinds);
    const artifacts = new Map(), mocks = new Map(), uploads = [], registrations = [];
    const key = (title, version) => `${title}:${version}`;
    let refused = false;
    const server = createApp({
      origins: [],
      verify: () => refused ? { status: 403, title: 'not permitted' } : { roles: ['manager', 'user'], client: 'fixture' },
      store: {
        saveMock: async (mock) => { registrations.push(mock.name); mocks.set(key(mock.title, mock.version), mock); return true; },
        mock: async (title, version) => mocks.get(key(title, version)),
        saveArtifact: async (artifact) => artifacts.set(key(artifact.title, artifact.version), artifact),
        artifact: async (title, version) => artifacts.get(key(title, version)),
        saveExamples: async ({ title, version, examples }) => {
          const artifact = artifacts.get(key(title, version));
          if (!artifact) return false;
          artifact.examples = examples;
          return true;
        },
      },
      onArtifact: (artifact) => uploads.push(artifact),
    });
    let requests = 0;
    server.on('request', () => requests++);
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    env.MOCK_SERVER_URL = 'http://127.0.0.1:' + server.address().port;
    t.after(() => { server.close(); server.closeAllConnections(); });
    const result = await run(home, 'mock');
    if (!kinds.rest && !kinds.graphql && !kinds.event) {
      assert.equal(result.code, 2, JSON.stringify(result));
      assert.match(result.stderr, /There are no supported mockable contracts/);
      assert.equal(requests, 0);
      return;
    }
    assert.equal(result.code, 0, JSON.stringify(result));
    assert.equal(mocks.size, kinds.rest ? 1 : 0);
    assert.equal(uploads.length, (kinds.graphql ? 2 : 0) + (kinds.event ? 1 : 0));
    if (kinds.graphql) {
      const url = env.MOCK_SERVER_URL + '/graphql/mockfixture%20GraphQL/1';
      assert.ok(result.out.includes(url), result.out);
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ status }' }) });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { data: { status: 1 } });
    }
    if (kinds.event) {
      const artifact = artifacts.get('mockfixture events:1.0.0');
      assert.equal(artifact.type, 'event');
      const [message] = messages(artifact);
      assert.equal(message.topic, 'mockfixtureevents-1.0.0-publishChanged');
      assert.deepEqual(message.payload, { value: 7 });
      assert.ok(result.out.includes(message.topic), result.out);
    }
    if (kinds.rest) {
      const url = env.MOCK_SERVER_URL + '/rest/Mock%20fixture%20REST/1.0.0';
      assert.ok(result.out.includes(url), result.out);
      const response = await fetch(url + '/status');
      assert.equal(response.status, 200);
      assert.equal(await response.json(), 7);
    }
    const before = [uploads.length, registrations.length];
    const list = await run(home, 'mock', '--list');
    assert.equal(list.code, 0, JSON.stringify(list));
    assert.deepEqual([uploads.length, registrations.length], before);
    assert.equal(mocks.size, kinds.rest ? 1 : 0);
    if (kinds.rest && kinds.graphql && kinds.event) {
      const writes = [uploads.length, registrations.length];
      // A proposal without REST remains a successful no-op, even with published mockable extras.
      state.mockProposal = { id: 'mockfixture-asyncapi', type: 'ASYNCAPI', content: {
        asyncapi: '3.0.0', info: { title: 'Proposal events', version: '1.0.0' }, channels: {}, operations: {},
      } };
      const noRest = await run(home, 'mock', '--proposal', 'fixture');
      assert.equal(noRest.code, 0, JSON.stringify(noRest));
      assert.match(noRest.out, /Proposal fixture changes no REST API/);
      assert.deepEqual([uploads.length, registrations.length], writes);
      // A REST proposal registers its own version, never the regular extras.
      state.mockProposal = { id: 'mockfixture-openapi', type: 'OPENAPI', content: mocks.get('Mock fixture REST:1.0.0').spec };
      const restProposal = await run(home, 'mock', '--proposal', 'fixture');
      assert.equal(restProposal.code, 0, JSON.stringify(restProposal));
      assert.ok(restProposal.out.includes('/rest/Mock%20fixture%20REST/1.0.0-fixture'), restProposal.out);
      assert.deepEqual([uploads.length, registrations.length], [writes[0], writes[1] + 1]);
      assert.equal(registrations.at(-1), 'mockfixture-openapi.fixture');
      state.mockProposal = undefined;
    }
    // A failed registration must not be reported as an empty or successful catalog.
    refused = true;
    const failed = await run(home, 'mock');
    assert.equal(failed.code, 2, JSON.stringify(failed));
    assert.match(failed.stderr, /cannot update the mock server/);
    assert.equal(failed.out, '');
  });
}


test('CLI and MCP report OneOf input narrowing as a warning for a deployed GraphQL consumer', async (t) => {
  const { run, home, env, state, calls } = await fixture(t);
  mkdirSync(join(home, 'specs/graphql'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: example\nlanguage: typescript\noutput: src\n');
  const before = 'input Filter { byId: ID byName: String } type Query { find(filter: Filter!): Int! }';
  const after = before.replace('input Filter {', 'input Filter @oneOf {');
  const text = 'query Find($filter: Filter!) { find(filter: $filter) }';
  state.graphql = before;
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  state.record = { service: 'consumer', env: 'prod', running: [
    { service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'example-graphql': '1' }, provides: {},
      uses: { apis: [], events: {}, queries: [{ id: 'example-graphql', files: [{ file: 'find.graphql', text }] }] } },
  ] };
  const client = new Client({ name: 'graphql-oneof-integration', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  for (const [schema, expected] of [[before, []], [after, [{ id: 'example-graphql', service: 'consumer', problems: [
    { path: 'find.graphql $filter', message: 'input now requires exactly one non-null field. Check the values you send', level: 'warn' },
  ] }]]]) {
    writeFileSync(join(home, 'specs/graphql/example.graphql'), schema);
    const result = await run(home, 'can-i-deploy', 'example', '--env', 'prod', '--json');
    assert.equal(result.code, 0, result.stderr);
    const report = JSON.parse(result.out);
    const mcp = await client.callTool({ name: 'can_i_deploy', arguments: { service: 'example', env: 'prod' } });
    assert.deepEqual(mcp.structuredContent, report);
    assert.deepEqual([report.verdict, report.allowed, report.checked], ['COMPATIBLE', true, 1]);
    assert.deepEqual(report.contracts, expected);
  }
  assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')));
});

test('CLI and MCP attribute nested GraphQL list paths to the recorded consumer', async (t) => {
  const { run, state, env, home, calls } = await fixture(t);
  mkdirSync(join(home, 'specs/graphql'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: example\nlanguage: typescript\noutput: src\n');
  state.graphql = `type Query { page: Page! rootGrid: [[Cell!]!]! }
    type Page { grid: [[Cell!]!]! single: [Cell!]! scalar: [[String!]!]! plain: Cell }
    type Cell { name: String! other: Int }`;
  writeFileSync(join(home, 'specs/graphql/example.graphql'), state.graphql);
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  const query = 'query { page { grid { name } single { name } scalar plain { name } } rootGrid { name } }';
  state.record = { service: 'consumer', env: 'prod', running: [
    { service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'example-graphql': '1' }, provides: {},
      uses: { apis: [], events: {}, queries: [{ id: 'example-graphql', files: [{ file: 'page.graphql', text: query }] }] } },
  ] };
  const client = new Client({ name: 'graphql-list-paths', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  const results = [];
  for (const [operation, field] of [
    ['page', 'grid[][].name'], ['page', 'single[].name'], ['page', 'scalar'],
    ['page', 'plain.name'], ['rootGrid', 'name'], ['page', 'grid[][].other'],
  ]) {
    const cliResult = await run(home, 'users', 'example-graphql', operation, '--fields', field, '--env', 'prod', '--json');
    const mcpResult = await client.callTool({ name: 'find_users', arguments: { id: 'example-graphql', operation, fields: [field], env: 'prod' } });
    assert.equal(cliResult.code, 0, cliResult.stderr);
    const report = JSON.parse(cliResult.out);
    assert.deepEqual(mcpResult.structuredContent, report, JSON.stringify(mcpResult.content));
    results.push([operation, field, report.users.map((u) => [u.service, u.reads]), report.notReading]);
  }
  assert.deepEqual(results, [
    ['page', 'grid[][].name', [['consumer', 'yes']], []],
    ['page', 'single[].name', [['consumer', 'yes']], []],
    ['page', 'scalar', [['consumer', 'yes']], []],
    ['page', 'plain.name', [['consumer', 'yes']], []],
    ['rootGrid', 'name', [['consumer', 'yes']], []],
    ['page', 'grid[][].other', [], ['consumer']],
  ]);
  assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')));
});

async function graphqlConsumerFixture(t, readRoot = 'Query', writeRoot = 'Mutation') {
  const { run, state, env, home, calls } = await fixture(t);
  mkdirSync(join(home, 'specs/graphql'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: example\nlanguage: typescript\noutput: src\n');
  state.graphql = `schema { query: ${readRoot} mutation: ${writeRoot} }
    type ${readRoot} { status: ReadStatus unique: Int page: Page }
    type ${writeRoot} { status: WriteStatus changeOnly: Int }
    type ReadStatus { shared: String value: String }
    type WriteStatus { shared: String success: Boolean }
    type Page { grid: [[ReadStatus!]!]! scalar: [[String]] }`;
  writeFileSync(join(home, 'specs/graphql/example.graphql'), state.graphql);
  const schema = buildSchema(state.graphql);
  assert.deepEqual(validateSchema(schema), []);
  const revision = (service, name, text, version = '1') => {
    if (text) assert.deepEqual(validate(schema, parse(text)), []);
    return { service, env: 'prod', revision: name, consumes: { 'example-graphql': version }, provides: {},
      ...(text && { uses: { apis: [], events: {}, queries: [{ id: 'example-graphql', files: [{ file: 'status.graphql', text }] }] } }) };
  };
  const records = (running) => {
    state.records = Object.fromEntries(Object.entries(running).map(([service, revisions]) => [service, { service, env: 'prod', running: revisions }]));
    state.artifacts = { artifacts: Object.keys(running).map(service => ({ artifactId: 'prod.' + service })), count: Object.keys(running).length };
  };
  const client = new Client({ name: 'graphql-consumer-root', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  const lookup = async (operation, field) => {
    const cmd = await run(home, 'users', 'example-graphql', ...(operation ? [operation] : []), ...(field ? ['--fields', field] : []), '--env', 'prod', '--json');
    const mcp = await client.callTool({ name: 'find_users', arguments: { id: 'example-graphql', ...(operation && { operation }), ...(field && { fields: [field] }), env: 'prod' } });
    if (cmd.code === 0) assert.deepEqual(mcp.structuredContent, JSON.parse(cmd.out));
    else assert.equal(mcp.isError, true, JSON.stringify(mcp));
    return { cmd, mcp, result: cmd.code === 0 ? JSON.parse(cmd.out) : null };
  };
  t.after(() => assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token'))));
  return { lookup, revision, records };
}

for (const [readRoot, writeRoot] of [['Query', 'Mutation'], ['ReadRoot', 'WriteRoot']]) {
  test(`GraphQL consumer root identity (${readRoot}, ${writeRoot})`, async (t) => {
    const { lookup, revision, records } = await graphqlConsumerFixture(t, readRoot, writeRoot);
    records({
      reader: [revision('reader', 'r1', 'query { alias: status { shared value } unique page { grid { value } scalar } }')],
      writer: [revision('writer', 'w1', 'mutation { status { shared success } changeOnly }')],
      both: [revision('both', 'b1', 'query Read { status { ...Fields } } mutation Write { status { success } } fragment Fields on ReadStatus { value }')],
    });
    const read = readRoot + '.status', write = writeRoot + '.status';
    const failures = [];
    const check = (label, actual, expected) => { try { assert.deepEqual(actual, expected); } catch { failures.push({ label, actual, expected }); } };
    for (const [operation, field] of [['status', undefined], ['status', 'shared'], ['status', 'value'], ['status', 'success']]) {
      const { cmd, mcp } = await lookup(operation, field);
      check('ambiguous code ' + field, cmd.code, 2);
      check('ambiguity selections ' + field, cmd.stderr.includes(read) && cmd.stderr.includes(write), true);
      check('MCP ambiguity ' + field, mcp.isError, true);
    }
    for (const [operation, field, expected, notReading] of [
      [read, undefined, [['both', null], ['reader', null]], undefined],
      [write, undefined, [['both', null], ['writer', null]], undefined],
      [read, 'value', [['both', 'yes'], ['reader', 'yes']], []],
      [write, 'success', [['both', 'yes'], ['writer', 'yes']], []],
      [read, 'shared', [['reader', 'yes']], ['both']],
      [write, 'shared', [['writer', 'yes']], ['both']],
      ['unique', undefined, [['reader', null]], undefined],
      ['changeOnly', undefined, [['writer', null]], undefined],
      ['page', 'grid[][].value', [['reader', 'yes']], []],
      ['page', 'scalar', [['reader', 'yes']], []],
    ]) {
      const { result } = await lookup(operation, field);
      check(operation + ':' + field, result?.users.map(u => [u.service, u.reads ?? null]), expected);
      check(operation + ':' + field + ' notReading', result?.notReading, notReading);
    }
    const all = (await lookup()).result;
    check('both roots field keys', all?.users.find(x => x.service === 'both')?.fields, { [read]: ['value'], [write]: ['success'] });
    check('unique name retained', all?.users.find(x => x.service === 'reader')?.operations.includes('unique'), true);
    assert.equal(failures.length, 0, JSON.stringify(failures, null, 2));
  });
}

test('GraphQL consumer rolling revisions preserve unknown usage regardless of order', async (t) => {
  const { lookup, revision, records } = await graphqlConsumerFixture(t);
  const old = revision('rolling', 'old'), known = revision('rolling', 'new', 'query { status { value } page { scalar } }');
  const failures = [];
  for (const running of [[old, known], [known, old]]) {
    records({ rolling: running });
    for (const operation of ['Query.status', 'page', 'unique']) {
      const field = operation === 'unique' ? undefined : operation === 'page' ? 'grid[][].value' : 'shared';
      const { result, cmd } = await lookup(operation, field);
      if (operation === 'unique') {
        // A legacy revision without query declarations may use any operation.
        assert.deepEqual(result?.users.map(u => [u.service, u.revisions]), [['rolling', ['old']]]);
        continue;
      }
      const actual = result?.users.map(u => [u.service, [...u.revisions].sort(), u.reads]);
      if (!isDeepStrictEqual(actual, [['rolling', ['new', 'old'], 'unknown']]) || !isDeepStrictEqual(result?.notReading, []))
        failures.push({ operation, order: running.map(r => r.revision), actual, error: cmd.stderr });
    }
  }
  records({ rolling: [old, revision('rolling', 'new', 'query { status { value } }', '2')] });
  const { result } = await lookup('Query.status', 'value');
  if (!isDeepStrictEqual(result?.users.map(u => [u.deployedVersion, u.reads]).sort(), [['1', 'unknown'], ['2', 'yes']]))
    failures.push({ distinctVersions: result });
  assert.equal(failures.length, 0, JSON.stringify(failures, null, 2));
});

test('MCP mock request diagnostics honor OpenAPI 3.1 tuples and boolean schemas', async (t) => {
  const { home, env, state, address } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  const integer = { type: 'integer' }, string = { type: 'string' };
  const tuple = { type: 'array', prefixItems: [integer, string], items: false, minItems: 2, maxItems: 2 };
  const prop = (name) => ({ type: 'object', properties: { [name]: string } });
  const mixed = { type: 'array', prefixItems: [prop('label')], items: prop('note') };
  const schemas = { tuple, tupleRef: { $ref: '#/components/schemas/Tuple' }, never: false, any: true,
    normal: { type: 'array', items: integer }, refBound: { $ref: '#/components/schemas/Integer', minimum: 5 }, mixed };
  writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify({
    openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' }, components: { schemas: { Tuple: tuple, Integer: integer } },
    paths: Object.fromEntries(Object.entries(schemas).map(([name, schema]) => ['/' + name, { post: { operationId: name,
      requestBody: { required: true, content: { 'application/json': { schema } } }, responses: { 200: { description: 'OK' } } } }])),
  }));
  state.mockRequests = [];
  const client = new Client({ name: 'mock-schema-dialect', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env: { ...env, MOCK_SERVER_URL: address }, cwd: home }));
  t.after(() => client.close());

  const Ajv2020 = (await import('ajv/dist/2020.js')).default;
  const oracle = new Ajv2020({ strict: false });
  const cases = [
    ['tuple', [1, 'a']], ['tuple', ['a', 1]], ['tuple', [1, 'a', 2]], ['tuple', [1]],
    ['tupleRef', [1, 'a']], ['tupleRef', ['a', 1]], ['never', {}], ['any', {}],
    ['normal', [1]], ['normal', ['a']], ['refBound', 3], ['refBound', 6],
    ['mixed', [{ label: 'a' }]], ['mixed', [{ label: 'a' }, { note: 'b' }]],
  ];
  const actual = [];
  for (const [operation, body] of cases) {
    const schema = schemas[operation];
    const valid = oracle.validate(typeof schema === 'boolean' ? schema : { ...schema, components: { schemas: { Tuple: tuple, Integer: integer } } }, body);
    const before = state.mockRequests.length;
    const result = await client.callTool({ name: 'call_mock', arguments: { id: 'provider-openapi', operation, body } });
    actual.push({ operation, body, valid, rejected: !!result.isError, requests: state.mockRequests.length - before,
      ...(!valid && result.isError && { diagnostic: /body differs from the spec/.test(result.content[0].text) }) });
  }
  // Optional Ojak typo hints supplement the schema oracle: these three objects
  // are accepted by JSON Schema, but the caller should repair the unknown names.
  const hints = [];
  for (const [body, expected] of [[[{ typo: 'a' }], '[0].typo'], [[{ label: 'a' }, { typo: 'b' }], '[1].typo']]) {
    const before = state.mockRequests.length;
    const result = await client.callTool({ name: 'call_mock', arguments: { id: 'provider-openapi', operation: 'mixed', body } });
    hints.push({ expected, rejected: !!result.isError, contacted: state.mockRequests.length - before,
      matches: !!result.isError && result.content[0].text.includes(expected + ' is not in the spec') });
  }
  assert.deepEqual(actual.filter((row) => row.rejected === row.valid || row.requests !== Number(row.valid) || row.diagnostic === false), [], JSON.stringify(actual));
  assert.deepEqual(hints.filter((row) => !row.rejected || row.contacted || !row.matches), [], JSON.stringify(hints));
});

// Future impact is a per-query finding, not current deployment coverage.
for (const [label, proposed, published, running, future, current] of [
  ['selected field removed', 'type Query { kept: String! unused: Int }', true, false, true, false],
  ['selected output type changed', 'type Query { kept: String! selected: Int! unused: Int }', true, false, true, false],
  ['selected output can be null', 'type Query { kept: String! selected: String unused: Int }', true, false, true, false],
  ['unused field removed', 'type Query { kept: String! selected: String! }', true, false, false, false],
  ['unchanged', 'type Query { kept: String! selected: String! unused: Int }', true, false, false, false],
  ['no published baseline', 'type Query { kept: String! selected: String! unused: Int }', false, false, false, false],
  ['currently deployed consumer', 'type Query { kept: String! unused: Int }', true, true, false, true],
]) {
  test(`GraphQL future deployment impact: ${label}`, async (t) => {
    const { run, state, env, home } = await fixture(t);
    mkdirSync(join(home, 'specs/graphql'), { recursive: true });
    mkdirSync(join(home, 'platform'));
    writeFileSync(join(home, 'platform/policy.yaml'), '{}');
    writeFileSync(join(home, 'ojak.yaml'), 'service: example\nlanguage: typescript\noutput: src\n');
    const before = 'type Query { kept: String! selected: String! unused: Int }';
    state.graphql = before;
    state.graphqlImpact = { published };
    writeFileSync(join(home, 'specs/graphql/example.graphql'), proposed);
    const query = 'query { selected }';
    for (const [name, text] of [['consumer', query], ['unaffected', 'query { kept }']]) {
      mkdirSync(join(home, name), { recursive: true });
      writeFileSync(join(home, name, 'ojak.yaml'), `service: ${name}\nlanguage: typescript\noutput: src\nuses:\n  example:\n    graphql: ${name}/read.graphql\n`);
      writeFileSync(join(home, name, 'read.graphql'), text);
    }
    if (running) {
      state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
      state.record = { service: 'consumer', env: 'prod', running: [{ service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'example-graphql': '1' }, provides: {}, uses: { apis: [], events: {}, queries: [{ id: 'example-graphql', files: [{ file: 'consumer/read.graphql', text: query }] }] } }] };
    }
    const client = new Client({ name: 'graphql-future-impact', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
    t.after(() => client.close());
    const result = await run(home, 'impact', '--env', 'prod', '--json');
    assert.ok([0, 1].includes(result.code), result.stderr);
    const report = JSON.parse(result.out);
    const mcp = await client.callTool({ name: 'check_impact', arguments: { env: 'prod' } });
    assert.deepEqual(mcp.structuredContent, report, JSON.stringify(mcp.content));
    const contract = report.contracts.find(c => c.id === 'example-graphql');
    if (published && proposed === before) { assert.equal(contract, undefined); return; }
    assert.ok(contract, JSON.stringify(report));
    const affected = contract.users.find(u => u.service === 'consumer');
    const unaffected = contract.users.find(u => u.service === 'unaffected');
    assert.deepEqual([unaffected.breaks, unaffected.problems, unaffected.problemsWhenDeployed], [false, [], undefined]);
    assert.equal(affected.breaks, current);
    assert.equal(affected.problems.some(p => p.level === 'block'), current);
    assert.equal(affected.problemsWhenDeployed?.some(p => p.level === 'block') ?? false, future, JSON.stringify(affected));
    if (future) {
      assert.equal(affected.deployedVersion, undefined);
      const markdown = await run(home, 'impact', '--env', 'prod');
      assert.match(markdown.out, /consumer .*Not affected now\. Before you deploy it, change its code/);
    } else assert.equal(affected.problemsWhenDeployed, undefined);
  });
}

// Meaning changes describe each effective parameter, not a union of path and operation metadata.
const meaningParameter = (description, n, deprecated = false, location = 'query') => ({
  name: 'q', in: location, description, deprecated, schema: { type: 'integer', default: n }, example: n,
});
function meaningApi(shared, own, header = meaningParameter('header', 8, false, 'header'), components) {
  const responses = { 200: { description: 'ok' } };
  return { openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' },
    paths: { '/x': { parameters: [shared, header], get: { operationId: 'getX', parameters: [own], responses },
      post: { operationId: 'postX', responses } } }, ...(components && { components }) };
}
const inherited = meaningParameter('shared', 1), overridden = meaningParameter('own', 2);
const meaningBase = meaningApi(inherited, overridden);
const metadataLabels = (id, kinds = ['default', 'description', 'example']) => kinds.map(kind => id + ':' + kind);
const parameterRef = (name) => ({ $ref: '#/components/parameters/' + name });
const arrayMeaning = (description) => ({ name: 'q', in: 'query', schema: { type: 'array', items: { type: 'string', description } } });
const referenceApi = (description) => meaningApi(parameterRef('Shared'), parameterRef('Own'), undefined,
  { parameters: { Shared: inherited, Own: meaningParameter(description, 2) } });
const mediaMeaning = (value, type = 'application/json', annotations = {}) => ({
  name: 'q', in: 'query', content: { [type]: {
    schema: { type: 'integer', description: 'size ' + value, default: value, example: value }, ...annotations,
  } },
});
const headerMeaning = (name, n) => meaningApi(inherited, overridden, { ...meaningParameter('value ' + n, n, false, 'header'), name });
const contentTypeMeaning = (n) => meaningApi({ ...meaningParameter('filter ' + n, n), name: 'Content-Type' },
  { ...mediaMeaning(n), in: 'header', name: 'CONTENT-TYPE' });
const reservedMeaning = (n) => meaningApi(meaningParameter('shared ' + n, n), overridden, parameterRef('Auth'), {
  parameters: { Auth: { ...arrayMeaning('item ' + n), name: 'authorization', in: 'header' } },
});
const referencedMeaning = (n) => meaningApi(parameterRef('Media'), overridden, undefined, {
  parameters: { Media: { name: 'q', in: 'query', content: { 'text/plain': { schema: { $ref: '#/components/schemas/Size' } } } } },
  schemas: { Size: { type: 'integer', default: n } },
});
const namedParameter = n => meaningApi(inherited, {
  name: 'q', in: 'query', examples: { fixed: { value: 0 } },
  schema: { type: 'integer', description: 'size ' + n, default: n, example: n },
});
const nullParameter = n => meaningApi(inherited, {
  name: 'q', in: 'query', example: null, schema: { type: ['integer', 'null'], example: n },
});
for (const [name, before, after, expected] of [
  ['same name in query and reserved header', contentTypeMeaning(1), contentTypeMeaning(2),
    [...metadataLabels('getX query Content-Type'), ...metadataLabels('postX query Content-Type')]],
  ['ignored header', headerMeaning('Accept', 1), headerMeaning('Accept', 2), []],
  ['request header case and metadata', headerMeaning('X-Weight', 1), headerMeaning('x-weight', 2),
    [...metadataLabels('getX header x-weight'), ...metadataLabels('postX header x-weight')]],
  ['similar header', headerMeaning('X-Accept', 1), headerMeaning('X-Accept', 2),
    [...metadataLabels('getX header X-Accept'), ...metadataLabels('postX header X-Accept')]],
  ['referenced reserved header items', reservedMeaning(1), reservedMeaning(2), metadataLabels('postX query q')],
  ['referenced media default', referencedMeaning(20), referencedMeaning(50), ['postX query q:default']],
  ['fixed named parameter example', namedParameter(1), namedParameter(2), metadataLabels('getX query q', ['default', 'description'])],
  ['explicit null parameter example', nullParameter(1), nullParameter(2), []],
  ['fixed media example', meaningApi(inherited, mediaMeaning(1, 'application/json', { example: 0 })),
    meaningApi(inherited, mediaMeaning(2, 'application/json', { example: 0 })), metadataLabels('getX query q', ['default', 'description'])],
  ['operation metadata changes', meaningBase, meaningApi(inherited, meaningParameter('new own', 3, true)),
    metadataLabels('getX query q', ['default', 'deprecated', 'description', 'example'])],
  ['shared metadata changes only', meaningBase, meaningApi(meaningParameter('new shared', 4), overridden), metadataLabels('postX query q')],
  ['identical', meaningBase, meaningBase, []],
  ['same name in another location', meaningBase, meaningApi(inherited, overridden, meaningParameter('new header', 9, false, 'header')),
    [...metadataLabels('getX header q'), ...metadataLabels('postX header q')]],
  ['operation metadata removed', meaningBase, meaningApi(inherited, { name: 'q', in: 'query', schema: { type: 'integer' } }), metadataLabels('getX query q')],
  ['referenced parameter overrides', referenceApi('own'), referenceApi('new own'), ['getX query q:description']],
  ['explicit operation deprecation false', meaningApi(meaningParameter('shared', 1, true), overridden), meaningBase, ['postX query q:deprecated']],
  ['shadowed nested item', meaningApi(arrayMeaning('shared'), arrayMeaning('own')), meaningApi(arrayMeaning('different shared'), arrayMeaning('own')), ['postX query q[]:description']],
]) {
  test('OpenAPI meaning parameter override: '+name, async (t) => {
    const { run, state, env, home, calls } = await fixture(t);
    mkdirSync(join(home, 'specs/openapi'), { recursive: true });
    mkdirSync(join(home, 'platform'));
    writeFileSync(join(home, 'platform/policy.yaml'), '{}');
    writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(before));
    state.contract = before;
    state.meaningAfter = after;
    const client = new Client({ name: 'meaning-override', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: home, env }));
    t.after(() => client.close());
    const c = await run(home, 'diff', 'provider-openapi', '--from', '1', '--to', '2', '--json');
    assert.equal(c.code, 0, c.stderr);
    const report = JSON.parse(c.out);
    const m = await client.callTool({ name: 'compare_versions', arguments: { id: 'provider-openapi', from: '1', to: '2' } });
    assert.deepEqual(m.structuredContent, report, JSON.stringify(m));
    assert.equal(report.safe, true);
    assert.deepEqual((report.meaningChanges ?? []).flatMap(x => x.at.map(a => a + ':' + x.kind)).sort(), expected.sort());
    assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')));
  });
}

function responseMeaning(note) {
  const doc = structuredClone(meaningBase);
  const response = description => ({ description: 'OK', content: { 'application/json': {
    schema: { type: 'object', properties: { unit: { type: 'string', description } } },
  } } });
  doc.paths['/x'].post.responses = { 200: response('kg'), 201: response(note) };
  return doc;
}

for (const [style, before, after, expected = metadataLabels('postX query q')] of [
  ['second success response', responseMeaning('g'), responseMeaning('mg'), ['postX response 201 unit:description']],
  ['schema', meaningBase, meaningApi(meaningParameter('new shared', 4), overridden)],
  ['reserved header and changed query', reservedMeaning(1), reservedMeaning(2)],
  ['content', meaningApi(mediaMeaning(1), overridden), meaningApi(mediaMeaning(4), overridden)],
]) test('OpenAPI meaning: consumer-specific impact via ' + style, async (t) => {
  const { run, state, env, home, calls } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  state.contract = before;
  state.publishedContract = true;
  state.meaningAfter = after;
  writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(state.meaningAfter));
  for (const [name, op] of [['get-user', 'getX'], ['post-user', 'postX']]) {
    mkdirSync(join(home, name));
    writeFileSync(join(home, name, 'ojak.yaml'), `service: ${name}\nlanguage: typescript\noutput: src\nuses:\n  provider:\n    apis:\n      ${op}: all\n`);
  }
  const client = new Client({ name: 'meaning-impact', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: home, env }));
  t.after(() => client.close());
  const result = await run(home, 'impact', '--env', 'prod', '--json');
  assert.equal(result.code, 0, result.stderr + JSON.stringify(calls));
  const report = JSON.parse(result.out);
  const m = await client.callTool({ name: 'check_impact', arguments: { env: 'prod' } });
  assert.deepEqual(m.structuredContent, report, JSON.stringify(m));
  const contract = report.contracts.find(c => c.id === 'provider-openapi');
  assert.equal(report.safe, true);
  assert.deepEqual(contract.meaningChanges.flatMap(c => c.at.map(a => a+':'+c.kind)).sort(), expected);
  const getUser = contract.users.find(u => u.service === 'get-user'), postUser = contract.users.find(u => u.service === 'post-user');
  assert.equal(getUser.meaningChanges, undefined);
  assert.deepEqual(postUser.meaningChanges.sort(), contract.meaningChanges.map(c => c.key).sort());
  assert.equal(getUser.breaks, false);
  assert.equal(postUser.breaks, false);
});

test('REST search uses effective parameters across CLI, MCP and portal', async (t) => {
  const { home, env, run, calls } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  const parameter = (required, description, at = 'query') => ({
    name: 'q', in: at, required, description, schema: { type: 'string' },
  });
  const old = parameter(true, 'shadowedsoleword'), next = parameter(false, 'newsoleword');
  const ref = (name) => ({ $ref: '#/components/parameters/' + name });
  const operation = (operationId, parameters) => ({
    operationId, ...(parameters && { parameters }), responses: { 200: { description: 'OK',
      content: { 'application/json': { schema: { type: 'object', properties: {
        value: { type: 'string', description: 'responseonlyword' },
      } } } } } },
  });
  const duplicate = operation('duplicate', [parameter(true, 'replacementphrase')]);
  duplicate.requestBody = { required: true, content: { 'application/json': { schema: {
    type: 'object', required: ['note'], properties: { note: { type: 'string', description: 'bodyonlyword' } },
  } } } };
  writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify({
    openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0' },
    components: { parameters: { Required: old, Optional: next } },
    paths: {
      '/shared': { parameters: [old], post: operation('optional', [next]), get: operation('inherited') },
      '/duplicate': { parameters: [old], post: duplicate },
      '/refs': { parameters: [ref('Required')], post: operation('referenced', [ref('Optional')]) },
      '/locations': { parameters: [old], post: operation('locations', [parameter(true, 'headerphrase', 'header')]) },
      '/required': { parameters: [next], post: operation('required', [old]) },
    },
  }));
  const client = new Client({ name: 'effective-parameter-search', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: home, env }));
  t.after(() => client.close());
  const inputs = {
    optional: [], inherited: ['query q'], duplicate: ['query q', 'body note'], referenced: [],
    locations: ['query q', 'header q'], required: ['query q'],
  };
  const queries = {
    fixture: Object.keys(inputs),
    shadowedsoleword: ['inherited', 'locations', 'required'],
    newsoleword: ['optional', 'referenced'],
  };
  const failures = [];
  let checks = 0;
  const check = (label, actual, expected) => {
    checks++;
    if (!isDeepStrictEqual(actual, expected)) failures.push({ label, actual, expected });
  };
  for (const mode of ['any', 'query']) {
    for (const [query, names] of Object.entries(queries)) {
      const args = mode === 'any' ? ['--any', query] : [query];
      const result = await run(home, 'search', ...args, '--owner', 'provider', '--json');
      assert.equal(result.code, 0, result.stderr);
      const report = JSON.parse(result.out);
      const mcp = await client.callTool({ name: 'search_contracts', arguments: {
        owner: 'provider', ...(mode === 'any' ? { anyOf: [[query]] } : { query }),
      } });
      assert.equal(mcp.isError ?? false, false, JSON.stringify(mcp));
      assert.deepEqual(mcp.structuredContent, report);
      const rows = new Map(report.results.map((row) => [row.name, row]));
      assert.ok([...rows.keys()].every((name) => Object.hasOwn(inputs, name)));
      for (const name of Object.keys(inputs))
        check(mode + ':' + query + ':' + name, rows.has(name) ? rows.get(name).inputs ?? [] : null,
          names.includes(name) ? inputs[name] : null);
      if (mode === 'any') for (const row of report.results) assert.deepEqual(row.fields, ['value']);
    }
  }
  // The portal search index shares the same shape; its displayed parameters
  // already use effective declarations and must agree with that index.
  const { loadCatalog } = await import('../lib/catalog.js');
  const { portalData } = await import('../lib/portal.js');
  const { answer } = await import('../lib/portal-api.js');
  const snapshot = portalData(loadCatalog(home));
  for (const [query, names] of Object.entries(queries)) {
    const response = await answer(snapshot, {}, '/search', new URLSearchParams({ q: query, type: 'operation' }));
    assert.equal(response.status, 200);
    const actual = JSON.parse(response.body).items.map((row) => row.name).sort();
    check('portal:' + query, actual, [...names].sort());
  }
  for (const row of snapshot.apis) {
    const required = row.parameters.filter((p) => p.required).map((p) => p.in + ' ' + p.name);
    check('portal parameters:' + row.operation, required, inputs[row.operation].filter((p) => !p.startsWith('body ')));
  }
  for (const [term, names] of [['bodyonlyword', ['duplicate']], ['responseonlyword', Object.keys(inputs)]]) {
    const result = await run(home, 'search', term, '--owner', 'provider', '--json');
    assert.equal(result.code, 0, result.stderr);
    check('body/response:' + term, JSON.parse(result.out).results.map((r) => r.name).sort(), [...names].sort());
  }
  assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')));
  console.log('Effective parameter search checks: ' + (checks - failures.length) + '/' + checks);
  assert.deepEqual(failures, []);
});

for (const version of ['3.0.3', '3.1.0']) {
  test(`REST search reports only required parameters and unconditional body inputs (${version})`, async (t) => {
    const { home, env, run, calls } = await fixture(t);
    mkdirSync(join(home, 'specs/openapi'), { recursive: true });
    mkdirSync(join(home, 'platform'));
    writeFileSync(join(home, 'platform/policy.yaml'), '{}');
    writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
    const object = (names, properties = {}) => ({ type: 'object', required: names,
      properties: Object.fromEntries(names.map((name) => [name, { type: 'string', ...properties[name] }])) });
    const media = (schema) => ({ schema });
    const body = (required, ...schemas) => ({
      ...(required === undefined ? {} : { required }),
      content: Object.fromEntries(schemas.map((schema, i) =>
        [['application/json', 'application/x-www-form-urlencoded'][i], media(schema)])),
    });
    const ref = { $ref: '#/components/requestBodies/Referenced' };
    const q = { name: 'q', in: 'query', required: true, schema: { type: 'string' } };
    const optionalQ = { ...q, required: false };
    const header = (name) => ({ ...q, name, in: 'header' });
    const auth = { $ref: '#/components/parameters/Auth' };
    const cases = {
      noBody: [undefined, ['query q']],
      ignoredHeaders: [undefined, [], [optionalQ, auth, header('Content-Type'), header('Accept')]],
      mixedHeaders: [body(true, object(['id'])), ['query q', 'query Accept', 'header Accept-Encoding', 'body id'],
        [auth, { ...q, name: 'Accept' }, header('Accept-Encoding')]],
      defaultOptional: [body(undefined, object(['id'], { id: { description: 'optionalfieldword' } })), ['query q']],
      explicitOptional: [body(false, object(['id'], { id: { description: 'optionalfieldword' } })), ['query q']],
      single: [body(true, object(['id', 'server'], { server: { readOnly: true } })), ['query q', 'body id']],
      disjoint: [body(true, object(['id']), object(['name'], { name: { description: 'formfieldword' } })), ['query q', 'body']],
      shared: [body(true, object(['id', 'externalId']), object(['id', 'name'], { name: { description: 'formfieldword' } })), ['query q', 'body id']],
      scalar: [body(true, { type: 'string' }), ['query q', 'body']],
      unknownAlternative: [body(true, object(['id']), undefined), ['query q', 'body']],
      referenced: [ref, ['body id', 'body note'], [optionalQ]],
    };
    const referenced = body(true, { allOf: [object(['id']), object(['note', 'server'], { server: { readOnly: true } })] });
    const doc = { openapi: version, info: { title: 'Bodyfixture', version: '1.0.0' },
      components: { parameters: { Auth: header('aUtHoRiZaTiOn') }, requestBodies: { Referenced: referenced } },
      paths: Object.fromEntries(Object.entries(cases).map(([name, [requestBody, , parameters]]) =>
        ['/' + name, { parameters: [q], post: { operationId: name, ...(parameters && { parameters }),
          ...(requestBody && { requestBody }), responses: { 204: { description: 'No content' } } } }])) };
    writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(doc));

    const client = new Client({ name: 'body-input-search', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: home, env }));
    t.after(() => client.close());
    const queries = { bodyfixture: Object.keys(cases), optionalfieldword: ['defaultOptional', 'explicitOptional'],
      formfieldword: ['disjoint', 'shared'] };
    const failures = [];
    let checks = 0;
    const check = (label, actual, expected) => {
      checks++;
      if (!isDeepStrictEqual(actual, expected)) failures.push({ label, actual, expected });
    };
    for (const mode of ['any', 'query']) {
      for (const [query, names] of Object.entries(queries)) {
        const args = mode === 'any' ? ['--any', query] : [query];
        const result = await run(home, 'search', ...args, '--owner', 'provider', '--limit', '50', '--json');
        assert.equal(result.code, 0, result.stderr);
        const report = JSON.parse(result.out);
        const mcp = await client.callTool({ name: 'search_contracts', arguments: {
          owner: 'provider', limit: 50, ...(mode === 'any' ? { anyOf: [[query]] } : { query }),
        } });
        assert.equal(mcp.isError ?? false, false, JSON.stringify(mcp));
        check(mode + ':' + query + ':MCP', mcp.structuredContent, report);
        const rows = new Map(report.results.map((row) => [row.name, row]));
        check(mode + ':' + query + ':results', [...rows.keys()].sort(), [...names].sort());
        for (const name of names)
          check(mode + ':' + query + ':' + name, rows.get(name)?.inputs ?? [], cases[name][1]);
      }
    }
    const { loadCatalog } = await import('../lib/catalog.js');
    const { portalData } = await import('../lib/portal.js');
    const { answer } = await import('../lib/portal-api.js');
    const snapshot = portalData(loadCatalog(home));
    for (const [query, names] of Object.entries(queries)) {
      const response = await answer(snapshot, {}, '/search', new URLSearchParams({ q: query, type: 'operation' }));
      assert.equal(response.status, 200);
      check('portal:' + query, JSON.parse(response.body).items.map((row) => row.name).sort(), [...names].sort());
    }
    assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')));
    console.log('Body input search ' + version + ': ' + (checks - failures.length) + '/' + checks);
    assert.deepEqual(failures, []);
  });
}

test('Code-first contract receipts bind staged contracts to their actual checkout', async (t) => {
  const { run, runWithEnv, home, calls } = await fixture(t);
  const root = join(home, 'mixed');
  mkdirSync(join(root, 'platform'), { recursive: true });
  mkdirSync(join(root, 'specs/graphql'), { recursive: true });
  writeFileSync(join(root, 'platform/policy.yaml'), '');
  const git = async (...args) => new Promise((resolve, reject) => {
    execFile('git', ['-C', root, ...args], (err, out) => err ? reject(err) : resolve(out.trim()));
  });
  await git('init', '-q');
  await git('-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', 'commit', '--allow-empty', '-qm', 'base');
  const spec = join(root, 'specs/graphql/provider.graphql');
  const schema = 'type Query { status: String }\n';
  writeFileSync(spec, schema);
  writeFileSync(join(root, 'specs/graphql/legacy.graphql'), 'type Query { item: String }\n');
  mkdirSync(join(root, 'specs/openapi'), { recursive: true });
  writeFileSync(join(root, 'specs/openapi/rest.yaml'), 'openapi: 3.0.3\ninfo: {title: REST, version: 1.0.0}\npaths:\n  /status:\n    get:\n      operationId: restStatus\n      responses:\n        "200": {description: ok}\n');
  const overlay = join(root, 'specs/openapi/rest.overlay.yaml');
  const overlayText = 'overlay: 1.0.0\ninfo: {title: extension, version: 1.0.0}\nextends: ./rest.yaml\nactions:\n  - target: "$.paths[\'/status\'].get"\n    update: {x-allowed-callers: [consumer]}\n';
  writeFileSync(overlay, overlayText);
  const search = () => run(root, 'search', '--json');
  const same = await search();
  assert.equal(same.code, 0, same.stderr);
  const manifest = join(root, 'ojak-contracts.yaml');
  const declaration = 'contracts:\n  - artifactId: provider-graphql\n    owner: provider\n    type: GRAPHQL\n    path: specs/graphql/provider.graphql\n    source: code-first\n    exporter: fixture@1\n';
  writeFileSync(manifest, declaration);
  assert.match((await search()).stderr, /Missing contract export receipt/);
  assert.match((await run(root, 'check')).stderr, /Missing contract export receipt/);
  assert.match((await run(root, 'impact', '--json')).stderr, /Missing contract export receipt/);
  const sealed = await run(root, 'seal-contracts');
  assert.equal(sealed.code, 0, sealed.stderr);
  assert.deepEqual(JSON.parse((await search()).out), JSON.parse(same.out));
  const receipt = join(root, '.ojak-export.json');
  const initial = readFileSync(receipt, 'utf8');
  assert.deepEqual(JSON.parse(initial).files.map((x) => x.path), [
    'specs/graphql/legacy.graphql', 'specs/graphql/provider.graphql', 'specs/openapi/rest.overlay.yaml', 'specs/openapi/rest.yaml',
  ]);
  writeFileSync(overlay, overlayText.replaceAll('\n', '\r\n'));
  assert.match((await search()).stderr, /Contract export receipt does not match/);
  writeFileSync(overlay, overlayText);
  assert.equal((await run(root, 'seal-contracts')).code, 0);
  assert.equal(readFileSync(receipt, 'utf8'), initial);
  writeFileSync(spec, 'type Query { status: Int }\n');
  assert.match((await search()).stderr, /Contract export receipt does not match/);
  writeFileSync(spec, schema);
  // An unchanged bundle with valid internal digests is not valid for a new revision.
  await git('-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', 'commit', '--allow-empty', '-qm', 'next');
  assert.match((await search()).stderr, /Contract export receipt does not match/);
  assert.equal((await run(root, 'seal-contracts')).code, 0);
  const head = await git('rev-parse', 'HEAD');
  const ci = { CI: 'true', CI_COMMIT_SHA: head, CI_PIPELINE_ID: '1001' };
  assert.match((await runWithEnv(root, ci, 'search', '--json')).stderr, /Contract export receipt does not match/);
  assert.equal((await runWithEnv(root, ci, 'seal-contracts')).code, 0);
  assert.equal((await runWithEnv(root, ci, 'search', '--json')).code, 0);
  assert.match((await runWithEnv(root, { ...ci, CI_PIPELINE_ID: '1002' }, 'search', '--json')).stderr, /Contract export receipt does not match/);
  assert.match((await runWithEnv(root, { ...ci, CI_COMMIT_SHA: 'a'.repeat(40) }, 'seal-contracts')).stderr, /Git checkout does not match/);
  assert.equal((await run(root, 'seal-contracts')).code, 0);
  writeFileSync(manifest, declaration.replace('owner: provider', 'owner: different'));
  assert.match((await search()).stderr, /does not match its staged identity/);
  writeFileSync(manifest, declaration + declaration.slice('contracts:\n'.length));
  assert.match((await search()).stderr, /Duplicate artifact declaration/);
  writeFileSync(manifest, declaration);
  unlinkSync(spec);
  assert.match((await search()).stderr, /Missing declared contract/);
  assert.equal((await run(root, 'seal-contracts')).code, 2);
  assert.deepEqual(calls.filter(([method, path]) => ['POST', 'PUT', 'DELETE'].includes(method) && !path.endsWith('/protocol/openid-connect/token')), []);
});

test('A combined Git revision rejects both prior branch and prior main export bundles', async (t) => {
  const { run, runWithEnv, home, calls } = await fixture(t);
  const root = join(home, 'two-merges');
  mkdirSync(join(root, 'platform'), { recursive: true });
  mkdirSync(join(root, 'specs/openapi'), { recursive: true });
  writeFileSync(join(root, 'platform/policy.yaml'), '');
  const git = async (...args) => new Promise((resolve, reject) => {
    execFile('git', ['-C', root, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args],
      (err, out) => err ? reject(err) : resolve(out.trim()));
  });
  const fields = join(root, 'fields.json'), naming = join(root, 'naming.json');
  const spec = join(root, 'specs/openapi/provider.yaml'), receipt = join(root, '.ojak-export.json');
  writeFileSync(fields, JSON.stringify({ orderId: 'string' }));
  writeFileSync(naming, JSON.stringify({ snake: false }));
  writeFileSync(join(root, 'ojak-contracts.yaml'), 'contracts:\n  - {artifactId: provider-openapi, owner: provider, type: OPENAPI, path: specs/openapi/provider.yaml, source: code-first, exporter: fixture@1}\n');
  await git('init', '-q', '-b', 'main');
  await git('add', 'fields.json', 'naming.json', 'ojak-contracts.yaml');
  await git('commit', '-qm', 'base');
  const base = await git('rev-parse', 'HEAD');
  const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
  // Synthetic producer: the schema exporter and serializer read the checked-out DTO and naming configuration.
  const wireName = (name) => read(naming).snake ? name.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase()) : name;
  const produce = () => {
    const properties = Object.fromEntries(Object.entries(read(fields)).map(([name, type]) => [wireName(name), { type }]));
    const payload = { type: 'object', properties };
    writeFileSync(spec, JSON.stringify({ openapi: '3.0.3', info: { title: 'Provider', version: '1.0.0' }, paths: {
      '/status': { get: { operationId: 'getStatus', responses: { '200': { description: 'ok', content: { 'application/json': { schema: payload } } } } } },
    } }, null, 2) + '\n');
  };
  const serializer = (dto) => Object.fromEntries(Object.keys(read(fields)).map((k) => [wireName(k), dto[k]]));
  const envFor = async (id) => ({ CI: 'true', CI_COMMIT_SHA: await git('rev-parse', 'HEAD'), CI_PIPELINE_ID: String(id) });
  const seal = async (env) => {
    produce();
    const result = await runWithEnv(root, env, 'seal-contracts');
    assert.equal(result.code, 0, result.stderr);
    return { spec: readFileSync(spec), receipt: readFileSync(receipt) };
  };
  await git('checkout', '-qb', 'dto');
  writeFileSync(fields, JSON.stringify({ orderId: 'string', totalAmount: 'integer' }));
  await git('add', 'fields.json');
  await git('commit', '-qm', 'DTO adds total amount');
  const branchBundle = await seal(await envFor(1));
  await git('checkout', '-qb', 'naming', base);
  writeFileSync(naming, JSON.stringify({ snake: true }));
  await git('add', 'naming.json');
  await git('commit', '-qm', 'serializer uses snake case');
  await seal(await envFor(2));
  await git('checkout', '-q', 'main');
  await git('merge', '--no-ff', '-qm', 'merge DTO', 'dto');
  const mainBundle = await seal(await envFor(3));
  await git('merge', '--no-ff', '-qm', 'merge naming policy', 'naming');
  const combined = await envFor(4);
  for (const bundle of [branchBundle, mainBundle]) {
    writeFileSync(spec, bundle.spec);
    writeFileSync(receipt, bundle.receipt);
    assert.match((await runWithEnv(root, combined, 'search', '--json')).stderr, /Contract export receipt does not match/);
  }
  await seal(combined);
  const schema = read(spec).paths['/status'].get.responses['200'].content['application/json'].schema;
  assert.deepEqual(Object.keys(schema.properties).sort(), ['order_id', 'total_amount']);
  const serialized = serializer({ orderId: 'x', totalAmount: 42 });
  assert.deepEqual(serialized, { order_id: 'x', total_amount: 42 });
  assert.deepEqual(Object.keys(schema.properties).sort(), Object.keys(serialized).sort());
  const accepted = await runWithEnv(root, combined, 'search', '--json');
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.deepEqual(calls.filter(([method, path]) => ['POST', 'PUT', 'DELETE'].includes(method) && !path.endsWith('/protocol/openid-connect/token')), []);
});

test('Code-first OpenAPI comparison ignores only representation changes', async () => {
  const { sameContent } = await import(pathToFileURL(join(dirname(realpathSync(cli)), 'lib/specs.js')).href);
  const base = { openapi: '3.0.3', info: { title: 'Fixture', version: '1.0.0' }, paths: {
    '/status': { get: { operationId: 'getStatus', description: 'Current status', 'x-allowed-callers': ['web', 'app'],
      responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'string', enum: ['ready', 'busy'] } } } } } } },
  } };
  const old = { type: 'OPENAPI', content: JSON.stringify(base) };
  const equivalent = { type: 'OPENAPI', authored: { source: 'code-first' }, content: JSON.stringify({ paths: base.paths, info: base.info, openapi: base.openapi }, null, 2) };
  assert.ok(sameContent(old, equivalent));
  assert.ok(sameContent(equivalent, old));
  assert.ok(!sameContent(old, { ...equivalent, authored: { source: 'schema-first' } }));
  for (const mutate of [
    (doc) => { doc.paths['/status'].get.description = 'New description'; },
    (doc) => { doc.paths['/status'].get['x-allowed-callers'] = ['web']; },
    (doc) => { doc.paths['/status'].get.responses['200'].content['application/json'].schema.enum.reverse(); },
    (doc) => { doc.paths['/status'].get.responses['200'].content['application/json'].schema.type = 'integer'; },
  ]) {
    const doc = structuredClone(base); mutate(doc);
    assert.ok(!sameContent(old, { ...equivalent, content: JSON.stringify(doc) }));
  }
  assert.ok(!sameContent(old, { ...equivalent, type: 'GRAPHQL' }));
  assert.ok(!sameContent(old, { ...equivalent, content: 'openapi: [' }));
  // Different mathematical values must not become equal through a lossy JS parser.
  for (const [a, b] of [['9007199254740992', '9007199254740993'], ['1.0000000000000001', '1']]) {
    assert.ok(!sameContent({ ...old, content: `openapi: 3.0.3\nx-number: ${a}` }, { ...equivalent, content: `openapi: 3.0.3\nx-number: ${b}` }));
  }
  assert.ok(!sameContent({ ...old, content: 'x-number: 0.1' }, { ...equivalent, content: '{x-number: 0.1}' }));
});

test('AsyncAPI registry references use parsed values instead of source spelling', async () => {
  const { schemaRefs } = await import(pathToFileURL(join(dirname(realpathSync(cli)), 'lib/specs.js')).href);
  const a = '../json-schema/provider.changed.v1.schema.json', b = '../json-schema/provider.updated.v1.schema.json';
  const header = 'asyncapi: 3.0.0\n';
  const forms = [
    `components:\n  messages:\n    Changed:\n      payload:\n        $ref: ${a}\n`,
    `components:\n  messages:\n    Changed:\n      payload:\n        '$ref': '${a}'\n`,
    `components:\n  messages:\n    Changed:\n      payload:\n        $ref: "${a}"\n`,
    `components: {messages: {Changed: {payload: {$ref: ${a}}}}}\n`,
    `channels: {changed: {messages: {m: {payload: {schemaFormat: 'application/schema+json;version=draft-07', schema: {$ref: "${a}"}}}}}}\n`,
  ];
  for (const text of forms) assert.deepEqual(schemaRefs(header + text), [a], text);
  const doc = { asyncapi: '3.0.0', components: { messages: {
    // A named message or schema field can have the same name as a reserved keyword.
    examples: { payload: { $ref: a }, examples: [{ payload: { $ref: '../json-schema/decoy.json' } }] },
    default: { payload: { type: 'object', properties: { examples: { $ref: b }, default: { $ref: a } },
      example: { $ref: '../json-schema/example.json' } } },
    Alias: { $ref: '#/components/messages/examples' },
  } }, 'x-data': { $ref: '../json-schema/extension.json' }, description: '$ref: ../json-schema/prose.json' };
  assert.deepEqual(schemaRefs(JSON.stringify(doc)), [a, b]);
  assert.deepEqual(schemaRefs(header + '# $ref: ../json-schema/comment.json\n' + forms[0]), [a]);
  assert.deepEqual(schemaRefs(header + 'components: { messages: { a: { $ref: "#/components/messages/Other" } } }\n'), []);
});

test('A sealed event export with a missing reference stops before registry mutation', async (t) => {
  const { run, home, calls } = await fixture(t);
  for (const dir of ['specs/json-schema', 'specs/asyncapi']) mkdirSync(join(home, dir), { recursive: true });
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\n');
  writeFileSync(join(home, 'specs/json-schema/provider.changed.v1.schema.json'), JSON.stringify({ type: 'object', properties: { id: { type: 'string' } } }));
  writeFileSync(join(home, 'specs/asyncapi/provider.yaml'), 'asyncapi: 3.0.0\ninfo: {title: Provider, version: 1.0.0, contact: {name: Fixture}}\nchannels:\n  changed:\n    address: commerce.provider.changed.v1\n    description: Fixture\n    messages: {Changed: {$ref: "#/components/messages/Changed"}}\noperations:\n  publishChanged: {action: send, channel: {$ref: "#/channels/changed"}}\ncomponents:\n  messages:\n    Changed:\n      name: commerce.provider.changed.v1\n      contentType: application/json\n      bindings: {kafka: {key: {type: string, description: id}}}\n      payload: {$ref: "../json-schema/provider.missing.v1.schema.json"}\n');
  writeFileSync(join(home, 'ojak-contracts.yaml'), 'contracts:\n  - {artifactId: commerce.provider.changed.v1, owner: provider, type: JSON, path: specs/json-schema/provider.changed.v1.schema.json, source: code-first, exporter: fixture@1}\n  - {artifactId: provider-asyncapi, owner: provider, type: ASYNCAPI, path: specs/asyncapi/provider.yaml, source: code-first, exporter: fixture@1}\n');
  const git = async (...args) => new Promise((resolve, reject) => execFile('git', ['-C', home, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], (err, out) => err ? reject(err) : resolve(out.trim())));
  await git('init', '-q'); await git('commit', '--allow-empty', '-qm', 'fixture');
  const seal = await run(home, 'seal-contracts'); assert.equal(seal.code, 0, seal.stderr);
  const missing = await run(home, 'publish');
  assert.equal(missing.code, 2, missing.stdout + missing.stderr);
  assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')), JSON.stringify(calls));
  assert.match(missing.stderr, /Refers to a schema that is not published: \.\.\/json-schema\/provider\.missing\.v1\.schema\.json/);
});

test('Code-first GraphQL comparison ignores only GraphQL ignored characters', async () => {
  const { sameContent } = await import(pathToFileURL(join(dirname(realpathSync(cli)), 'lib/specs.js')).href);
  const old = { type: 'GRAPHQL', content: '"""\nStatus\n  details\n"""\ntype Query { status(format: String = "short"): String! count: Int }' };
  const equivalent = { type: 'GRAPHQL', authored: { source: 'code-first' }, content: '\uFEFF# Exported schema\n"""\n    Status\n      details\n"""\ntype Query {\n  status( format: String = "short" ): String!, # comment\n  count: Int\n}' };
  assert.ok(sameContent(old, equivalent));
  assert.ok(sameContent(equivalent, old));
  assert.ok(!sameContent(old, { ...equivalent, authored: { source: 'schema-first' } }));
  for (const content of [
    equivalent.content.replace('Status', 'Other'),
    equivalent.content.replace('"short"', '"long"'),
    equivalent.content.replace('String!,', 'String,'),
    equivalent.content.replace('count: Int', 'count: Float'),
    equivalent.content.replace('count: Int', 'count: Int @deprecated(reason: "old")'),
    '"""\nStatus\n  details\n""" type Query { count: Int status(format: String = "short"): String! }',
    'type Query {',
  ]) assert.ok(!sameContent(old, { ...equivalent, content }), content);
});

test('A sealed GraphQL re-export keeps the registered consumer lock and deployment version', async (t) => {
  const { run, runWithEnv, home, state, env, calls } = await fixture(t);
  mkdirSync(join(home, 'specs/graphql'), { recursive: true });
  mkdirSync(join(home, 'consumer'));
  writeFileSync(join(home, 'ojak.yaml'), 'service: example\n');
  writeFileSync(join(home, 'consumer/ojak.yaml'), 'service: consumer\nlanguage: typescript\noutput: src\nuses:\n  example:\n    graphql: consumer/read.graphql\n');
  writeFileSync(join(home, 'consumer/read.graphql'), 'query Read { status }\n');
  const original = '"Status" type Query { status: String! count: Int }';
  const file = join(home, 'specs/graphql/example.graphql');
  state.graphql = original;
  state.graphqlImpact = { published: true };
  state.exactVersionLookup = true;
  writeFileSync(file, original);
  const git = async (...args) => new Promise((resolve, reject) => execFile('git', ['-C', home, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], (err, out) => err ? reject(err) : resolve(out.trim())));
  await git('init', '-q'); await git('commit', '--allow-empty', '-qm', 'initial');
  const update = await run(home, 'update', 'consumer');
  assert.equal(update.code, 0, update.stderr + update.out);
  const lock = join(home, 'consumer/ojak.lock.json'), first = readFileSync(lock, 'utf8');
  assert.equal(JSON.parse(first).contracts['example-graphql'].version, '1');
  writeFileSync(join(home, 'ojak-contracts.yaml'), 'contracts:\n  - {artifactId: example-graphql, owner: example, type: GRAPHQL, path: specs/graphql/example.graphql, source: code-first, exporter: fixture@1}\n');
  writeFileSync(file, '# exported by fixture\n"Status"\ntype Query {\n status: String!,\n count: Int\n}\n');
  const ci = { CI: 'true', GITHUB_SHA: await git('rev-parse', 'HEAD'), GITHUB_RUN_ID: '123' };
  assert.equal((await runWithEnv(home, ci, 'seal-contracts')).code, 0);
  const check = await runWithEnv(home, ci, 'check', 'consumer');
  assert.equal(check.code, 0, check.stderr + check.out);
  const misleadingNotice = /not published|new versions are available|specs in this repository differ/i.test(check.out);
  assert.equal(readFileSync(lock, 'utf8'), first);
  const lookup = await new Promise((resolve, reject) => execFile(process.execPath, ['--input-type=module', '-e', `import { contracts, versionOfContent } from ${JSON.stringify(pathToFileURL(join(dirname(realpathSync(cli)), 'lib/registry.js')).href)}; console.log(await versionOfContent(contracts(process.argv[1])[0]));`, join(home, 'specs')], { cwd: home, env: { ...env, ...ci }, timeout: 20000 }, (err, out, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(out.trim())));
  assert.deepEqual({ misleadingNotice, lookup }, { misleadingNotice: false, lookup: '1' });
  assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token') || path.endsWith('/versions')));
});

test('A sealed OpenAPI re-export keeps the registered consumer lock and deployment version', async (t) => {
  const { run, runWithEnv, home, state, calls, env } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'consumer'));
  writeFileSync(join(home, 'consumer/ojak.yaml'), 'service: consumer\nlanguage: typescript\nclient: fetch\noutput: src/api\nuses:\n  provider:\n    apis:\n      getStatus: [status]\n');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\n');
  const doc = { openapi: '3.0.3', info: { title: 'Provider', version: '1.0.0', contact: { name: 'Fixture' } }, servers: [{ url: 'http://localhost:8080' }], paths: {
    '/status': { get: { operationId: 'getStatus', responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'object', properties: { status: { type: 'string' } } } } } } } } },
  } };
  state.contract = doc;
  state.meaningAfter = doc;
  state.publishedContract = true;
  state.exactVersionLookup = true;
  const file = join(home, 'specs/openapi/provider.yaml');
  writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
  const git = async (...args) => new Promise((resolve, reject) => execFile('git', ['-C', home, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], (err, out) => err ? reject(err) : resolve(out.trim())));
  await git('init', '-q');
  await git('commit', '--allow-empty', '-qm', 'initial');
  const update = await run(home, 'update', 'consumer');
  assert.equal(update.code, 0, update.stderr + update.out);
  const lock = join(home, 'consumer/ojak.lock.json'), first = readFileSync(lock, 'utf8');
  assert.equal(JSON.parse(first).contracts['provider-openapi'].version, '1');
  writeFileSync(join(home, 'ojak-contracts.yaml'), 'contracts:\n  - {artifactId: provider-openapi, owner: provider, type: OPENAPI, path: specs/openapi/provider.yaml, source: code-first, exporter: fixture@1}\n');
  writeFileSync(file, JSON.stringify({ paths: doc.paths, servers: doc.servers, info: doc.info, openapi: doc.openapi }) + '\n');
  const ci = { CI: 'true', GITHUB_SHA: await git('rev-parse', 'HEAD'), GITHUB_RUN_ID: '123' };
  assert.equal((await runWithEnv(home, ci, 'seal-contracts')).code, 0);
  const check = await runWithEnv(home, ci, 'check', 'consumer');
  assert.equal(check.code, 0, check.stderr + check.out);
  const misleadingNotice = /not published|new versions are available|specs in this repository differ/i.test(check.out);
  assert.equal(readFileSync(lock, 'utf8'), first);
  // The deployment recorder uses this registry lookup, not the export receipt digest.
  const lookup = await new Promise((resolve, reject) => execFile(process.execPath, ['--input-type=module', '-e', `import { contracts, versionOfContent } from ${JSON.stringify(pathToFileURL(join(dirname(realpathSync(cli)), 'lib/registry.js')).href)}; console.log(await versionOfContent(contracts(process.argv[1])[0]));`, join(home, 'specs')], { cwd: home, env: { ...env, ...ci }, timeout: 20000 }, (err, out, stderr) => err ? reject(new Error(stderr || err.message)) : resolve(out.trim())));
  assert.deepEqual({ misleadingNotice, lookup }, { misleadingNotice: false, lookup: '1' });
  assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token') || path.endsWith('/versions')));
});

test('Impact refuses an older JSON-looking YAML Overlay version without mutating the registry', async (t) => {
  const { run, home, state, calls } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\n');
  const doc = { openapi: '3.0.3', info: { title: 'Provider', version: '1.0.0', contact: { name: 'Fixture' } }, servers: [{ url: 'http://localhost:8080' }], paths: {
    '/status': { get: { operationId: 'getStatus', responses: { '200': { description: 'OK' } } } },
  } };
  const source = JSON.stringify(doc);
  writeFileSync(join(home, 'specs/openapi/provider.yaml'), source);
  writeFileSync(join(home, 'specs/openapi/provider.overlay.yaml'), "overlay: 1.0.0\ninfo: {title: Fixture, version: 1.0.0}\nextends: ./provider.yaml\nactions:\n  - target: \"$.paths['/status'].get\"\n    update: {x-allowed-callers: [consumer]}\n");
  state.contract = source.replace('"operationId":"getStatus"', 'x-allowed-callers: [ consumer ], "operationId":"getStatus"');
  state.meaningAfter = doc;
  state.publishedContract = true;
  const reject = async (execute) => {
    const result = await execute(home, 'impact', '--env', 'prod', '--json');
    assert.equal(result.code, 2, JSON.stringify({ result, calls, stored: state.contract }));
    assert.match(result.stderr, /Published OpenAPI provider-openapi version 1.*flow-style YAML.*registry administrator/);
    assert.equal(result.out, '');
  };
  await new Promise((resolve, reject) => execFile('git', ['-C', home, 'init', '-q'], (err) => err ? reject(err) : resolve()));
  await new Promise((resolve, reject) => execFile('git', ['-C', home, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'fixture'], (err) => err ? reject(err) : resolve()));
  await reject(run);
  writeFileSync(join(home, 'ojak-contracts.yaml'), 'contracts:\n  - {artifactId: provider-openapi, owner: provider, type: OPENAPI, path: specs/openapi/provider.yaml, source: code-first, exporter: fixture@1}\n');
  assert.equal((await run(home, 'seal-contracts')).code, 0);
  await reject(run);
  assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')), JSON.stringify(calls));
});

test('TypeScript response preprocessing terminates on recursive collections without losing schema constraints', async () => {
  const { parameters } = await import('../lib/parameters.js');
  const { forGenerator } = await import('../lib/safety.js');
  const { forLanguage } = await import('../lib/contracts/shapes.js');
  const ref = (name) => ({ $ref: '#/components/schemas/' + name });
  const date = { type: 'string', format: 'date' };
  const schemas = {
    Nested: { type: 'array', items: ref('Nested'), minItems: 0, maxItems: 4 },
    Map: { type: 'object', additionalProperties: ref('Map'), maxProperties: 3 },
    Left: { type: 'array', items: ref('Right'), maxItems: 2 },
    Right: { type: 'object', additionalProperties: ref('Left'), maxProperties: 2 },
    Node: { type: 'object', properties: { children: { type: 'array', items: ref('Node') } } },
    Date: date,
    Dates: { type: 'array', items: ref('Date'), maxItems: 2 },
    DateMap: { type: 'object', additionalProperties: ref('Dates'), maxProperties: 3 },
  };
  const roots = ['Nested', 'Map', 'Left', 'Right', 'Node', 'Dates', 'Dates', 'DateMap'];
  const source = {
    openapi: '3.1.0', info: { title: 'Example', version: '1' }, components: { schemas },
    paths: Object.fromEntries(roots.map((name, index) => ['/value'+index, { get: {
      operationId: 'getValue'+index, responses: { 200: { description: 'OK', content: { 'application/json': { schema: ref(name) } } } },
    } }])),
  };
  const original = structuredClone(source);
  const prepared = (language) => parameters(forLanguage(forGenerator(source), language), language).doc;
  const responses = (doc) => Object.values(doc.paths).map((path) => path.get.responses[200].content['application/json'].schema);
  const ts = prepared('typescript'), shaped = responses(ts);
  assert.deepEqual(shaped.slice(0, 5), roots.slice(0, 5).map(ref));
  assert.deepEqual(ts.components.schemas, schemas);
  const dates = { type: 'array', items: { type: 'string', description: 'YYYY-MM-DD' }, maxItems: 2 };
  assert.deepEqual(shaped.slice(5), [dates, dates, { type: 'object', additionalProperties: dates, maxProperties: 3 }]);
  for (const lang of ['java', 'browser']) assert.deepEqual(responses(prepared(lang)), roots.map(ref), lang);
  assert.deepEqual(source, original);
});

test('TypeScript generation diagnoses unsupported recursive collection aliases and compiles supported clients', async (t) => {
  const { runWithEnv, home, calls } = await fixture(t);
  const run = (...args) => runWithEnv(home, { XDG_CACHE_HOME: process.env.XDG_CACHE_HOME ?? home }, ...args);
  const ref = (name) => ({ $ref: '#/components/schemas/' + name });
  const schemas = {
    Nested: { type: 'array', items: ref('Nested'), maxItems: 4 },
    RecursiveMap: { type: 'object', additionalProperties: ref('RecursiveMap'), maxProperties: 3 },
    Left: { type: 'array', items: ref('Right') },
    Right: { type: 'object', additionalProperties: ref('Left') },
    TreeNode: { type: 'object', properties: { children: { type: 'array', items: ref('TreeNode') } } },
    Day: { type: 'string', format: 'date' },
    Dates: { type: 'array', items: ref('Day') },
  };
  const roots = ['Nested', 'RecursiveMap', 'Left', 'TreeNode', 'Dates'];
  const source = JSON.stringify({
    openapi: '3.1.0', info: { title: 'Fixture', version: '1.0.0', contact: { name: 'Fixture' } }, components: { schemas },
    servers: [{ url: 'http://localhost:8080/provider' }],
    paths: Object.fromEntries(roots.map((name) => ['/'+name.toLowerCase(), { get: {
      operationId: 'get'+name, responses: { 200: { description: 'OK', content: { 'application/json': { schema: ref(name) } } } },
    } }])),
  });
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, '.git'));
  mkdirSync(join(home, 'consumer'));
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\n');
  const spec = join(home, 'specs/openapi/provider.yaml'), config = join(home, 'consumer/ojak.yaml');
  writeFileSync(spec, source);
  writeFileSync(join(home, 'consumer/package.json'), '{"type":"module"}');
  const configure = (names, client = '', output = 'src/api') => writeFileSync(config,
    `service: consumer\nlanguage: typescript\n${client}output: ${output}\nuses:\n  provider:\n    apis:\n${names.map((name) => '      get'+name+': all').join('\n')}\n`);
  for (const name of roots.slice(0, 3)) {
    configure([name]);
    const failure = await run('update', 'consumer', '--local');
    assert.equal(failure.code, 2, JSON.stringify(failure));
    assert.match(failure.stderr, new RegExp('provider-openapi get'+name+' response 200.*recursive collection schema'));
    assert.match(failure.stderr, /client: fetch/);
    assert.throws(() => readFileSync(join(home, 'consumer/ojak.lock.json')), { code: 'ENOENT' });
  }
  const compile = async (file, text) => {
    writeFileSync(join(home, 'consumer', file), text);
    const tsc = fileURLToPath(new URL('../node_modules/.bin/tsc', import.meta.url));
    await new Promise((resolve, reject) => execFile(tsc, ['--noEmit', '--strict', '--skipLibCheck', '--module', 'esnext', '--moduleResolution', 'bundler', '--target', 'es2022', '--lib', 'ES2022', '--types', 'node', '--typeRoots', fileURLToPath(new URL('../node_modules/@types', import.meta.url)), '--allowImportingTsExtensions', file],
      { cwd: join(home, 'consumer'), timeout: 30000 }, (err, stdout, stderr) => err ? reject(new Error(stdout + stderr || err.message)) : resolve()));
  };
  configure(roots.slice(0, 3), 'client: fetch\n');
  const orval = await run('update', 'consumer', '--local');
  assert.equal(orval.code, 0, JSON.stringify(orval));
  await compile('orval-check.ts', `import { getNested, getRecursiveMap, getLeft } from './src/api/provider/generated/index';
import type { Nested, RecursiveMap, Left } from './src/api/provider/generated/model';
const nested: Nested = [[], [[]]], map: RecursiveMap = { x: {} }, left: Left = [{ x: [] }];
// @ts-expect-error A recursive array cannot contain a number.
const wrongNested: Nested = [42];
// @ts-expect-error A recursive map must contain recursive maps.
const wrongMap: RecursiveMap = { x: 42 };
// @ts-expect-error The alternating map must contain arrays.
const wrongLeft: Left = [{ x: 42 }];
const a: Promise<Nested> = getNested(), b: Promise<RecursiveMap> = getRecursiveMap(), c: Promise<Left> = getLeft();
// @ts-expect-error The API itself retains its recursive return type.
const wrongApi: Promise<string> = getNested();
`);
  configure(roots.slice(3), '', 'src/native');
  const supported = await run('update', 'consumer', '--local');
  assert.equal(supported.code, 0, JSON.stringify(supported));
  await compile('native-check.ts', `import { ProviderApi } from './src/native/provider/generated/apis/ProviderApi.ts';
import type { TreeNode } from './src/native/provider/generated/models/TreeNode.ts';
const tree: TreeNode = { children: [{ children: [] }] };
// @ts-expect-error Child elements are recursive objects.
const wrong: TreeNode = { children: [42] };
declare const api: ProviderApi;
const a: Promise<TreeNode> = api.getTreeNode(), b: Promise<Array<string>> = api.getDates();
// @ts-expect-error Dates returned by this endpoint are strings.
const wrongApi: Promise<number[]> = api.getDates();
`);
  assert.equal(readFileSync(spec, 'utf8'), source);
  assert.ok(calls.every(([method, path]) => method === 'GET' || path.endsWith('/protocol/openid-connect/token')), JSON.stringify(calls));
});

test('CLI and MCP block a Protobuf writer that can overwrite deployed oneof members', async (t) => {
  const { run, home, state, env, calls } = await fixture(t);
  const id = 'commerce.mockfixture.changed.v1', fields = 'string a=1; string b=2;';
  const proto = body => 'syntax="proto3"; package commerce.mockfixture.v1; message Changed {' + body + '}';
  mkdirSync(join(home, 'specs/proto/commerce/mockfixture/v1'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: mockfixture\nlanguage: typescript\noutput: src\n');
  writeFileSync(join(home, 'specs/proto/commerce/mockfixture/v1/changed.proto'), proto(fields));
  state.protoImpact = { id, content: proto('oneof choice {' + fields + '}') };
  const revision = (revision, selection) => ({
    service: 'consumer', env: 'prod', revision, consumes: { [id]: '1' }, provides: {},
    uses: { apis: [], events: selection ? { [id]: selection } : {}, queries: [] },
  });
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  state.record = { service: 'consumer', env: 'prod', running: [revision('both', ['a', 'b']), revision('one', ['a']), revision('all', 'all'), revision('unknown')] };
  const result = await run(home, 'impact', '--env', 'prod', '--json');
  assert.equal(result.code, 1, result.stderr + JSON.stringify(calls));
  const report = JSON.parse(result.out), contract = report.contracts.find(c => c.id === id);
  assert.ok(contract, JSON.stringify(report));
  assert.equal(contract.registryViolations, undefined);
  const users = Object.fromEntries(contract.users.map(u => [u.revision, u]));
  assert.deepEqual(users.both.problems.filter(p => p.level === 'block').map(p => p.path).sort(), ['a', 'b']);
  assert.equal(users.both.breaks, true);
  assert.equal(users.one.breaks, false);
  assert.equal(users.all.unsure, 'all');
  assert.equal(users.unknown.unsure, 'undeclared');
  assert.equal(report.safe, false);
  const client = new Client({ name: 'proto-oneof-impact', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  const mcp = await client.callTool({ name: 'check_impact', arguments: { env: 'prod' } });
  assert.deepEqual(mcp.structuredContent, report, JSON.stringify(mcp.content));
});

const itemResponse = type => ({ description: 'OK', content: { 'application/json': {
  schema: { type: 'object', required: ['v'], properties: { v: { type } } },
} } });
for (const [change, responses, problemPath] of [
  ['a removed HTTP 200 override against the remaining 2XX response', { '2XX': itemResponse('integer') }, 'getItem response.v'],
  ['an OpenAPI 3.1 response widened to true', { 200: { description: 'OK', content: { 'application/json': { schema: true } } }, '2XX': itemResponse('integer') }, 'getItem response'],
]) test(`CLI and MCP check ${change}`, async (t) => {
  const { run, home, env, state } = await fixture(t);
  mkdirSync(join(home, 'specs/openapi'), { recursive: true });
  mkdirSync(join(home, 'platform'));
  writeFileSync(join(home, 'platform/policy.yaml'), '{}');
  writeFileSync(join(home, 'ojak.yaml'), 'service: provider\nlanguage: typescript\noutput: src\n');
  mkdirSync(join(home, 'future'));
  writeFileSync(join(home, 'future/ojak.yaml'), 'service: future\nlanguage: typescript\noutput: src\nuses:\n  provider:\n    apis:\n      getItem: [v]\n');
  const spec = responses => ({
    openapi: '3.1.1', info: { title: 'Items', version: '1.0.0' },
    paths: { '/items': { get: { operationId: 'getItem', responses } } },
  });
  state.contract = spec({ 200: itemResponse('string'), '2XX': itemResponse('integer') });
  state.meaningAfter = spec(responses);
  state.publishedContract = true;
  writeFileSync(join(home, 'specs/openapi/provider.yaml'), JSON.stringify(state.meaningAfter));
  state.artifacts = { artifacts: [{ artifactId: 'prod.consumer' }], count: 1 };
  state.record = { service: 'consumer', env: 'prod', running: [
    { service: 'consumer', env: 'prod', revision: 'v1', consumes: { 'provider-openapi': '1' }, provides: {},
      uses: { apis: [{ id: 'provider-openapi', operations: ['getItem'], fields: { getItem: ['v'] } }], events: {}, queries: [] } },
  ] };
  const client = new Client({ name: 'response-impact', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, cwd: home }));
  t.after(() => client.close());
  const gate = await run(home, 'can-i-deploy', 'provider', '--env', 'prod', '--json');
  const report = JSON.parse(gate.out);
  const mcp = await client.callTool({ name: 'can_i_deploy', arguments: { service: 'provider', env: 'prod' } });
  assert.deepEqual(mcp.structuredContent, report);
  assert.deepEqual([gate.code, report.checked, report.verdict, report.allowed], [1, 1, 'INCOMPATIBLE', false]);
  const result = await run(home, 'impact', '--env', 'prod', '--json');
  const impact = JSON.parse(result.out);
  const checked = await client.callTool({ name: 'check_impact', arguments: { env: 'prod' } });
  assert.deepEqual(checked.structuredContent, impact);
  assert.equal(result.code, 1);
  const users = impact.contracts.find(c => c.id === 'provider-openapi').users;
  const current = users.find(u => u.service === 'consumer'), future = users.find(u => u.service === 'future');
  assert.equal(current.breaks, true);
  assert.deepEqual(current.problems.map(p => p.path), [problemPath]);
  assert.deepEqual([future.breaks, future.problems], [false, []]);
  assert.deepEqual(future.problemsWhenDeployed.map(p => p.path), [problemPath]);
});
