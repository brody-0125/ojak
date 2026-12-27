import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deployReport } from '../lib/explore.js';
import { deploymentRuns, recordDeployment } from '../lib/deployment/deployments.js';

const blocked = { contract: 'api', other: 'provider', problems: [{ level: 'block', path: 'id', message: 'removed' }] };
const absent = { ...blocked, missingDeployment: true };
for (const [rows, env, verdict, allowed, safe] of [
  [[], 'prod', 'NO_COMPARISONS', true, true],
  [[{ problems: [] }], 'prod', 'COMPATIBLE', true, true],
  [[{ problems: [{ level: 'warn' }] }], 'dev', 'COMPATIBLE', true, true],
  [[blocked], 'prod', 'INCOMPATIBLE', false, false],
  [[blocked], 'dev', 'INCOMPATIBLE', true, false],
  [[absent], 'prod', 'UNKNOWN', false, false],
  [[absent], 'staging', 'UNKNOWN', true, false],
  [[absent, blocked], 'prod', 'INCOMPATIBLE', false, false],
]) test(`${env}: ${verdict}, rows=${rows.length}`, () => {
  const report = deployReport(rows, 'consumer', env);
  assert.deepEqual([report.verdict, report.allowed, report.safe, report.checked], [verdict, allowed, safe, rows.length]);
});
test('Reject unknown environments', () => assert.throws(() => deployReport([], 'consumer', 'typo')));

const run = { service: 'cart', env: 'prod', revision: 'v1', consumes: { 'catalog-openapi': '2' }, provides: {} };
const envelope = (running) => ({ service: 'cart', env: 'prod', running });
const read = (value) => deploymentRuns(value, 'prod', 'cart');

test('Deployment history accepts a retired service, legacy records and current JSON records', () => {
  const uses = { apis: [{ id: 'catalog-openapi', operations: ['getProduct'], fields: { getProduct: ['name'] } }], events: {}, queries: [] };
  const records = [run, { ...run, revision: 'v2', uses }];
  assert.deepEqual(read(envelope([])), []);
  assert.deepEqual(read(JSON.stringify(envelope(records))), records);
});

test('A listed but unreadable or misrouted deployment must not count as zero integrations', () => {
  for (const value of [null, 'not a JSON record', { ...envelope([]), service: 'other' }, envelope({}),
    ...[null, { ...run, env: 'staging' }, { ...run, revision: '' }, { ...run, consumes: [] },
      { ...run, provides: { api: '' } }, { ...run, uses: { apis: [{}], queries: [] } }].map((r) => envelope([r]))]) {
    assert.throws(() => read(value), (e) => e.expected && e.kind === 'UPSTREAM_ERROR' && e.message.includes('cart in prod') && !e.message.includes('not a JSON record'));
  }
});

test('Blank revisions fail before any registry operation', async () => {
  await assert.rejects(recordDeployment({}, 'prod', 'cart', '  '), /revision must not be blank/);
});

test('Invalid locked versions cannot be persisted as unreadable deployment records', async () => {
  for (const version of ['', null, [], 12]) {
    const project = () => ({ apis: [], queries: [], consumes: ['sample'], lock: { contracts: { sample: { version } } } });
    await assert.rejects(recordDeployment({ project }, 'prod', 'cart', 'v1'), /Invalid version for sample in ojak.lock.json/);
  }
});
