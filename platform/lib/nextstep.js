// 고른 API를 프로젝트에 더하는 방법. 그대로 실행할 수 있는 명령이나, 더할 수 없는 이유와 먼저 할 일을 준다.
import { approvalGuide, queryGuide, restricted, serverOnly } from './generation/codegen.js';
import { draftFields, eventSchema, responseSchema } from './compatibility/compat.js';
import { fail, unknownApi } from './fail.js';
import { deprecatedIn, deprecatedNote } from './compatibility/meaning.js';
import { otherVersion } from './names.js';
import { keep } from './contracts/fields.js';
import { PROPOSAL } from './registry.js';
import { teamsInUse, teamsOf } from './events/request.js';

/** 셸이 다르게 읽지 않도록 감싼다. zsh는 따옴표 없는 []를 파일 이름 패턴으로 읽는다. */
const quoted = (text) => (/^[\w.,-]+$/.test(text) ? text : `'${text}'`);
/** 코드를 만든 뒤에 계약이 바뀌었으면 비교하고 갱신하는 방법을 알려 준다. 제안은 검토하는 동안 자주 바뀌므로 ojak check에 맡긴다. */
function outdated(project, c, version) {
  const made = project?.lock?.contracts?.[c.artifactId]?.version, latest = String(version ?? c.version ?? '');
  if (!made || !latest || [made, latest].some((v) => v.startsWith(PROPOSAL)) || Number(latest) <= Number(made)) return '';
  return ` Its code was generated from version ${made}, and this is version ${latest}. See what changed with ojak diff ${c.artifactId} --from ${made} --caller ${project.name} (compare_versions in MCP), then run ojak update ${project.name} (update_api in MCP).`;
}
const NOT_BUILT = 'The provider has not implemented this API yet (x-draft). You can develop against it, but deployment is blocked until it is implemented.';

