// 코드 생성에 쓰는 프로그램이 없는 컴퓨터와, 설정이 빠진 Spring 프로젝트
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { test } from 'node:test';
import typescript, { installCommand, PROTOBUF } from '../lib/languages/typescript.js';
import { jvmEvents } from '../lib/places.js';
import { springRequires, unsupportedBoot, usesMaven } from '../lib/languages/spring.js';
import { enough, javaVersion, requireJava, requireProtoc } from '../lib/tools.js';

const folder = (t) => { const dir = mkdtempSync(`${tmpdir()}/ojak-tools-`); t.after(() => rmSync(dir, { recursive: true })); return dir; };
/** PATH에 이 시험이 만든 프로그램만 둔다. */
async function only(t, programs, work) {
  const dir = folder(t), before = process.env.PATH;
  for (const [name, script] of Object.entries(programs)) { writeFileSync(`${dir}/${name}`, `#!/bin/sh\n${script}\n`); chmodSync(`${dir}/${name}`, 0o755); }
  process.env.PATH = dir;
  try { return await work(); } finally { process.env.PATH = before; }
}

test('Java가 없거나 오래됐으면 설치할 버전을 알린다', async (t) => {
  await only(t, {}, () => assert.rejects(requireJava(), /needs Java, and it was not found\. Install Java 11/));
  await only(t, { java: `echo 'openjdk version "1.8.0_392"' >&2` }, async () => { assert.equal(await javaVersion(), 8); await assert.rejects(requireJava(), /Java 8 is too old/); });
  await only(t, { java: `echo 'openjdk version "21.0.4" 2024-07-16' >&2` }, async () => { assert.equal(enough(await javaVersion()), true); await requireJava(); });
});

test('protoc이 없으면 설치 방법을 알리고, 파이썬 패키지로도 실행한다', async (t) => {
  await only(t, {}, () => assert.rejects(requireProtoc(), /needs protoc.*brew install protobuf/));
  await only(t, { python3: 'exit 0' }, async () => assert.deepEqual(await requireProtoc(), ['python3', '-m', 'grpc_tools.protoc']));
});

test('Kotlin과 Java의 이벤트 코드는 API 코드와 같은 모듈에 만든다', () => {
  const at = (output, eventsOutput) => jvmEvents({ output, config: { eventsOutput } });
  assert.deepEqual([at('src/main/kotlin'), at('app/src/main/java'), at(undefined), at('src/main/kotlin', 'events/src/main')], ['src/main', 'app/src/main', 'src/main', 'events/src/main']);
});

test('Spring 프로젝트에 빠진 설정만 알린다', (t) => {
  const base = folder(t), put = (file, text) => { mkdirSync(dirname(`${base}/${file}`), { recursive: true }); writeFileSync(`${base}/${file}`, text); };
  const p = { name: 'review', language: 'kotlin', apis: [{ service: 'catalog' }] }, events = { topics: [{ type: 'PROTOBUF' }] }, requires = () => springRequires(p, base, base, () => 'Clients.kt', events).join('\n');
  put('Clients.kt', '@Value("\\${clients.catalog}") url: String, @Value("\\${service.key}") key: String');
  put('build.gradle.kts', 'dependencies {}');
  const all = requires();
  for (const part of ['service.key: ${SERVICE_KEY}', 'catalog: ${CATALOG_URL}', 'spring.application.name: review', 'classpath:ojak-events.properties', 'jackson-module-kotlin', 'com.google.protobuf']) assert.ok(all.includes(part), `${part}\n${all}`);
  put('src/main/resources/application.yml', 'service.key: ${SERVICE_KEY}\nclients:\n  catalog: ${CATALOG_URL}\nspring:\n  application:\n    name: review\n  config.import: ["classpath:gateway.properties", "classpath:ojak-events.properties"]\n');
  put('build.gradle.kts', 'plugins { id("com.google.protobuf") }\nimplementation("com.fasterxml.jackson.module:jackson-module-kotlin")');
  assert.equal(requires(), '');
});

test('Spring Boot 4에서 빠진 starter를 알리고, 3에서는 알리지 않는다', (t) => {
  const requires = (version, dependencies, { apis = [{ service: 'catalog' }], events } = {}) => {
    const base = folder(t);
    writeFileSync(`${base}/build.gradle.kts`, `plugins { id("org.springframework.boot") version "${version}" }\ndependencies { ${dependencies} }`);
    return springRequires({ name: 'review', language: 'java', apis }, base, base, () => 'Clients.java', events).filter((l) => l.includes('starter'));
  };
  const events = { topics: [{ type: 'JSON' }] }, both = 'implementation("org.springframework.boot:spring-boot-starter-restclient"); implementation("org.springframework.boot:spring-boot-kafka")';
  assert.match(requires('4.2.1', '', { events })[0], /RestClient\.Builder and KafkaTemplate .*spring-boot-starter-restclient"\) and .*spring-boot-starter-kafka"\)$/);
  assert.match(requires('4.2.1', '')[0], /spring-boot-starter-restclient"\)$/);
  assert.match(requires('4.2.1', '', { apis: [], events })[0], /^Spring Boot 4 creates KafkaTemplate only/);
  assert.deepEqual([requires('4.2.1', both, { events }), requires('3.5.16', '', { events })], [[], []]);
});

