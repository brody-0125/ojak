// 생성 코드와 연결 설정 파일을 둘 곳. ojak.yaml의 uses.<서비스>에 적은 값이 최상위 값보다 먼저다.
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fail } from './fail.js';
import { NAMESPACE } from './names.js';
import { nearest } from './paths.js';

export const PLACE = ['output', 'package', 'owned'];
const PACKAGE = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/;
const CRATE = /^[A-Za-z][\w-]*$/;
const JVM = ['kotlin', 'java'];

export const outputOf = (p, service) => p.places[service]?.output ?? p.output;
export const packageOf = (p, service) => p.places[service]?.package ?? p.config.package;
const JVM_WORDS = new Set(('abstract as assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for fun goto if implements import in instanceof int interface is '
  + 'long native new null object package private protected public return short static strictfp super switch synchronized this throw throws transient true try typealias typeof val var void volatile when while').split(' '));
/** 서비스 이름으로 정하는 패키지의 이름. -와 .은 패키지 이름에 쓸 수 없어 빼고, return처럼 언어가 쓰는 낱말에는 _를 붙인다. */
export const packagePart = (service) => { const part = service.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^\d/, '_$&'); return JVM_WORDS.has(part) ? `${part}_` : part; };
/** Kotlin과 Java에서 한 서비스의 API 코드와 이벤트 코드가 들어가는 패키지 */
export const apiPackage = (p, service) => `${packageOf(p, service)}.${packagePart(service)}.generated`;
export const eventPackage = (p) => `${p.config.eventsPackage ?? `${NAMESPACE}.${packagePart(p.name)}.events`}.generated`;
/** Kotlin과 Java의 이벤트 코드를 두는 폴더. 적지 않으면 output과 같은 모듈에 두어, 빌드에 넣는 설정이 따로 필요하지 않게 한다. */
export const jvmEvents = (p) => p.config.eventsOutput ?? (/^(.+)\/(kotlin|java)\/?$/.exec(p.output ?? '')?.[1] ?? 'src/main');
/** 연결 설정 파일의 위치를 직접 적었으면 그 경로 */
export const ownedOf = (p, service) => p.places[service]?.owned ?? p.config.owned;

const path = (value, where) => (typeof value === 'string' && value.trim() ? posix.normalize(value).replace(/\/$/, '') : fail(`${where} must be a path`));
/** Rust에서는 crate 이름이다. */
function packageName(value, language, where) {
  if (![...JVM, 'rust'].includes(language)) fail(`${where} is used only with ${JVM.join(', ')} and rust`);
  const rust = language === 'rust';
  return typeof value === 'string' && (rust ? CRATE : PACKAGE).test(value) ? value : fail(`${where} must be ${rust ? 'a crate name such as order_member_client' : 'a package name such as commerce.order.client'}`);
}

/** uses.<서비스>에 적은 위치를 읽는다. 적지 않았으면 undefined다. */
export function readPlace(use, language, where) {
  const place = {};
  if (use.output !== undefined) place.output = path(use.output, `${where}.output`);
  if (use.owned !== undefined) place.owned = path(use.owned, `${where}.owned`);
  if (use.package !== undefined) place.package = packageName(use.package, language, `${where}.package`);
  return Object.keys(place).length ? place : undefined;
}

/** 최상위에 적은 위치와 이벤트 코드의 위치. Kotlin과 Java는 kotlin, java, proto, resources를 담는 폴더를 적는다. */
export function requirePlaces(config, file) {
  for (const key of ['output', 'owned']) if (config[key] !== undefined) path(config[key], `${file}: ${key}`);
  if (config.package !== undefined && JVM.includes(config.language)) packageName(config.package, config.language, `${file}: package`);
  if (config.eventsOutput !== undefined) {
    path(config.eventsOutput, `${file}: eventsOutput`);
    if (JVM.includes(config.language) && /\/(kotlin|java)\/?$/.test(config.eventsOutput)) fail(`${file}: eventsOutput is the folder that holds the kotlin or java, proto and resources folders. Write ${config.eventsOutput.replace(/\/(kotlin|java)\/?$/, '')}`);
  }
  if (config.eventsPackage !== undefined) packageName(config.eventsPackage, config.language, `${file}: eventsPackage`);
}

/** 연결 설정 파일마다 그 파일에서 설정하는 서비스 */
export function ownedFiles(p, pathOf) {
  const files = new Map();
  for (const { service } of p.apis) {
    const file = posix.normalize(pathOf(p, service));
    files.set(file, [...(files.get(file) ?? []), service]);
  }
  return files;
}

/** 적어도 생성 코드가 달라지지 않는 설정과 그 이유. 막지 않고 알리기만 한다. */
export function ignoredSettings(p, lang, orval) {
  const { config } = p, found = [], events = p.consumes.length + p.produces.length > 0;
  if (config.package !== undefined && !JVM.includes(p.language)) found.push(`package (used only with ${JVM.join(' and ')}${p.language === 'rust' ? '. To rename a crate, set uses.<service>.package' : ''})`);
  if (config.owned !== undefined && !orval && !lang.ownedPath) found.push(`owned (ojak creates no connection file with ${p.language})`);
  if (config.eventsOutput !== undefined && !events) found.push('eventsOutput (this service publishes and subscribes to no events)');
  if (config.eventsPackage !== undefined && !events) found.push('eventsPackage (this service publishes and subscribes to no events)');
  if (config.delivery?.attempts !== undefined && !p.consumes.length) found.push('delivery.attempts (this service subscribes to no events)');
  return found;
}

