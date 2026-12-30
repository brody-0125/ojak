// 바꾼 계약이 지금 배포된 누구를 깨뜨리는지 찾고, 먼저 배포할 서비스를 알려 준다.
import { requireReadable } from '../readable.js';
import { readFileSync } from 'node:fs';
import { fieldsOf, owningTeam, usedContracts, usedProposals } from '../catalog.js';
import { policy } from '../policy.js';
import { apiChanges, newlyRequired, pairProblems, typeChanges } from '../compatibility/compat.js';
import { deployed } from './deployments.js';
import { eachLimited } from '../limit.js';
import { deprecatedIn, meaningChanges } from '../compatibility/meaning.js';
import { check, fetchContract, latest, sameContent } from '../registry.js';

/** 배포된 코드가 쓰는 범위. 기록에 없으면 이 저장소의 선언에서 찾는다. */
function deployedUse(catalog, record, id) {
  if (!record.uses) return useOf(catalog, catalog.project(record.service), id);
  const api = record.uses.apis.find((a) => a.id === id), graphql = record.uses.queries.find((q) => q.id === id);
  return api ? { caller: record.service, operations: api.operations, fields: api.fields } : graphql ? { queries: graphql.files } : { fields: record.uses.events?.[id] };
}

/** 이 저장소의 서비스가 전에 배포할 때는 제공했지만 이제 제공하지 않는 계약. 등록된 계약과 비교해도 나오지 않으므로 배포 기록에서 찾는다. */
const withdrawn = (project, running) => [...new Set((running.get(project.name) ?? []).flatMap((r) => Object.keys(r.provides)))].filter((id) => !project.provides.includes(id)).sort();
const GONE = [{ path: 'whole contract', message: 'no longer provided', level: 'block' }];
/** 실행 중인 버전이 여럿이면 어느 버전인지 함께 적는다. */
const named = (records, r) => (records.length > 1 ? { revision: r.revision } : {});

export function useOf(catalog, project, id) {
  const api = project.apis.find((a) => a.id === id);
  if (api) return { caller: project.name, operations: api.operations, fields: api.fields };
  const graphql = project.queries.find((q) => q.id === id);
  return graphql ? { queries: graphql.files.map((file) => ({ file, text: readFileSync(`${catalog.root}/${file}`, 'utf8') })) } : { fields: fieldsOf(project, id) };
}

/** 이 서비스가 쓰는 API와 필드 가운데 제공 서비스가 deprecated로 표시한 것. 계약마다 한 줄이다. */
export const deprecatedUses = (catalog, project) => usedContracts(project).filter((id) => catalog.byId.has(id)).flatMap((id) => {
  const found = deprecatedIn(catalog.byId.get(id), useOf(catalog, project, id));
  return found.length ? [`${id} ${found.slice(0, 5).join(', ')}${found.length > 5 ? ` and ${found.length - 5} more` : ''}`] : [];
});

