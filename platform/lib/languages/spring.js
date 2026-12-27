// Spring 프로젝트가 직접 적어야 하는 설정 가운데 빠진 것을 찾는다. Kotlin과 Java가 함께 쓴다.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';
import { variableOf } from '../names.js';

const DELIVERY = 'ojak-events.properties', PROTOBUF = '4.33.2';
const under = (dir, pattern) => globSync(`{,*/,*/*/}${pattern}`, { cwd: dir }).map((file) => ({ file, text: readFileSync(`${dir}/${file}`, 'utf8') }));

/** 생성 코드와 공통 패키지를 확인한 Spring Boot의 주 버전 */
const BOOT = ['3', '4'];
const builds = (dirs) => [...new Map(dirs.flatMap((dir) => [...under(dir, '{build.gradle,build.gradle.kts,settings.gradle,settings.gradle.kts,pom.xml}'), ...globSync('gradle/*.versions.toml', { cwd: dir }).map((file) => ({ file, text: readFileSync(`${dir}/${file}`, 'utf8') }))]).map((f) => [f.text, f])).values()];
/** 빌드 파일에 적힌 Spring Boot의 버전. Gradle의 플러그인과 BOM, 버전 카탈로그, Maven의 parent와 BOM에서 찾는다. */
function bootVersions(files) {
  const found = [];
  for (const { file, text } of files) {
    if (file.endsWith('.toml')) {
      const line = text.split('\n').find((l) => /org\.springframework\.boot/.test(l) && /version/.test(l)), ref = line?.match(/version\.ref\s*=\s*["']([\w.-]+)["']/)?.[1];
      found.push(line?.match(/version\s*=\s*["'](\d[\w.-]*)["']/)?.[1] ?? (ref && text.match(new RegExp(`^\\s*${ref.replaceAll('.', '\\.')}\\s*=\\s*["'](\\d[\\w.-]*)["']`, 'm'))?.[1]));
      continue;
    }
    found.push(text.match(/org\.springframework\.boot["'`]?\)?\s*version\s*\(?\s*["'](\d[\w.-]*)["']/)?.[1], text.match(/spring-boot-dependencies:(\d[\w.-]*)/)?.[1], text.match(/<artifactId>spring-boot-(?:starter-parent|dependencies)<\/artifactId>\s*<version>(\d[\w.-]*)</)?.[1]);
  }
  return found.filter(Boolean);
}
/** 폴더에 pom.xml만 있으면 Maven 프로젝트다. */
export const usesMaven = (dirs) => dirs.some((dir) => existsSync(`${dir}/pom.xml`)) && !dirs.some((dir) => globSync('{build,settings}.{gradle,gradle.kts}', { cwd: dir }).length);
/** 빌드 파일에 그대로 넣을 의존성 한 줄. 버전이 없으면 Spring Boot가 정한 버전을 쓴다. */
export function dependency(coordinates, maven) {
  if (!maven) return `implementation("${coordinates}")`;
  const [group, artifact, version] = coordinates.split(':');
  return `<dependency><groupId>${group}</groupId><artifactId>${artifact}</artifactId>${version ? `<version>${version}</version>` : ''}</dependency>`;
}
const MAVEN_PROTOBUF = '5.1.13';
/** Protobuf 클래스를 만드는 빌드 설정 */
const protobufBuild = (maven) => (maven
  ? `Add ${dependency(`com.google.protobuf:protobuf-java:${PROTOBUF}`, maven)} and this under build.plugins:\n<plugin><groupId>io.github.ascopes</groupId><artifactId>protobuf-maven-plugin</artifactId><version>${MAVEN_PROTOBUF}</version><configuration><protoc>${PROTOBUF}</protoc><sourceDirectories><sourceDirectory>src/main/proto</sourceDirectory></sourceDirectories></configuration><executions><execution><goals><goal>generate</goal></goals></execution></executions></plugin>`
  : `With Gradle, add the plugin com.google.protobuf, ${dependency(`com.google.protobuf:protobuf-java:${PROTOBUF}`)}, and protobuf { protoc { artifact = "com.google.protobuf:protoc:${PROTOBUF}" } }`);

/** 확인하지 않은 Spring Boot를 쓰면 컴파일 오류를 보기 전에 알린다. */
export function unsupportedBoot(root, base) {
  const version = bootVersions(builds([base, root])).find((v) => !BOOT.includes(v.split('.')[0]));
  return version && `This project uses Spring Boot ${version}, but the generated code and the common package support Spring Boot ${BOOT.join(' and ')} only. Use one of them for this service, or ask the ojak owners about support for ${version.split('.')[0]}`;
}
/** Spring Boot 4는 자동 설정을 기능마다 나눠, starter를 더하지 않으면 RestClient와 Kafka의 bean이 없어 시작하지 못한다. */
const STARTERS = { restclient: 'RestClient.Builder', kafka: 'KafkaTemplate' };
function missingStarters(files, needed, maven) {
  if (!bootVersions(files).some((v) => v.startsWith('4.'))) return undefined;
  const missing = needed.filter((name) => !files.some((f) => new RegExp(`spring-boot-(starter-)?${name}\\b`).test(f.text)));
  return missing.length ? `Spring Boot 4 creates ${missing.map((name) => STARTERS[name]).join(' and ')} only with its own starter. Add ${missing.map((name) => dependency(`org.springframework.boot:spring-boot-starter-${name}`, maven)).join(' and ')}` : undefined;
}

/** application.yml과 application.properties에 있는 이름. 나누어 적은 이름은 점으로 잇는다. */
function settings(base) {
  const names = new Set(), files = under(base, 'src/main/resources/application*.{yml,yaml,properties}');
  const walk = (value, at) => { names.add(at); if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, at ? `${at}.${k}` : k); };
  for (const { file, text } of files) {
    if (file.endsWith('.properties')) for (const [, name] of text.matchAll(/^\s*([\w.-]+)\s*[=:]/gm)) names.add(name);
    else for (const doc of parseAllDocuments(text)) walk(doc.toJS(), '');
  }
  return { names, text: files.map((f) => f.text).join('\n') };
}

/** ownedPath는 서비스의 연결 설정 파일이다. 사람이 그 파일을 고쳐 다른 이름을 쓰면 그 이름은 묻지 않는다. */
export function springRequires(p, root, base, ownedPath, events) {
  const { names, text } = settings(base), lines = [], found = [];
  const reads = (service, name) => { const file = `${base}/${ownedPath(p, service)}`; return !names.has(name) && existsSync(file) && readFileSync(file, 'utf8').includes(`{${name}}`); };
  const boot = unsupportedBoot(root, base), maven = usesMaven([base, root]);
  if (boot) found.push(boot);
  const starters = missingStarters(builds([base, root]), [...(p.apis.length ? ['restclient'] : []), ...(events ? ['kafka'] : [])], maven);
  if (starters) found.push(starters);
  const services = p.apis.map((a) => a.service), addresses = services.filter((s) => reads(s, `clients.${s}`));
  if (services.some((s) => reads(s, 'service.key'))) lines.push('service.key: ${SERVICE_KEY}');
  if (addresses.length) lines.push('clients:', ...addresses.map((s) => `  ${s}: \${${variableOf(s)}}`));
  // Kafka에 연결하는 계정의 이름으로 쓴다.
  if (events && !names.has('spring.application.name')) lines.push(`spring.application.name: ${p.name}`);
  if (events && !text.includes(DELIVERY)) lines.push(`spring.config.import: ["classpath:gateway.properties", "classpath:${DELIVERY}"]`);
  if (lines.length) found.push(`Add these to application.yml:\n${lines.map((l) => `  ${l}`).join('\n')}`);
  const built = (pattern) => [base, root].some((dir) => under(dir, '{build.gradle,build.gradle.kts,pom.xml}').some((f) => pattern.test(f.text)));
  if (p.language === 'kotlin' && services.length && !built(/fasterxml[\s\S]*jackson-module-kotlin/)) found.push(`Generated Kotlin clients read JSON with jackson-module-kotlin. Add ${dependency('com.fasterxml.jackson.module:jackson-module-kotlin', maven)}`);
  // Protobuf 이벤트는 .proto 파일만 두고, 클래스는 프로젝트의 빌드가 만든다.
  if (events?.topics.some((t) => t.type === 'PROTOBUF') && !built(/protobuf/i)) found.push(`The build must compile the .proto files of Protobuf events. ${protobufBuild(maven)}`);
  return found;
}