/** 코드를 만들 위치를 정할 수 없거나, 두 가지 코드가 같은 폴더에 들어가는 설정 */
export function placeProblems(p, lang, orval) {
  const problems = [], services = p.apis.map((a) => a.service), jvm = JVM.includes(p.language);
  for (const service of Object.keys(p.places)) if (!services.includes(service)) problems.push(`output, package or owned in ojak.yaml is set for a service whose APIs are not used: ${service}`);
  for (const service of services) {
    if (!outputOf(p, service)) problems.push(`output is missing in ojak.yaml for ${service}`);
    if (jvm && !packageOf(p, service)) problems.push(`package is missing in ojak.yaml for ${service}`);
    if (p.places[service]?.owned && orval) problems.push(`owned of ${service} cannot be set in a browser app, because all generated code shares one http.ts. Write owned at the top level`);
    if (p.places[service]?.owned && !orval && !lang.ownedPath) problems.push(`owned of ${service} is not used with ${p.language}, because ojak creates no connection file`);
  }
  if (orval && services.length && !p.output && !p.config.owned) problems.push('output or owned is missing in ojak.yaml, so the place of http.ts is unknown');
  const events = hasEvents(p);
  if (events && !jvm && !p.output && !p.config.eventsOutput) problems.push('output or eventsOutput is missing in ojak.yaml');
  if (problems.length) return problems;

  const at = lang.layout(p), used = new Map();
  for (const [name, folder] of [...services.map((s) => [s, at.api(s)]), ...(events ? [['events', at.eventCode ?? at.events]] : [])]) {
    const key = posix.normalize(folder);
    if (used.has(key)) problems.push(`The code of ${used.get(key)} and ${name} would be written to the same folder: ${key}`);
    used.set(key, name);
  }
  if (jvm && p.config.configuration !== 'none') {
    // Spring은 클래스 이름으로 bean 이름을 정하므로, 패키지가 달라도 이름이 같으면 서비스가 시작하지 않는다.
    const names = new Map();
    for (const [file, of] of ownedFiles(p, lang.ownedPath)) {
      const name = posix.basename(file);
      const wrong = classProblem(file, of.map((s) => outputOf(p, s)), p.language === 'java' ? '.java' : '.kt');
      if (wrong) problems.push(wrong);
      if (names.has(name)) problems.push(`Two connection files have the same class name, so Spring cannot start: ${names.get(name)}, ${file}`);
      names.set(name, file);
    }
  }
  return problems;
}

const hasEvents = (p) => p.consumes.length + p.produces.length > 0;
/** 이 프로젝트만 써야 하는 폴더와 파일. 저장소의 맨 위 폴더에서 본 경로다. */
function claims(p, lang, orval, root) {
  const at = lang.layout(p), from = (path) => posix.join('/', p.dir, path).slice(1), found = [];
  for (const { service } of p.apis) found.push([from(at.api(service)), `the API code of ${service}`]);
  // Kotlin과 Java의 이벤트 폴더에는 이름이 정해진 설정 파일이 있어, 패키지가 달라도 함께 쓸 수 없다.
  if (hasEvents(p)) found.push([from(at.events), 'the event code']);
  // http.ts는 여러 앱이 함께 쓸 수 있다.
  if (!orval && lang.ownedPath && p.config.configuration !== 'none') for (const file of ownedFiles(p, lang.ownedPath).keys()) found.push([from(file), 'the connection file']);
  for (const [folder, name] of lang.crates?.(p, hasEvents(p)) ?? []) {
    const workspace = nearest(root, `${root}/${from(folder)}`, 'Cargo.toml', (f) => /^\[workspace\]/m.test(readFileSync(f, 'utf8')));
    if (workspace) found.push([`${workspace}#${name}`, `the crate ${name}`, true]);
  }
  return found;
}
/** 다른 프로젝트와 겹치는 위치. 서로의 파일을 덮어쓰거나 지우고, 잠금 파일이 번갈아 틀어진다. */
export function clashes(p, others, { languages, usesOrval, root }) {
  const mine = claims(p, languages[p.language], usesOrval(p), root), problems = [];
  for (const other of others) {
    if (other.name === p.name || other.external || !other.language || placeProblems(other, languages[other.language], usesOrval(other)).length) continue;
    const theirs = new Map(claims(other, languages[other.language], usesOrval(other), root).map((c) => [c[0], c[1]]));
    for (const [key, what, crate] of mine) {
      if (!theirs.has(key)) continue;
      problems.push(crate ? `Cargo cannot build two crates with the same name in one workspace: ${what} is also generated for ${other.name}. Set package under uses, or eventsPackage, in ojak.yaml`
        : `${what} would be written to a place that ${other.name} also uses: ${key}. Give each service its own output. To share one client, make it a separate project with its own ojak.yaml`);
    }
  }
  return problems;
}

/** 연결 설정 파일의 경로에서 패키지와 클래스 이름을 읽는다. */
export function classAt(file, roots, extension) {
  const root = roots.find((r) => file.startsWith(`${r}/`)) ?? /^(?:.*\/)?src\/main\/(?:kotlin|java)(?=\/)/.exec(file)?.[0];
  return { package: root && posix.dirname(file.slice(root.length + 1)).replaceAll('/', '.'), name: posix.basename(file, extension) };
}
function classProblem(file, roots, extension) {
  const at = classAt(file, roots, extension);
  return file.endsWith(extension) && PACKAGE.test(at.package ?? '') && !at.name.includes('.') && PACKAGE.test(at.name) ? undefined : `owned must be a ${extension} file in a package folder under output or src/main: ${file}`;
}