/** 배포하려는 서비스를 그 환경에 이미 있는 서비스들과 짝지어 본다. 등록하지 않은 변경도 확인하도록 제공 계약은 파일에서 읽는다. */
export async function canIDeploy(catalog, service, env) {
  const me = catalog.project(service), running = await deployed(env), results = [];
  const compare = async (provider, consumerVersion, use) =>
    pairProblems(provider, await fetchContract(provider.artifactId, consumerVersion), use);

  const provided = await eachLimited(me.provides, async (id) => {
    const found = [];
    for (const [name, records] of running) for (const record of records) {
      if (name === service || !record.consumes[id]) continue;
      const user = catalog.local(name), use = deployedUse(catalog, record, id);
      const problems = await compare(catalog.byId.get(id), record.consumes[id], use);
      let advice;
      if (blocking(problems)) {
        const next = user?.lock?.contracts[id]?.version;
        advice = next && next !== record.consumes[id] && !blocking(await compare(catalog.byId.get(id), next, useOf(catalog, user, id)))
          ? `Deploy ${name} first.`
          : record !== records.at(-1) ? `An earlier version ${record.revision} of ${name} is still running. After every instance runs the new version, run ojak retire, or change the contract so that the earlier version can still read it.` : `Update ${name} for the new contract and deploy it first.`;
      }
      found.push({ contract: id, role: 'provider', other: name, ...named(records, record), otherVersion: record.consumes[id], problems, advice });
    }
    return found;
  });
  results.push(...provided.flat());
  for (const id of withdrawn(me, running)) for (const [name, records] of running) for (const record of records) {
    if (name === service || !record.consumes[id]) continue;
    results.push({ contract: id, role: 'provider', other: name, ...named(records, record), otherVersion: record.consumes[id], problems: GONE, advice: `Change ${name} so that it no longer uses this contract, and deploy it first.` });
  }
  for (const u of usedProposals(me)) results.push({ contract: u.id, role: 'consumer', other: catalog.byId.get(u.id)?.owner ?? 'none', problems: [{ path: u.version, message: 'code generated from a proposal that is not merged yet', level: 'block' }], advice: `After the proposal is merged, run ojak update ${service}.` });
  const pending = new Set(usedProposals(me).map((u) => u.id));
  const consumed = await eachLimited(usedContracts(me).filter((x) => !pending.has(x)), async (id) => {
    const results = [];
    const owner = catalog.byId.get(id)?.owner;
    if (!owner) return [{ contract: id, role: 'consumer', other: 'none', problems: [{ path: 'whole contract', message: 'no longer provided', level: 'block' }], advice: `Remove it from ${service}, and run ojak update ${service}.` }];
    const mine = me.lock?.contracts[id]?.version ?? await latest(id);
    const providers = running.get(owner) ?? [];
    if (!providers.length) results.push({ missingDeployment: true, contract: id, role: 'consumer', other: owner, problems: [{ path: owner, message: `not deployed to ${env}`, level: 'block' }], advice: `Deploy ${owner} first.` });
    for (const provider of providers) {
      const version = provider.provides[id], at = { contract: id, role: 'consumer', other: owner, ...named(providers, provider) };
      if (!version) { results.push({ ...at, problems: [{ path: owner, message: `the version deployed to ${env} does not provide it`, level: 'block' }], advice: `Deploy ${owner} first.` }); continue; }
      const problems = await compare(await fetchContract(id, version), mine, useOf(catalog, me, id));
      let advice;
      if (blocking(problems)) {
        // 스펙만 먼저 합의한 API는 제공 서비스가 구현해 배포하면 된다.
        const newest = await latest(id), waiting = (found) => found.filter((x) => !x.draft);
        const ahead = newest !== version ? await compare(await fetchContract(id, newest), mine, useOf(catalog, me, id)) : problems;
        advice = blocking(waiting(ahead)) || (newest === version && !problems.some((x) => x.draft)) ? `Run ojak update ${service} and update your code for the changed contract.`
          : ahead.some((x) => x.draft) ? `Wait until ${owner} implements this API and deploys it.` : `Deploy ${owner} first.`;
      }
      results.push({ ...at, otherVersion: version, problems, advice });
    }
    return results;
  });
  results.push(...consumed.flat());
  return results;
}
/** 전체 필드를 쓴다고 적은 서비스는 깨진다고 나와도 그 필드를 쓰지 않을 수 있다. */
function unsure(use, problems) {
  const read = problems.filter((p) => p.level === 'block' && (use.operations ? / response(\W|$)/.test(p.path) : !use.queries));
  if (!read.length) return undefined;
  const found = read.map((p) => (use.operations ? use.fields?.[p.path.split(' ')[0]] : use.fields)).filter((f) => !Array.isArray(f));
  return found.length ? (found.every((f) => f === 'all') ? 'all' : 'undeclared') : undefined;
}
const UNSURE = { all: 'This service declares that it uses all fields', undeclared: 'This service has not declared the fields it uses' };
export const blocking = (problems) => problems.some((p) => p.level === 'block');

/** 읽을 수 없는 본문의 이유는 등록 규칙 검사가 알려 주므로 타입 목록은 비워 둔다. */
function changedTypes(after, before) {
  try { return typeChanges(after, before); } catch { return []; }
}

const blockers = (problems) => problems.filter((p) => p.level === 'block');
/** 등록된 최신 버전으로 만든 코드가 바뀐 계약에서 깨지는 곳. GraphQL은 쿼리마다 달라 사용자별로만 본다. */
function breaksOf(after, before) {
  try { return after.type === 'OPENAPI' ? blockers(apiChanges(after, before)) : ['JSON', 'PROTOBUF'].includes(after.type) ? blockers(pairProblems(after, before)) : []; } catch { return []; }
}

