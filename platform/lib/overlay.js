// OpenAPI 원본에는 표준 문법만 두고, 확장 필드는 같은 이름의 Overlay 파일에 적는다. 등록과 검사에는 둘을 합친 내용을 쓴다.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
import { isMap, isSeq, LineCounter, parse, parseDocument } from 'yaml';
import { readText, unreadable } from './text.js';
import { yamlError } from './yamldoc.js';
import { load, save } from './cachestore.js';

// 합친 결과의 사본은 원문, Overlay, 파서의 버전, 이 파일의 규칙이 모두 같을 때만 쓴다. 문제가 있는 스펙은 저장하지 않는다.
const MERGER = [createRequire(import.meta.url)('yaml/package.json').version, readFileSync(new URL(import.meta.url), 'utf8')];

export const EXTENSIONS = ['x-allowed-callers', 'x-client-policy', 'x-draft', 'x-privacy'];
export const overlayOf = (file) => file.replace(/\.yaml$/, '.overlay.yaml');

/** 항목 하나를 가리키는 경로만 받는다. 여러 항목을 고르는 식은 어디에 적용되는지 읽어서 알기 어렵다. */
function segments(target) {
  if (!/^\$(\.[A-Za-z_][\w-]*|\['(?:[^'\\]|\\.)*'\]|\[\d+\])*$/.test(target)) return null;
  return [...target.matchAll(/\.([A-Za-z_][\w-]*)|\['((?:[^'\\]|\\.)*)'\]|\[(\d+)\]/g)].map(([, name, quoted, index]) => name ?? quoted?.replace(/\\(.)/g, '$1') ?? Number(index));
}

function extensionsIn(node) {
  if (isMap(node)) return node.items.flatMap(({ key, value }) => (EXTENSIONS.includes(key.value) ? [{ key: key.value, at: key.range[0] }] : extensionsIn(value)));
  return isSeq(node) ? node.items.flatMap((item) => extensionsIn(item)) : [];
}

/** 확장 필드 파일이 없을 때 처음 만들 내용. 원본에 없는 위치는 적지 않는다. */
export function starter(c, adds) {
  const doc = adds.length ? parseDocument(c.content) : undefined;
  const actions = new Set(adds.filter(({ at }) => isMap(located(doc.contents, at))).map(({ at, update }) => `  - target: ${pointer(at)}\n    update: ${update}`));
  return actions.size ? `overlay: 1.0.0\ninfo: { title: ${c.owner} extension fields, version: 1.0.0 }\nextends: ./${basename(c.file)}\nactions:\n${[...actions].join('\n')}\n` : undefined;
}
const pointer = (path) => `$${path.map((name) => (typeof name === 'number' ? `[${name}]` : /^[A-Za-z_][\w-]*$/.test(name) ? `.${name}` : `['${name.replace(/[\\']/g, '\\$&')}']`)).join('')}`;

// A flow-root document starts with '{'. Some registry parsers then expect JSON,
// but newly added YAML extension keys need not be quoted. Keep the AST and use a block root.
function mergedText(doc) {
  if (isMap(doc.contents) && doc.contents.flow) doc.contents.flow = false;
  return doc.toString({ indentSeq: false, lineWidth: 0 });
}

/** 경로가 가리키는 항목. 200처럼 따옴표 없이 적은 키는 숫자로 읽히지만 경로에는 글자로 적으므로 글자로 비교한다. */
const located = (node, path) => path.reduce((at, name) => (isMap(at) ? at.items.find((pair) => String(pair.key?.value ?? pair.key) === String(name))?.value : isSeq(at) ? at.items[name] : undefined), node);

/**
 * Overlay 표준은 target에 맞는 항목이 없어도 성공으로 처리한다. 그러면 경로 이름을 바꿀 때 호출 제한이 조용히 빠진다.
 * 그래서 맞지 않는 target이 하나라도 있으면 어떤 명령도 실행하지 않는다.
 */
