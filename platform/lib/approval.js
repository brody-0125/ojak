// 제안 MR을 제공 서비스와 사용 서비스가 모두 승인했는지 확인한다. GitLab 요금제와 상관없이 같은 방법으로 확인한다.
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { owningTeam } from './catalog.js';
import { draftFields } from './compatibility/compat.js';
import { fail } from './fail.js';
import { isBot, mergeRequest, mergeRequestApprovals, mergeRequestPipeline, mergeRequestVersions } from './adapters/gitlab.js';
import { contentOf } from './proposals.js';
import { METHODS } from './readable.js';
import { fetchContract, latest, sameContent } from './registry.js';

export { mergeRequestLink } from './adapters/gitlab.js';

const apis = (doc) => new Map(Object.entries(doc?.paths ?? {}).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((m) => [`${m} ${path}`, { op: item[m], text: contentOf(doc, [item.parameters ?? [], item[m]]) }])));

/** 승인이 필요한 제안을 찾는다. 브랜치 이름이 달라도 구현 전(draft) API를 더하거나 고쳤으면 제안으로 본다. */
export async function findProposal(catalog, branch = '') {
  const named = branch.startsWith('proposal/'), providers = new Set(), consumers = new Set(), unknown = [];
  for (const c of catalog.own) {
    const version = await latest(c.artifactId), before = version && await fetchContract(c.artifactId, version);
    if (before && sameContent(before, c)) continue;
    if (c.type === 'OPENAPI') {
      const published = before && parse(before.content), now = apis(catalog.docs.get(c.artifactId)), old = apis(published);
      const marks = new Map([...now].map(([key, { op }]) => {
        const had = draftFields(published, old.get(key)?.op);
        return [op, [...draftFields(catalog.docs.get(c.artifactId), op)].filter(([path, asked]) => !isDeepStrictEqual(asked, had.get(path))).flatMap(([, asked]) => asked)];
      }));
      // 응답이나 본문의 스키마는 대개 components에 있으므로, API 항목이 그대로여도 참조하는 내용이 바뀌면 바뀐 API다.
      const changed = [...now].filter(([key, { text }]) => text !== old.get(key)?.text).map(([, { op }]) => op);
      const drafts = changed.filter((op) => op['x-draft'] || marks.get(op).length);
      if (!named && !drafts.length) continue;
      const targets = named ? (changed.length ? changed : [...now.values()].map(({ op }) => op)) : drafts;
      for (const op of targets) {
        if (op['x-draft'] && !op['x-draft'].length) unknown.push(op.operationId);
        for (const caller of [...(op['x-draft'] ?? (marks.get(op).length ? [] : op['x-allowed-callers']) ?? []), ...marks.get(op)]) if (caller !== c.owner) consumers.add(caller);
      }
    } else {
      if (!named) continue;
      for (const s of catalog.topics.get(c.artifactId)?.subscribers ?? []) if (s.service !== c.owner) consumers.add(s.service);
    }
    providers.add(c.owner);
  }
  return { providers: [...providers].sort(), consumers: [...consumers].sort(), unknown };
}

/** 지금 내용이 올라온 시각. 리베이스처럼 바뀐 내용이 같은 푸시는 건너뛴다. GitLab Premium이 승인을 초기화하는 기준과 같다. */
export function contentSince(versions) {
  const [head, ...older] = versions;
  let since = head.created_at;
  for (const v of older) {
    if (!head.patch_id_sha || v.patch_id_sha !== head.patch_id_sha) break;
    since = v.created_at;
  }
  return since;
}

export function decide({ sides, author, approvals, since, bots = new Set() }) {
  const at = Date.parse(since), usable = approvals.filter((a) => a.user.username !== author && a.user.state === 'active' && !bots.has(a.user.username));
  const fresh = new Set(usable.filter((a) => Date.parse(a.approved_at) > at).map((a) => a.user.username));
  const stale = new Set(usable.filter((a) => !fresh.has(a.user.username)).map((a) => a.user.username));
  return sides.map(({ role, teams, members }) => {
    const people = members.filter((m) => !bots.has(m)), others = people.filter((m) => m !== author), by = others.filter((m) => fresh.has(m));
    // 승인할 수 있는 사람이 작성자뿐이면 GitLab도 규칙을 통과시킨다. 사람이 한 명도 없는 팀은 통과시키지 않는다.
    return { role, teams, by, stale: others.filter((m) => stale.has(m)), others, noPeople: !people.length, alone: people.length > 0 && !others.length, ok: by.length > 0 || (people.length > 0 && !others.length) };
  });
}

export function sidesOf(catalog, { providers, consumers }, { teams = {}, services = {} } = {}) {
  const side = (role, names) => {
    const found = [...new Set(names.map((s) => owningTeam(catalog, s, services) ?? fail(`The owning team of ${s} is unknown. Add it to approval.services in platform/policy.yaml`)))];
    return { role, teams: found, members: [...new Set(found.flatMap((t) => (teams[t]?.length ? teams[t] : fail(`${t} has nobody who can approve. Add GitLab user names to approval.teams in platform/policy.yaml`))))] };
  };
  return [...providers.map((p) => side(`Provider ${p}`, [p])), ...(consumers.length ? [side(`Consumers ${consumers.join(', ')}`, consumers)] : [])];
}

/** 봇의 승인은 사람의 확인이 아니다. policy.yaml의 approval.bots에 적은 계정과 GitLab이 봇이라고 답한 계정을 뺀다. 확인하지 못하면 멈춘다. */
async function botsAmong(env, names, listed = []) {
  const found = await Promise.all(names.map(async (name) => (listed.includes(name) || await isBot(env, name) ? name : undefined)));
  return new Set(found.filter(Boolean));
}

export async function checkApproval(catalog, policy, env = process.env, wait = 3000) {
  const { id, sourceBranch, head, token } = mergeRequestPipeline(env);
  if (!id) fail('This can only run in an MR pipeline');
  const proposal = await findProposal(catalog, sourceBranch);
  if (!proposal.providers.length) return { needed: false };
  if (proposal.unknown.length) fail(`Name the service that reviews this API in x-draft: ${proposal.unknown.join(', ')}`);
  const sides = sidesOf(catalog, proposal, policy);
  if (!token) fail('The CI variable OJAK_GITLAB_TOKEN is not set, so approvals cannot be checked. If the MR comes from a fork, open it again from a branch of this repository');
  // 이 작업이 읽은 스펙과 MR의 최신 커밋이 같아야 한다. GitLab이 푸시를 처리하는 동안에는 잠시 기다린다.
  let versions;
  for (let i = 0; ; i++) {
    versions = await mergeRequestVersions(env);
    if (versions[0]?.head_commit_sha === head) break;
    if (i === 3) fail('A new commit was pushed after this pipeline. Check the result of the latest pipeline');
    await new Promise((r) => setTimeout(r, wait));
  }
  const [mr, { approved_by: approvals }] = await Promise.all([mergeRequest(env), mergeRequestApprovals(env)]);
  const bots = await botsAmong(env, [...new Set([...sides.flatMap((s) => s.members), ...approvals.map((a) => a.user.username)])], policy.bots);
  return { needed: true, results: decide({ sides, author: mr.author.username, approvals, since: contentSince(versions), bots }) };
}