test('프로젝트가 쓰는 패키지 관리자로 설치하는 명령을 알려 준다', (t) => {
  const at = (files, from = 'apps/web') => {
    const base = folder(t);
    mkdirSync(`${base}/apps/web`, { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(`${base}/${file}`, text);
    return installCommand(base, from);
  };
  assert.equal(at({}), 'npm install');
  assert.equal(at({ 'pnpm-lock.yaml': '' }), 'pnpm add');
  assert.equal(at({ 'yarn.lock': '' }, ''), 'yarn add');
  assert.equal(at({ 'package.json': '{"packageManager":"yarn@4.5.0"}', 'apps/web/package.json': '{}' }), 'yarn add');
  assert.equal(at({ 'pnpm-lock.yaml': '', 'apps/web/package-lock.json': '{}' }), 'npm install', '가까운 폴더가 먼저다');
  assert.equal(at({ 'package.json': '{"packageManager":"npm@11.0.0"}', 'bun.lock': '' }), 'npm install');
});

test('pnpm과 Yarn 프로젝트에서 Protobuf 이벤트를 쓰면 직접 설치할 패키지를 알려 준다', (t) => {
  const { dependencies } = JSON.parse(readFileSync(new URL('../runtime/node/package.json', import.meta.url), 'utf8'));
  assert.equal(PROTOBUF, `@bufbuild/protobuf@${dependencies['@bufbuild/protobuf']}`);
  const requires = (lock, type = 'PROTOBUF', own = {}) => {
    const base = folder(t);
    writeFileSync(`${base}/${lock}`, '{}');
    writeFileSync(`${base}/package.json`, JSON.stringify({ dependencies: own }));
    return typescript.requires({ name: 'review' }, base, base, { topics: [{ type }] });
  };
  assert.match(requires('pnpm-lock.yaml')[0], /pnpm add '@bufbuild\/protobuf@/);
  assert.match(requires('yarn.lock')[0], /yarn add/);
  assert.deepEqual([requires('package-lock.json'), requires('pnpm-lock.yaml', 'JSON'), requires('pnpm-lock.yaml', 'PROTOBUF', { '@bufbuild/protobuf': '^2.13.0' })], [[], [], []]);
});

test('Maven 프로젝트에는 pom.xml에 그대로 넣을 의존성을 알려 준다', (t) => {
  const base = folder(t), pom = (dependencies) => writeFileSync(`${base}/pom.xml`, `<artifactId>spring-boot-starter-parent</artifactId>\n<version>4.2.1</version>${dependencies}`);
  const requires = () => springRequires({ name: 'review', language: 'kotlin', apis: [{ service: 'catalog' }] }, base, base, () => 'Clients.kt', { topics: [{ type: 'PROTOBUF' }] }).join('\n');
  pom('');
  const all = requires();
  for (const name of ['spring-boot-starter-restclient', 'spring-boot-starter-kafka', 'jackson-module-kotlin', 'protobuf-maven-plugin']) assert.ok(all.includes(`<artifactId>${name}</artifactId>`), `${name}\n${all}`);
  assert.doesNotMatch(all, /implementation\(|Gradle/);
  assert.match(all, /<artifactId>protobuf-java<\/artifactId><version>[\d.]+<\/version>/);
  assert.equal(usesMaven([base]), true);
  writeFileSync(`${base}/build.gradle.kts`, '');
  assert.equal(usesMaven([base]), false);
  assert.match(requires(), /implementation\("com\.fasterxml/);
});

test('공통 패키지가 지원하지 않는 Spring Boot를 쓰면 버전과 함께 알린다', (t) => {
  const used = (files) => {
    const base = folder(t);
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(`${base}/${file}`), { recursive: true }); writeFileSync(`${base}/${file}`, text); }
    return unsupportedBoot(base, base)?.match(/Spring Boot (\S+), but/)?.[1];
  };
  const maven = (version) => ({ 'pom.xml': `<parent><groupId>org.springframework.boot</groupId>\n<artifactId>spring-boot-starter-parent</artifactId>\n<version>${version}</version></parent>` });
  const catalog = (version) => ({ 'build.gradle.kts': 'plugins { alias(libs.plugins.spring.boot) }', 'gradle/libs.versions.toml': `[versions]\nspring-boot = "${version}"\n[plugins]\nspring-boot = { id = "org.springframework.boot", version.ref = "spring-boot" }` });
  assert.equal(used({ 'build.gradle.kts': 'plugins { id("org.springframework.boot") version "5.0.1" }' }), '5.0.1');
  assert.equal(used({ 'build.gradle': "plugins { id 'org.springframework.boot' version '5.0.0' }" }), '5.0.0');
  assert.equal(used({ 'app/build.gradle.kts': 'implementation(platform("org.springframework.boot:spring-boot-dependencies:2.7.18"))' }), '2.7.18');
  assert.equal(used(maven('2.7.0')), '2.7.0');
  assert.equal(used(catalog('5.2.1')), '5.2.1');
  assert.equal(used({ 'gradle/libs.versions.toml': '[plugins]\nboot = { id = "org.springframework.boot", version = "5.2.1" }' }), '5.2.1');
  // 공통 패키지를 빌드하는 버전과 같은 주 버전이면 알리지 않는다.
  const ours = readFileSync(new URL('../runtime/java/build.gradle.kts', import.meta.url), 'utf8').match(/spring-boot-dependencies:([\d.]+)/)[1];
  for (const files of [maven('4.1.0'), catalog('4.2.1'), maven(ours), catalog(ours), { 'build.gradle.kts': `id("org.springframework.boot") version "${ours}" apply false` }, { 'build.gradle.kts': 'kotlin("jvm") version "2.4.21"' }]) assert.equal(used(files), undefined);
});
