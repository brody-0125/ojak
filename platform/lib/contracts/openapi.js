// OpenAPI 문서를 읽을 때 함께 쓰는 함수
/** $ref의 경로를 이루는 이름들. 도구가 만든 스펙에는 {와 빈칸을 %7B, %20처럼 적은 참조가 있다. */
export function refKeys(ref) {
  let text = ref;
  try { text = decodeURIComponent(ref); } catch { /* 잘못된 %는 글자 그대로 본다 */ }
  return text.split('/').slice(1).map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));
}
/** 참조를 푼 스키마에 붙이는, discriminator가 고르는 종류. { property, values: 값 -> { name, schema } } */
export const KINDS = Symbol('kinds');
/** 문서 안의 $ref가 가리키는 항목. 없으면 undefined이고, #만 적으면 문서 전체다. */
export const pointed = (doc, ref) => (ref === '#' || ref.startsWith('#/') ? refKeys(ref).reduce((node, key) => (node !== null && typeof node === 'object' && Object.hasOwn(node, key) ? node[key] : undefined), doc) : undefined);
/** $ref를 끝까지 따라간 내용 */
export const target = (node, root) => (node?.$ref ? target(pointed(root, node.$ref), root) : node);

/** OpenAPI ignores these Parameter Objects, not the corresponding HTTP headers. */
export const ignoredHeaderParameter = (p) => p.in === 'header' && /^(accept|content-type|authorization)$/i.test(p.name);

/** Select operation parameters, replacing matching path declarations after resolving references. */
export function effectiveParameters(doc, shared = [], own = []) {
  const written = own.map((p) => target(p, doc));
  return [...shared.map((p) => target(p, doc)).filter((p) => !written.some((o) => o?.name === p?.name && o?.in === p?.in)), ...written];
}

// Parameters such as a multipart boundary do not determine the body's format.
const mediaType = (type) => type.split(';', 1)[0].trim().toLowerCase();
const jsonType = (type) => /^[^/\s]+\/(?:[^/\s]+\+)?json$/.test(mediaType(type));
// springdoc은 형식을 정하지 않은 응답을 */*로 적고, 서버는 JSON으로 답한다.
export const anyType = (type) => ['*/*', 'application/*'].includes(mediaType(type));
export const isJson = (type) => jsonType(type) || anyType(type);
/** 생성 코드가 읽고 쓰는 JSON의 [content type, 본문]. JSON이라고 적은 것이 먼저다. */
export const jsonMedia = (content) => {
  const all = Object.entries(content ?? {});
  return all.find(([type]) => jsonType(type)) ?? all.find(([type]) => anyType(type));
};

/**
 * 성공 응답의 [상태, 응답] 목록. 2XX로 묶어 적거나 default만 적은 스펙도 있다. 성공 응답을 따로 적지 않았으면 default가 성공 응답이다.
 * 생성 코드도 이때 default를 성공 응답으로 읽는다.
 */
export function successes(responses) {
  const found = Object.entries(responses ?? {}).filter(([status]) => status.startsWith('2'));
  return found.length || !responses?.default ? found : [['default', responses.default]];
}
/** 이 상태의 응답을 설명한 성공 응답 */
export function successAt(responses, status) {
  const found = Object.fromEntries(successes(responses));
  return found[status] ?? found['2XX'] ?? found.default;
}