export function readOpenapi(specs, file, snapshot) {
  const source = snapshot?.source ?? readText(`${specs}/${file}`), overlayFile = overlayOf(file), problems = [];
  const overlaid = snapshot ? snapshot.overlaid : existsSync(`${specs}/${overlayFile}`) ? readText(`${specs}/${overlayFile}`) : null;
  const key = JSON.stringify([...MERGER, file, source, overlaid]);
  const stored = load('merged-openapi', key);
  if (typeof stored === 'string') return { source, overlay: overlaid, content: stored };
  const lines = new LineCounter(), doc = parseDocument(source, { lineCounter: lines, intAsBigInt: true });
  if (doc.errors.length) problems.push(unreadable(`specs/${file}`, source, lines.linePos(doc.errors[0].pos[0]).line, yamlError(doc.errors[0])));
  else for (const { key, at } of extensionsIn(doc.contents)) problems.push(`specs/${file}:${lines.linePos(at).line} Write ${key} in ${basename(overlayFile)}`);
  if (!problems.length && overlaid !== null) {
    const at = new LineCounter(), overlay = parseDocument(overlaid, { lineCounter: at });
    const say = (node, message) => problems.push(`specs/${overlayFile}:${node?.range ? at.linePos(node.range[0]).line : 1} ${message}`);
    if (overlay.errors.length) problems.push(unreadable(`specs/${overlayFile}`, overlaid, at.linePos(overlay.errors[0].pos[0]).line, yamlError(overlay.errors[0])));
    else if (!isMap(overlay.contents) || overlay.get('extends') !== `./${basename(file)}`) say(null, `extends must be ./${basename(file)}`);
    const actions = overlay.errors.length || !isMap(overlay.contents) ? undefined : overlay.get('actions', true);
    if (actions && !isSeq(actions)) say(actions, 'actions must be a list. Start each action with - target');
    for (const action of isSeq(actions) ? actions.items : []) {
      if (!isMap(action) || (action.has('update') && !isMap(action.get('update', true)))) { say(action, 'Each action needs target and update, with the extension fields under update'); continue; }
      const target = String(action.get('target')), path = segments(target), update = action.get('update')?.toJSON() ?? {};
      if (!path) say(action, `Only a path that points to one item can be used: ${target}`);
      else if (!isMap(located(doc.contents, path))) say(action, `This item is not in the original: ${target}. If you changed the path or name in the original, change it here too`);
      const others = [...Object.keys(update).filter((k) => !EXTENSIONS.includes(k)), ...(action.has('remove') ? ['remove'] : [])];
      if (others.length) say(action, `Only extension fields can be written: ${others.join(', ')}. Allowed: ${EXTENSIONS.join(', ')}`);
      if (!problems.length) for (const [key, value] of Object.entries(update)) located(doc.contents, path).set(key, doc.createNode(value));
    }
  }
  if (problems.length) throw Object.assign(new Error(problems.join('\n')), { expected: true });
  const content = overlaid === null ? source : mergedText(doc);
  save('merged-openapi', key, content);
  return { source, overlay: overlaid, content };
}

/**
 * 확장 필드가 하나도 없는 초안은 원본 파일의 글이므로, 지금 계약의 확장 필드를 같은 위치에 옮겨 검사한다.
 * 확장 필드를 적은 초안은 합친 글로 보고 그대로 둔다. 지금 계약에 없는 위치에는 옮기지 않으므로 새 필드의 표시 누락은 그대로 찾는다.
 */
export function carryExtensions(current, draft) {
  const from = parseDocument(current, { intAsBigInt: true }), to = parseDocument(draft, { intAsBigInt: true });
  if (from.errors.length || to.errors.length || extensionsIn(to.contents).length) return draft;
  let carried = false;
  const walk = (node, path) => {
    if (isSeq(node)) node.items.forEach((item, i) => walk(item, [...path, i]));
    else if (isMap(node)) for (const { key, value } of node.items) {
      if (!EXTENSIONS.includes(key.value)) walk(value, [...path, key.value]);
      else if (isMap(located(to.contents, path))) { located(to.contents, path).set(key.value, to.createNode(value.toJSON?.() ?? value)); carried = true; }
    }
  };
  walk(from.contents, []);
  return carried ? mergedText(to) : draft;
}

/** 글에서 경로의 이름이 적힌 줄. 없으면 가장 가까운 위쪽 항목의 줄이다. */
export function lineReader(text) {
  const lines = new LineCounter(), doc = parseDocument(text, { lineCounter: lines });
  return (path) => {
    for (let length = path.length; length > 0; length -= 1) {
      const parent = length > 1 ? doc.getIn(path.slice(0, length - 1), true) : doc.contents;
      const node = isSeq(parent) ? parent.items[path[length - 1]] : isMap(parent) ? parent.items.find((p) => String(p.key?.value ?? p.key) === String(path[length - 1]))?.key : undefined;
      if (node?.range) return lines.linePos(node.range[0]).line;
    }
    return 1;
  };
}

/** 합친 내용에서 찾은 문제를 원본이나 Overlay의 위치로 바꾼다. 확장 필드는 그 필드를 적은 Overlay의 줄을 가리킨다. */
export function locator(c) {
  let source, overlay;
  return (path) => {
    const depth = c.source === undefined ? -1 : path.findIndex((key) => EXTENSIONS.includes(key));
    if (depth < 0) return { file: c.file, line: (source ??= lineReader(c.source ?? c.content))(path) };
    overlay ??= c.overlay ? { line: lineReader(c.overlay), targets: (parse(c.overlay)?.actions ?? []).map((a) => segments(String(a?.target))?.join('\0')) } : { targets: [] };
    const action = overlay.targets.indexOf(path.slice(0, depth).join('\0'));
    return { file: overlayOf(c.file), line: action < 0 ? 1 : overlay.line(['actions', action, 'update', ...path.slice(depth)]) };
  };
}