/** MR에서 바뀐 계약마다 규칙 위반과 사용자를 모은다. */
export async function impact(catalog, env) {
  requireReadable(catalog.own, catalog.draft ? undefined : catalog.docs);
  const [running, rejected] = await Promise.all([deployed(env), check(catalog.contracts, catalog.own)]);
  const violations = new Map(rejected.map((r) => [r.artifactId, r]));
  const changed = (await eachLimited(catalog.own, async (c) => {
    const version = await latest(c.artifactId);
    const before = version && await fetchContract(c.artifactId, version);
    if (!violations.has(c.artifactId) && before && sameContent(before, c)) return undefined;
    // 전체 변경은 계약에, 각 서비스에는 그 서비스가 쓰는 자리의 것만 적는다. 판정과 종료 코드에는 쓰지 않는다.
    const read = meaningChanges(c, before), meaning = read ?? [], breaks = before ? breaksOf(c, before) : [], users = [];
    const seenBy = (use) => (meaning.length ? (meaningChanges(c, before, use) ?? meaning).map((m) => m.key) : []);
    const names = [...catalog.projects.filter((x) => usedContracts(x).includes(c.artifactId)).map((p) => p.name), ...[...running].filter(([, records]) => records.some((r) => r.consumes[c.artifactId])).map(([name]) => name)];
    for (const name of [...new Set(names)].sort()) {
      const records = (running.get(name) ?? []).filter((r) => r.consumes[c.artifactId]);
      if (!records.length) {
        const project = catalog.local(name), use = project && useOf(catalog, project, c.artifactId), keys = use ? seenBy(use) : [];
        // 배포된 것이 없어 지금 깨지지는 않지만, 배포하려면 코드를 먼저 고쳐야 한다.
        const later = before && use && (breaks.length || c.type === 'GRAPHQL') ? blockers(pairProblems(c, before, use)) : [];
        users.push({ name, problems: [], ...(later.length && { later }), ...(keys.length && { meaningChanges: keys }) });
      }
      for (const record of records) {
        const used = record.consumes[c.artifactId], use = deployedUse(catalog, record, c.artifactId);
        const problems = pairProblems(c, await fetchContract(c.artifactId, used), use), wide = unsure(use, problems);
        const keys = seenBy(use);
        users.push({ name, ...named(records, record), deployed: used, problems, ...(wide && { fields: wide }), ...(keys.length && { meaningChanges: keys }) });
      }
    }
    const types = before ? changedTypes(c, before) : [];
    return { id: c.artifactId, type: c.type, owner: c.owner, isNew: !before, violation: violations.get(c.artifactId), users, ...(breaks.length && { breaks }), ...(types.length && { types }), ...(meaning.length && { meaningChanges: meaning }), ...(!read && { meaningUnchecked: true }) };
  })).filter(Boolean);
  // ojak.yaml까지 지운 서비스는 프로젝트가 없다. 저장소가 소유한 서비스로 찾는다.
  for (const name of catalog.draft ? [] : catalog.owned) for (const id of [...new Set([...withdrawn(catalog.local(name) ?? { name, provides: [] }, running), ...catalog.deleted.filter((c) => c.owner === name && c.type !== 'ASYNCAPI').map((c) => c.artifactId)])].sort()) {
    const users = [...running].flatMap(([user, records]) => records.filter((r) => user !== name && r.consumes[id]).map((r) => ({ name: user, ...named(records, r), deployed: r.consumes[id], problems: GONE })));
    changed.push({ id, owner: name, isNew: false, removed: true, users });
  }
  // 깨지는 서비스를 고칠 사람을 찾을 수 있게 담당 팀을 함께 준다.
  for (const { users } of changed) for (const u of users) u.team = owningTeam(catalog, u.name, policy.approval.services);
  return changed;
}
/** 이 저장소의 이벤트 가운데 등록된 최신 버전에 없던 필수 필드를 더한 것 */
export async function requiredInEvents(catalog) {
  const found = await Promise.all(catalog.own.filter((c) => c.type === 'JSON').map(async (c) => {
    const version = await latest(c.artifactId), before = version && await fetchContract(c.artifactId, version);
    const fields = !before || sameContent(before, c) ? [] : newlyRequired(before, c);
    return { id: c.artifactId, fields, days: (catalog.topics.get(c.artifactId)?.kafka.config['retention.ms'] ?? 0) / 86_400_000 };
  }));
  return found.filter((f) => f.fields.length);
}

