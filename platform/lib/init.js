// 프로젝트에 ojak을 처음 붙인다. 언어는 프로젝트 파일로 알아내고, 이미 있는 파일은 덮어쓰지 않는다.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { escapes } from './paths.js';
import { ROOT, SERVICE_NAME } from './catalog.js';
import { fail } from './fail.js';
import { LANGUAGES } from './languages/index.js';
import { FILE, schemaLine, schemaState, writeSchema } from './schema.js';
import { block, hook, hookRunsOjak, hookState, localHooks, rulesState } from './rules.js';

const VERIFY = '/platform/ci/verify.yml';
// ci/verify.yml의 작업이 쓰는 stage. 기존 파일이 stages를 직접 적었으면 여기 있는 것이 모두 있어야 파이프라인이 만들어진다.
const STAGES = ['test', 'build'];
function stageHint(text) {
  let config;
  try { config = parse(text, { logLevel: 'error' }); } catch { /* 읽지 못하면 아래의 일반 안내를 한다. */ }
  if (Array.isArray(config?.stages)) {
    const missing = STAGES.filter((s) => !config.stages.includes(s));
    return missing.length ? `Also add these to stages, or GitLab cannot create the pipeline: ${missing.join(', ')}` : undefined;
  }
  return !config || config.include ? `If an included file declares stages, they must contain ${STAGES.join(' and ')}.` : undefined;
}
const template = (name) => readFileSync(new URL(`../init/${name}`, import.meta.url), 'utf8');

/** 이미 설정한 서비스의 안쪽 폴더에서 실행했을 때의 안내. 저장소 밖은 보지 않는다. */
function outer(dir) {
  for (let at = resolve(dir); !existsSync(`${at}/.git`) && at !== dirname(at);) {
    at = dirname(at);
    if (existsSync(`${at}/ojak.yaml`)) return `This folder is inside a service that already has ${relative(dir, `${at}/ojak.yaml`)}. Go on with ojak search and ojak add here`;
  }
  return undefined;
}

function project(dir, options) {
  const files = [...new Set(Object.values(LANGUAGES).flatMap((l) => l.files))];
  const language = Object.keys(LANGUAGES).find((l) => LANGUAGES[l].files.some((f) => existsSync(`${dir}/${f}`)) && (LANGUAGES[l].detect?.(dir) ?? true)) ?? fail(`There is no project file, so the language is unknown. ${outer(dir) ?? `Run this in a folder that has one of ${files.join(', ')}`}`);
  const { candidates = [], ...place } = LANGUAGES[language].init(dir, options);
  return { candidates, config: { language, ...place, ...(options.output && !place.package && { output: options.output }) } };
}

/** 서비스 하나가 저장소 하나면 받은 폴더의 이름은 사람마다 다를 수 있어 origin의 이름을 쓴다. 저장소 안쪽 폴더는 폴더 이름을 쓴다. */
function repositoryName(dir) {
  if (!existsSync(`${dir}/.git`)) return undefined;
  const { stdout } = spawnSync('git', ['-C', dir, 'config', '--get', 'remote.origin.url'], { encoding: 'utf8' });
  const name = stdout?.trim().replace(/\/?(?:\.git)?\/?$/, '').split(/[/:]/).at(-1);
  return name && SERVICE_NAME.test(name) ? name : undefined;
}

/** npm, pnpm, yarn으로 묶은 프로젝트의 경로. 이런 폴더는 대개 서비스가 아니라 여러 서비스를 담은 저장소의 맨 위다. Gradle, Go, Cargo는 서비스 하나를 여러 모듈로 나누기도 해서 보지 않는다. */
function workspaces(dir) {
  const read = (file, key) => { try { const found = parse(readFileSync(`${dir}/${file}`, 'utf8'))?.[key]; return Array.isArray(found) ? found : found?.packages ?? []; } catch { return []; } };
  return [...new Set([...read('package.json', 'workspaces'), ...read('pnpm-workspace.yaml', 'packages')])].filter((path) => typeof path === 'string' && !path.startsWith('!'));
}

/** 설정 파일을 두는 저장소의 맨 위 폴더. Git 저장소 밖에서 실행하면 ROOT가 이 폴더와 상관없는 플랫폼 저장소일 수 있다. */
export const repositoryOf = (dir = process.cwd()) => (existsSync(`${ROOT}.git`) && `${resolve(dir)}/`.startsWith(ROOT) ? resolve(ROOT) : dir);