export function nextStep(catalog, c, { operation, caller, fields, version }) {
  const project = catalog.local(caller), init = project ? undefined : `ojak init --service ${caller}`;
  const answer = (status, note, rest = {}) => ({ status, note: [note, init && `${caller} has no ojak.yaml here. First run ${init} in its project.`].filter(Boolean).join(' '), ...rest });
  if (c.type === 'JSON' || c.type === 'PROTOBUF') {
    if (fields?.length) keep(eventSchema(c), fields);
    const declaredFields = project?.events?.[c.artifactId], ready = fields?.length || (declaredFields && project.consumes?.includes(c.artifactId));
    const generate = `${ready ? 'Then run' : 'List the fields it reads under events in ojak.yaml, then run'} ojak update ${caller} (update_api in MCP). It creates the types and shows code that receives the event.`;
    const published = [...catalog.topics.values()].filter((t) => t.owner).map((t) => t.address), later = otherVersion(c.artifactId, published, (v, now) => v > now);
    const newer = later ? ` The newer version of this event is ${later}. The provider can stop publishing the earlier one.` : '';
    if (project?.consumes?.includes(c.artifactId)) {
      const missing = Array.isArray(declaredFields) ? (fields ?? []).filter((f) => !declaredFields.includes(f)) : [];
      if (!missing.length) return answer('declared', `${caller} already subscribes to ${c.artifactId}${Array.isArray(declaredFields) ? ` and reads ${declaredFields.join(', ')}` : ''}. ${ready ? `Its types and an example come from ojak update ${caller} (update_api in MCP).` : generate}${newer}${outdated(project, c, version)}`);
      return answer('declared', `${caller} already subscribes to ${c.artifactId} but does not read ${missing.join(', ')} yet. The command adds it.${newer}`, { command: `ojak fields ${c.artifactId} --service ${caller} --only ${quoted([...declaredFields, ...missing].join(','))}` });
    }
    if (!published.includes(c.artifactId) && !String(version ?? '').startsWith(PROPOSAL)) return answer('not-published', `No service publishes this event, so it cannot be received.${newer}`);
    // 서비스의 첫 구독이면 AsyncAPI 문서를 새로 만들어야 하고, 문서에는 소유 팀이 들어간다.
    const first = !catalog.byId.has(`${caller}-asyncapi`);
    return answer('subscribe', `Replace <reason>${first ? ' and <team>, the team that owns this service,' : ''} and run the command to draft the subscription.${first ? teamsInUse(teamsOf(catalog, caller).others) : ''} ${generate}${newer}`, { command: `ojak request subscribe ${c.artifactId} --service ${caller} --purpose '<reason>'${first ? " --team '<team>'" : ''}${fields?.length ? ` --fields ${quoted(fields.join(','))}` : ''}` });
  }
  if (c.type === 'ASYNCAPI') fail(`${c.artifactId} describes every event of ${c.owner}. Give the ID of one event, such as ${[...catalog.topics.values()].find((t) => t.owner === c.owner || t.subscribers.some((s) => s.service === c.owner))?.address ?? 'one found with search'}`);
  if (!operation) fail('Name the operation to get the command that adds it');
  const queries = project?.queries?.find((q) => q.id === c.artifactId);
  if (c.type === 'GRAPHQL') return answer('query', `${queries ? `Add a query for ${operation} to the files that ojak.yaml of ${caller} lists (${queries.pattern}).` : `${queryGuide(c.owner)}.`} Then run the command. It records the version of the schema.`, { command: `ojak update ${caller}` });

  const doc = catalog.docs.get(c.artifactId), op = Object.values(doc.paths).flatMap((item) => Object.values(item)).find((o) => o.operationId === operation) ?? unknownApi(c.artifactId, operation, Object.values(catalog.docs.get(c.artifactId).paths).flatMap((item) => Object.values(item)).map((o) => o.operationId).filter(Boolean));
  const proposal = String(version ?? '').startsWith(PROPOSAL) ? version.slice(PROPOSAL.length).replace(/\.\d+$/, '') : undefined;
  if (c.owner === caller) return answer('own', `${operation} is an API of ${caller} itself.`);
  const api = project?.apis.find((a) => a.id === c.artifactId), now = api?.operations.includes(operation) ? api.fields?.[operation] ?? 'all' : undefined;
  if (now && (now === 'all' || !fields?.length || fields.every((f) => now.includes(f)))) return answer('declared', `${caller} already uses ${operation}${now === 'all' ? ' with all fields' : ` with ${now.join(', ')}`}. There is nothing to add.${outdated(project, c, version)}`);
  const merged = fields?.length ? [...new Set([...(now ?? []), ...fields])] : undefined;
  // 없는 필드면 실행할 수 없는 명령이 되므로 여기에서 알린다.
  if (merged) keep(responseSchema(c, operation) ?? fail(`This API has no response body: ${operation}`), merged);
  const target = c.owner, add_api = { service: caller, target, operations: [operation], ...(merged && { fields: merged }), ...(proposal && { proposal }) };
  const command = `ojak add ${target}-api --service ${caller} --operations ${operation}${merged ? ` --fields ${quoted(merged.join(','))}` : ''}${proposal ? ` --proposal ${proposal}` : ''}`;
  if (project && serverOnly(doc, project, [operation]).length) return answer('needs-bff', `${operation} needs a service key, so the browser app ${caller} cannot call it. Add it to the BFF first and use the API of the BFF.`);
  if (restricted(op, caller)) return answer('needs-permission', approvalGuide(caller, target, doc, [operation], 'the add command'), { commandAfterApproval: command });
  const waiting = fields?.length ? [...draftFields(doc, op).keys()].filter((path) => fields.some((f) => path === f || path.startsWith(`${f}.`) || path.startsWith(`${f}[]`))) : [];
  const old = deprecatedIn(c, { operations: [operation], fields: merged && { [operation]: merged } });
  return answer(init ? 'not-initialized' : 'add', [old.length ? deprecatedNote(old) : '', op['x-draft'] ? NOT_BUILT : waiting.length ? `Not implemented yet (x-draft): ${waiting.join(', ')}. You can develop against it, but deployment is blocked while you read it.` : ''].filter(Boolean).join(' '), { command, add_api });
}