export const UNCHECKED = 'Meaning changes could not be checked because the content cannot be read. Compare the descriptions yourself.';
/** 설명은 다른 팀이 쓴 글이다. 표와 링크가 깨지거나 만들어지지 않게 코드로 감싼다. */
const quoted = (text) => (text === undefined ? '(none)' : `\`${String(text).replaceAll('`', "'").slice(0, 300)}\``);
const places = (at) => (at.length > 3 ? `${at.slice(0, 3).join(', ')} and ${at.length - 3} more` : at.join(', '));
export function meaningMarkdown(changes) {
  return ['Meaning to check (ojak does not judge descriptions, examples, default values or deprecated marks):', '',
    ...changes.flatMap((m) => [`- ${m.key} ${places(m.at)} (${m.kind}): ${quoted(m.before)} -> ${quoted(m.after)}`,
      ...(m.judgments ?? []).map((j) => `  - ${j.service ?? 'all services'}: ${j.verdict}. ${quoted(j.reason)}${j.checked ? ` (evidence ${j.checked})` : ''}${j.next ? ` Next: ${quoted(j.next)}` : ''}`)])];
}

/** 배포된 서비스는 깨지지 않는데 레지스트리의 호환성 규칙이 거절하는 변경은, 담당자가 이유를 남기고 등록해야 병합할 수 있다. */
export const whenRefused = (c) => (c.violation?.reason.startsWith('Incompatible') && !c.users.some((u) => blocking(u.problems))
  ? `No deployed service breaks. If the change is intended, ask the ojak owners to publish it from this branch right before you merge: ojak publish --allow-breaking ${c.id} --reason '<reason>'. Then run this check again.` : undefined);

/** 한 계약에서 보일 깨지는 변경의 수 */
const MOST = 20;
export function impactMarkdown(changed, env) {
  if (!changed.length) return 'No contract changed.';
  const lines = [`## Impact of contract changes (${env})`, ''];
  for (const c of changed) {
    const broken = c.users.filter((u) => blocking(u.problems)), warned = c.users.filter((u) => u.problems.length).length;
    const verdict = broken.length ? 'BREAKING if deployed' : c.violation ? 'violates a publishing rule' : c.removed ? 'no longer provided' : c.isNew ? 'new contract' : c.meaningChanges ? `no structural break, check meaning (${c.meaningChanges.length})` : warned ? `no structural break, check the warnings (${warned})` : 'safe';
    lines.push(`### ${c.id}: ${verdict}`, '', `Provider: ${c.owner}`);
    if (c.violation) lines.push('', `Why the registry refuses to publish it: ${c.violation.reason.replace(/^Incompatible artifact: .*incompatible diffs: \{(\d+)\}.*$/s, '$1 incompatible change(s)')}`, ...c.violation.causes.map((x) => `- ${x}`));
    if (c.breaks) lines.push('', 'Breaks code generated from the published version:', '', ...c.breaks.slice(0, MOST).map((p) => `- ${p.path}: ${p.message}`), ...(c.breaks.length > MOST ? [`- and ${c.breaks.length - MOST} more. To see them all, add --json`] : []));
    if (c.users.length) {
      lines.push('', '| Consumer | Team | Deployed version | Result |', '| --- | --- | --- | --- |');
      for (const u of c.users) lines.push(`| ${u.name}${u.revision ? ` (${u.revision})` : ''} | ${u.team ?? 'unknown'} | ${u.deployed ?? 'not deployed'} | ${u.problems.map((p) => `${p.level === 'block' ? 'BREAKING' : 'WARNING'}: ${p.path} ${p.message}`).concat(u.later ? `Not affected now. Before you deploy it, change its code: ${u.later.map((p) => `${p.path} ${p.message}`).join(', ')}` : [], u.fields ? `${UNSURE[u.fields]}. Check whether it really uses this field` : [], u.meaningChanges ? `Check meaning: ${u.meaningChanges.join(', ')}` : []).join('<br>') || 'OK'} |`);
    }
    if (c.types) lines.push('', 'Changed types:', '', ...c.types.map((t) => `- ${t.path}: was ${t.before.replaceAll('|', 'or')}, now ${t.after.replaceAll('|', 'or')}`));
    if (c.meaningChanges) lines.push('', ...meaningMarkdown(c.meaningChanges));
    if (c.meaningUnchecked) lines.push('', UNCHECKED);
    if (whenRefused(c)) lines.push('', whenRefused(c));
    if (broken.length) lines.push('', `Deployment order: update and deploy ${[...new Set(broken.map((u) => u.name))].join(', ')} for the new contract first, then deploy ${c.owner}.`);
    lines.push('');
  }
  return lines.join('\n');
}
