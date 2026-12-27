// 생성기가 스펙과 다르게 보내는 본문이 있는 작업을 찾는다. 언어별 규칙이 생성된 코드의 그 부분만 고친다.
import { isJson, target } from './contracts/openapi.js';
import { nullable } from './contracts/shapes.js';
import { objectFields } from './contracts/unions.js';

const bare = (path) => path.replace(/\{[^}]*\}/g, '{}');
/** 객체이거나 객체의 배열인 필드. multipart에서는 JSON으로 보낸다. */
const objects = (doc, schema) => Object.entries(objectFields(doc, schema)?.properties ?? {}).filter(([, value]) => {
  const one = target(value, doc), item = one?.items ? target(one.items, doc) : one;
  return Boolean(objectFields(doc, item)) || (item?.type === 'object') || Boolean(item?.additionalProperties);
}).map(([name]) => name);

/** 본문이 있는 작업의 [{ method, path, type, json }]. type은 JSON이 없을 때의 첫 형식, json은 JSON으로 보낼 multipart 필드다. */
function bodies(doc) {
  return Object.entries(doc.paths ?? {}).flatMap(([path, item]) => Object.entries(item ?? {}).flatMap(([method, op]) => {
    const content = target(op?.requestBody, doc)?.content ?? {}, types = Object.keys(content);
    if (!types.length || types.some(isJson)) return [];
    return [{ method: method.toUpperCase(), path: bare(path), type: types[0], json: types[0].startsWith('multipart/') ? objects(doc, content[types[0]].schema) : [] }];
  }));
}
/** 생성된 함수가 보내는 메서드와 경로로 그 작업을 찾는다. */
export function bodyFinder(doc) {
  const found = bodies(doc);
  return (method, path) => (method && path ? found.find((b) => b.method === method.toUpperCase() && b.path === bare(path)) : undefined);
}
/** 성공했는데 본문이 없거나 null일 수 있는 작업인지 */
export function mayBeEmpty(doc) {
  const found = new Set(Object.entries(doc.paths ?? {}).flatMap(([path, item]) => Object.entries(item ?? {}).flatMap(([method, op]) => {
    const content = Object.entries(op?.responses ?? {}).filter(([status]) => /^2/.test(status)).map(([, response]) => target(response, doc)?.content);
    const empty = content.some((one) => !one || !Object.keys(one).length), none = content.some((one) => Object.values(one ?? {}).some(({ schema }) => nullable(target(schema, doc))));
    return empty || none ? [`${method.toUpperCase()} ${bare(path)}`] : [];
  })));
  return (method, path) => found.has(`${method} ${bare(path)}`);
}
