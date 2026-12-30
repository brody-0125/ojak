// A receipt binds build-produced contracts to a checkout and the actual staged bytes.
// It is not a signature or proof that a build tool ran successfully.
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fail } from './fail.js';
import { sourcePipeline } from './ci.js';
import { escapes } from './paths.js';
import { readYaml } from './yamldoc.js';

export const SOURCE_FILE = 'ojak-contracts.yaml', RECEIPT_FILE = '.ojak-export.json';
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const nonempty = (x) => typeof x === 'string' && !!x.trim();

function localFile(root, path) {
  if (escapes(root, root, path) || !lstatSync(join(root, path)).isFile()) fail(`Expected a regular repository file: ${path}`);
  return readFileSync(join(root, path));
}

export function declarations(specs) {
  const root = dirname(resolve(specs)), file = join(root, SOURCE_FILE), receipt = join(root, RECEIPT_FILE);
  if (!existsSync(file)) {
    if (existsSync(receipt)) fail(`Found ${RECEIPT_FILE} without ${SOURCE_FILE}. Remove the obsolete receipt or restore the declarations.`);
    return null;
  }
  const bytes = localFile(root, SOURCE_FILE), doc = readYaml(bytes.toString('utf8'), SOURCE_FILE);
  if (!object(doc) || Object.keys(doc).some((k) => k !== 'contracts') || !Array.isArray(doc.contracts)) fail(`${SOURCE_FILE}: expected a contracts list.`);
  const entries = new Map();
  for (const row of doc.contracts) {
    if (!object(row) || Object.keys(row).some((k) => !['artifactId', 'type', 'owner', 'path', 'source', 'exporter'].includes(k)) ||
        !['artifactId', 'type', 'owner', 'path'].every((k) => nonempty(row[k])) ||
        !['schema-first', 'code-first'].includes(row.source) ||
        (row.source === 'code-first' ? !nonempty(row.exporter) : row.exporter !== undefined))
      fail(`${SOURCE_FILE}: each contract needs artifactId, type, owner, path and source; code-first also needs exporter.`);
    if (entries.has(row.artifactId)) fail(`${SOURCE_FILE}: Duplicate artifact declaration: ${row.artifactId}`);
    entries.set(row.artifactId, row);
  }
  return { root, receipt, entries, digest: digest(bytes), generated: [...entries.values()].some((x) => x.source === 'code-first') };
}

export function capture(policy, hashes, path, read) {
  if (!policy?.generated) return read();
  const bytes = localFile(policy.root, `specs/${path}`);
  hashes.set(`specs/${path}`, digest(bytes));
  return bytes.toString('utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
}

function revision(root, expected, ci) {
  const result = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const head = result.status === 0 && result.stdout.trim();
  if (!head || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) fail('Cannot determine the source revision. Seal contracts in a Git checkout.');
  if ((ci && !expected) || (expected && expected !== head)) fail('The Git checkout does not match the CI source revision.');
  return head;
}

export function verifySources(policy, contracts, hashes, { seal = false, env = process.env } = {}) {
  if (!policy) {
    if (seal) fail(`No ${SOURCE_FILE} with code-first declarations.`);
    return;
  }
  const found = new Map();
  for (const c of contracts) {
    if (found.has(c.artifactId)) fail(`Multiple staged contracts have artifact ID ${c.artifactId}.`);
    found.set(c.artifactId, c);
  }
  for (const entry of policy.entries.values()) {
    const c = found.get(entry.artifactId);
    if (!c) fail(`Missing declared contract: ${entry.artifactId}. Export it to ${entry.path} before checking contracts.`);
    if (entry.path !== `specs/${c.file}` || entry.type !== c.type || entry.owner !== c.owner)
      fail(`Declared contract does not match its staged identity: ${entry.artifactId}.`);
  }
  if (!policy.generated) {
    if (seal || existsSync(policy.receipt)) fail('No code-first contracts are declared; remove the obsolete export receipt.');
    for (const id of policy.entries.keys()) found.get(id).authored = { source: 'schema-first' };
    return;
  }
  const pipeline = sourcePipeline(env), sourceRevision = revision(policy.root, pipeline.commit, env.CI);
  if (env.CI && !pipeline.id) fail('Code-first CI requires the current pipeline ID.');
  const expected = {
    version: 1, sourceRevision,
    pipeline: pipeline.id,
    declarationsSha256: policy.digest,
    files: [...hashes].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([path, sha256]) => ({ path, sha256 })),
  };
  if (seal) {
    const temporary = join(policy.root, `.${randomUUID()}.export.tmp`);
    try {
      writeFileSync(temporary, JSON.stringify(expected, null, 2) + '\n', { flag: 'wx' });
      renameSync(temporary, policy.receipt);
    } finally { rmSync(temporary, { force: true }); }
    return expected;
  }
  if (!existsSync(policy.receipt)) fail(`Missing contract export receipt: ${RECEIPT_FILE}. Export and run ojak seal-contracts in the producer job.`);
  let receipt;
  try { receipt = JSON.parse(localFile(policy.root, RECEIPT_FILE)); }
  catch { fail(`Invalid contract export receipt: ${RECEIPT_FILE}.`); }
  if (!isDeepStrictEqual(expected, receipt)) fail('Contract export receipt does not match the current checkout, pipeline, declarations or staged bytes. Export again for this revision.');
  for (const [id, entry] of policy.entries) {
    const c = found.get(id);
    c.authored = { source: entry.source, ...(entry.source === 'code-first' && { exporter: entry.exporter, sourceRevision, sha256: hashes.get(entry.path) }) };
  }
}