export function init(options, ci, dir = process.cwd()) {
  const root = repositoryOf(dir), done = [];
  const create = (file, text) => {
    if (existsSync(file)) return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    done.push(relative(dir, file));
  };
  // 이미 설정한 폴더는 파일에 적힌 이름을 쓴다.
  const written = existsSync(`${dir}/ojak.yaml`) ? parse(readFileSync(`${dir}/ojak.yaml`, 'utf8')) : undefined;
  // 파일이 있으면 옵션을 쓰지 않는다. 바뀐 것으로 알지 않게 멈춘다.
  const given = ['service', 'output', 'package'].filter((o) => options[o] !== undefined && options[o] !== written?.[o]);
  if (written && given.length) fail(`This folder already has an ojak.yaml. To change ${given.join(' and ')}, edit the file, then run ojak update`);
  const service = written?.service ?? options.service ?? repositoryName(dir) ?? basename(dir);
  const members = !written && !options.service ? workspaces(dir) : [];
  if (members.length) fail(`This folder groups several projects (${members.join(', ')}). Run ojak init in the folder of each service. If the whole folder is one service, give its name: ojak init --service ${SERVICE_NAME.test(service) ? service : '<name>'}`);
  // 계약 ID에 쓸 수 있는 글자만 받는다.
  if (!written && !SERVICE_NAME.test(service)) fail(`This service name cannot be used in a contract ID: ${service}. Use letters, digits, - and . as in order-api, with --service`);
  // Re-running init for an already configured app must not infer a new module or package.
  const { candidates, config: found } = written?.language && Object.hasOwn(LANGUAGES, written.language)
    ? { candidates: [], config: written } : project(dir, options);
  const config = { service, ...found };
  if (config.output && escapes(root, dir, config.output)) fail(`output points outside the repository: ${config.output}`);
  create(`${dir}/ojak.yaml`, `${schemaLine(root, dir)}\n${Object.entries(config).map(([k, v]) => `${k}: ${v}\n`).join('')}`);
  if (schemaState(root) === 'missing' && writeSchema(root)) done.push(relative(dir, `${root}/${FILE}`));

  const agents = `${root}/AGENTS.md`, before = existsSync(agents) ? readFileSync(agents, 'utf8') : '';
  if (!before.includes('ojak')) {
    writeFileSync(agents, `${before && `${before.trimEnd()}\n\n`}${block()}`);
    done.push(relative(dir, agents));
  }
  create(`${root}/CLAUDE.md`, '@AGENTS.md\n');
  // Claude Code와 Codex가 읽는 MCP 설정. 이미 있으면 고치지 않고 알려 준다.
  const mcp = { '.mcp.json': template('mcp.json'), '.codex/config.toml': template('codex.toml') };
  for (const [file, text] of Object.entries(mcp)) create(`${root}/${file}`, text);
  const withoutMcp = Object.keys(mcp).filter((file) => !readFileSync(`${root}/${file}`, 'utf8').includes('ojak'));
  const ciFile = `${root}/.gitlab-ci.yml`, include = `include:
  - project: ${ci.project}
    ref: ${ci.ref}
    file: ${VERIFY}
    inputs: { image: "${ci.image}" }
`;
  create(ciFile, `stages: [test, build, deploy]\n${include}`);
  const ciToAdd = readFileSync(ciFile, 'utf8').includes(VERIFY) ? undefined : include.trimEnd();
  const ciStages = ciToAdd && stageHint(readFileSync(ciFile, 'utf8'));
  if (hookState(root) === 'missing') { create(`${root}/.githooks/pre-commit`, hook()); chmodSync(`${root}/.githooks/pre-commit`, 0o755); }
  // 커밋 훅은 저장소에 담기지 않는 설정이라, 저장소를 새로 받은 사람도 ojak init을 한 번 실행한다.
  const hooks = existsSync(`${root}/.git`) && (() => { try { return execFileSync('git', ['config', 'core.hooksPath'], { cwd: root, encoding: 'utf8' }).trim(); } catch { return ''; } })();
  // core.hooksPath를 정하면 Git은 .git/hooks를 읽지 않는다. 그곳에 이미 훅이 있으면 끄지 않도록 정하지 않고 알린다.
  const own = hooks === '' ? localHooks(root) : [];
  if (hooks === '' && !own.length) execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root });
  const mcpToAdd = Object.fromEntries(withoutMcp.map((file) => [file, mcp[file].trimEnd()]));
  const unsupported = LANGUAGES[config.language].unsupported?.(root, dir);
  return { config, created: !written, unsupported, candidates, files: done, outdated: ['old', 'unmarked'].includes(rulesState(root)) || hookState(root) === 'old', mcpToAdd, ciToAdd, ciStages, otherHooks: own.length ? own.join(', ') : hooks && hooks !== '.githooks' ? hooks : undefined, hookWithout: hookState(root) === 'edited' && !hookRunsOjak(root) };
}
