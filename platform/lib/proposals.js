// 포털에 보여 줄 제안. 제안한 스펙을 등록된 최신 스펙과 비교해 어떤 API가 달라졌는지 찾는다.
import { pointed } from './contracts/openapi.js';
import { fetchContract, proposals, versionOfContent } from './registry.js';
import { parsed as parse } from './yamldoc.js';

/** published는 지금 등록된 계약(ID → 계약)이다. 검토 중인 제안이 앞에, 그 안에서는 새 제안이 앞에 온다. */
export async function openProposals(published) {
  const found = await Promise.all((await proposals()).map(async (p) => {
    // 병합한 뒤 구현을 마치며 스펙이 더 바뀌어도, 제안한 내용이 등록된 적이 있으면 반영된 것이다.
    const after = await fetchContract(p.id, p.version), merged = Boolean(await versionOfContent(after));
    let mock, changes = [], broken = false;
    if (after.type === 'OPENAPI') {
      // 읽을 수 없는 제안 하나가 다른 제안을 가리지 않는다.
      try {
        const { info } = parse(after.content);
        mock = `/rest/${encodeURIComponent(info.title)}/${info.version}-${p.proposal}`;
        if (!merged) changes = operationChanges(published.get(p.id)?.content ?? '', after.content);
      } catch { broken = true; }
    }
    return { name: p.proposal, contract: p.id, service: after.owner ?? p.id.replace(/-(openapi|asyncapi|graphql)$/, ''), revision: p.revision, at: p.at, url: p.url, merged, mock, changes, broken };
  }));
  return found.sort((a, b) => Number(a.merged) - Number(b.merged) || b.at.localeCompare(a.at));
}

/** 참조하는 스키마까지 견주어 어떤 API가 달라졌는지 찾는다. */
export function operationChanges(before, after) {
  const old = operations(before), next = operations(after), changes = [];
  for (const [id, op] of next) if (!old.has(id)) changes.push({ kind: 'Added', id, summary: op.summary }); else if (old.get(id).text !== op.text) changes.push({ kind: 'Changed', id, summary: op.summary });
  for (const [id, op] of old) if (!next.has(id)) changes.push({ kind: 'Removed', id, summary: op.summary });
  return changes;
}

/** node와 node가 참조하는 스키마의 내용. 스키마만 바뀌어도 달라진다. */
export function contentOf(doc, node) {
  const seen = new Set(), parts = [];
  const visit = (one) => {
    const json = JSON.stringify(one);
    parts.push(json);
    for (const [, ref] of json.matchAll(/"\$ref":"(#\/[^"]+)"/g)) if (!seen.has(ref)) { seen.add(ref); visit(pointed(doc, ref) ?? null); }
  };
  visit(node);
  return parts.join('\n');
}

function operations(text) {
  const doc = (text && parse(text)) || {}, found = new Map();
  for (const [path, item] of Object.entries(doc.paths ?? {})) for (const [method, op] of Object.entries(item)) {
    if (op?.operationId) found.set(op.operationId, { summary: op.summary ?? op.operationId, text: `${method} ${path}\n${contentOf(doc, [item.parameters ?? [], op])}` });
  }
  return found;
}
