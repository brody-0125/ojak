// ojak init이 생성 코드를 둘 모듈을 고른다. 다른 서비스를 호출하는 코드는 헥사고날 구조에서 나가는 쪽 어댑터의 모듈에 둔다.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fail } from './fail.js';
import { findFiles } from './paths.js';

const OUT = new Set(['infrastructure', 'infra', 'adapter-out', 'adapters-out', 'out-adapter', 'out-adapters', 'adapter-outbound', 'outbound']);
/** adapter/out처럼 두 폴더로 나눈 이름도 adapter-out으로 본다. */
const isOut = (folder) => { const parts = folder.split('/'); return OUT.has(parts.at(-1)) || OUT.has(parts.slice(-2).join('-')); };
const isUnderOut = (folder) => folder.split('/').some((_, i, parts) => isOut(parts.slice(0, i + 1).join('/')));

/** 모듈의 경로에서 패키지에 쓸 부분. adapter/out은 그대로, services/shop/infrastructure는 infrastructure만 쓴다. */
function outName(folder) {
  const parts = folder.split('/'), at = parts.findIndex((_, i) => isOut(parts.slice(0, i + 1).join('/')));
  return at < 0 ? parts.at(-1) : parts.slice(OUT.has(parts[at]) ? at : at - 1).join('/');
}

function modules(dir) {
  const built = ['build.gradle.kts', 'build.gradle', 'pom.xml'].flatMap((name) => findFiles(dir, name)).map((file) => posix.dirname(file));
  return [...new Set(built)].filter((folder) => folder !== '.').sort();
}
/** 나가는 쪽 어댑터의 모듈이 하나면 그 모듈을, 여럿이면 후보를 돌려준다. */
function outModule(dir) {
  const all = modules(dir), exact = all.filter(isOut), found = exact.length ? exact : all.filter(isUnderOut);
  return found.length === 1 ? { module: found[0] } : { candidates: found };
}

const packageIn = (file) => /^package\s+([\w.]+)/m.exec(readFileSync(file, 'utf8'))?.[1];
/** 모듈의 코드가 함께 쓰는 패키지. infrastructure.repository처럼 더 나뉘었으면 모듈의 이름이 나오는 곳까지만 쓴다. */
function packageOfModule(dir, sources, extension) {
  const found = globSync(`**/*${extension}`, { cwd: `${dir}/${sources}` }).map((file) => packageIn(`${dir}/${sources}/${file}`)).filter(Boolean).map((name) => name.split('.'));
  if (!found.length) return undefined;
  const shared = found.reduce((a, b) => { const end = a.findIndex((part, i) => part !== b[i]); return end < 0 ? a : a.slice(0, end); });
  const end = shared.findIndex((_, i) => isOut(shared.slice(0, i + 1).join('/')));
  return shared.length > 1 ? shared.slice(0, end < 0 ? shared.length : end + 1).join('.') : undefined;
}

/** Kotlin과 Java 프로젝트의 output과 package */
export function jvmPlace(dir, options, language) {
  const extension = language === 'java' ? '.java' : '.kt', folder = `src/main/${language}`;
  const named = globSync(`**/${folder}/**/*Application${extension}`, { cwd: dir })[0];
  // 시작 클래스의 이름이 Application으로 끝나지 않는 프로젝트도 있다.
  const main = named ?? globSync(`**/${folder}/**/*${extension}`, { cwd: dir }).find((file) => readFileSync(`${dir}/${file}`, 'utf8').includes('@SpringBootApplication')), appModule = main ? main.slice(0, main.indexOf(folder)).replace(/\/$/, '') : '';
  const { module, candidates = [] } = options.output ? {} : outModule(dir);
  const output = options.output ? (options.output.includes('src/main/') ? options.output : posix.join(options.output, folder)) : posix.join(module ?? appModule, folder);
  const chosen = output.slice(0, output.indexOf('src/main/')).replace(/\/$/, '');
  const app = main && packageIn(`${dir}/${main}`);
  // 비어 있는 모듈은 Application의 패키지에서 그 모듈의 이름만 바꾼다. commerce.order.api는 commerce.order.infrastructure가 된다.
  const beside = () => { const parts = app.split('.'), last = posix.basename(appModule); return [...(parts.length > 1 && parts.at(-1) === last ? parts.slice(0, -1) : parts), ...outName(chosen).split(/[^A-Za-z0-9_]+/)].filter(Boolean).join('.'); };
  const base = options.package ?? (chosen === appModule && app ? app : packageOfModule(dir, output, extension) ?? (app && beside())) ?? fail('The base package is unknown. Give it like --package commerce.recommend');
  return { output, package: `${base}.client`, candidates };
}

/** 모듈을 나누지 않는 언어에서 나가는 쪽 어댑터의 폴더 */
export const outFolder = (dir, parent) => [...OUT].map((name) => `${parent}/${name}`).find((folder) => existsSync(`${dir}/${folder}`));
