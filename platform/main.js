// API 연동 지원 도구. 사용법은 platform/README.md에 있다.
import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parse } from 'yaml';
import { read, usage } from './lib/cli.js';
import { openCatalog, openEverything, OUTSIDE, ROOT, usedProposals } from './lib/catalog.js';
import { classify, fail, unknownApi, unknownContract, unknownOwner } from './lib/fail.js';
import { contractId, didYouMean } from './lib/discovery/near.js';
import { overlayOf } from './lib/overlay.js';
import { newerCommit, onDefaultBranch, requireOwner, SUPERSEDED } from './lib/ci.js';
import { deployGate, policy, PRODUCTION } from './lib/policy.js';
import { newer, VERSION } from './lib/version.js';
import { workspaceTarget } from './lib/workspace.js';

let command, args, options;
/** 프로젝트 폴더나 그 안쪽 폴더에서 실행하면 서비스 이름을 적지 않아도 된다. 저장소 안에서 가장 가까운 ojak.yaml을 쓴다. */
const here = () => {
  for (let at = process.cwd(); ; at = dirname(at)) {
    // 파일이 잘못됐으면 계약을 읽을 때 어느 파일인지 알린다.
    if (existsSync(`${at}/ojak.yaml`)) try { return parse(readFileSync(`${at}/ojak.yaml`, 'utf8'))?.service; } catch { return undefined; }
    if (existsSync(`${at}/.git`) || at === dirname(at)) return undefined;
  }
};
// Only a positional 'all' selects every project. An inferred 'all' is a service ID.
function generationTarget(catalog, requested, settings) {
  if (requested !== undefined) return requested === 'all' ? undefined : requested;
  return catalog.workspace ? workspaceTarget(catalog.root, catalog.workspace, process.cwd(), settings) : here() ?? undefined;
}
/** 서비스가 하나도 없을 때. 플랫폼 저장소와 CI 작업은 서비스가 없어도 성공하고, 그 밖에는 잘못된 폴더에서 실행했다고 알린다. */
function noService(root, message) {
  if (process.env.CI || existsSync(`${root}platform/policy.yaml`) || existsSync(`${root}specs`)) return console.log(message);
  return fail('No service with an ojak.yaml was found. Run this in a project folder, or set one up with ojak init');
}
/** 빠진 것의 이름을 주면 사용법 앞에 적는다. */
const need = (value, name) => value ?? fail(`${name ? `${name} is missing.\n` : ''}${usage(command)}`);
const needEnv = () => options.env ?? fail(`--env is missing. Available environments: ${Object.keys(policy.deployGate).join(', ')}\n${usage(command)}`);
/** ojak add처럼 <service>-api로 적은 계약의 이름도 받는다. */
const contractOf = (value) => contractId(need(value, 'The contract'));

/** 쉼표로 적은 목록. 앞뒤 공백과 빈 항목은 버린다. */
const names = (text) => [...new Set(String(text).split(',').map((x) => x.trim()).filter(Boolean))];

/** 필드는 API마다 다르므로 API를 하나만 고를 때 함께 적는다. */
/** 코드를 만들 때 읽을 계약의 출처 */
const sourceOf = ({ local, proposal }) => (local && proposal ? fail('Use only one of --proposal and --local') : { source: local ? 'local' : 'registry' });
/** 스펙에서 지운 계약을 검색과 포털에서 뺀다. 배포된 서비스가 아직 쓰는 계약은 남기고 알린다. */
async function unlistDeleted(catalog) {
  const { absent, unlist } = await import('./lib/registry.js'), { deployed } = await import('./lib/deployment/deployments.js');
  const deleted = await absent(catalog.owned, catalog.own);
  if (!deleted.length) return;
  const running = (await Promise.all(Object.keys(policy.deployGate).map((env) => deployed(env)))).flatMap((found) => [...found]);
  const users = (c) => [...new Set(running.filter(([name, records]) => name !== c.owner && records.some((r) => r.consumes[c.artifactId])).map(([name]) => name))];
  const [used, free] = [deleted.filter((c) => users(c).length), deleted.filter((c) => !users(c).length)];
  await unlist(free);
  if (free.length) console.log(`Removed from search and the portal, because their files are no longer in specs/: ${free.map((c) => c.artifactId).join(', ')}. The published versions are kept.`);
  for (const c of used) console.log(`${c.artifactId} is no longer in specs/, but deployed services still use it: ${users(c).join(', ')}. It stays in search until they are deployed without it and ojak publish runs again.`);
}

/** --operations에 적은 API 이름. 적지 않았으면 undefined다. */
const operationNames = ({ operations }) => {
  if (operations === undefined) return undefined;
  const found = names(operations);
  return found.length ? found : fail('--operations has no API name. Write names such as getOrder,listOrders');
};
const oneApi = ({ fields, operations }) => (!fields ? undefined : names(operations ?? '').length === 1 ? listed(fields) : fail('Use --fields only when --operations names exactly one API'));
/** 읽는 필드를 고르는 --fields. 이름이 하나도 없으면 고르지 않은 것과 구분되지 않으므로 멈춘다. */
const chosenFields = ({ fields }) => (fields === undefined ? undefined : names(fields).length ? names(fields) : fail('Give at least one field in --fields. For example --fields skus[].price'));
const listed = (text) => (text === 'all' ? 'all' : names(text));

const fieldText = (fields) => (Array.isArray(fields) ? fields.join(', ') : fields === 'all' ? 'all' : 'not declared');
const usedFields = (fields) => (fields && !Array.isArray(fields) && typeof fields === 'object' ? Object.entries(fields).map(([id, f]) => `\n    fields of ${id}: ${fieldText(f)}`).join('') : `\n    fields used: ${fieldText(fields)}`);

/** 검색은 등록된 계약만 본다. 찾지 못했으면 검토 중인 제안이 있다는 것을 알린다. */
async function tellProposals() {
  const open = (await (await import('./lib/explore.js')).listProposals()).filter((p) => p.status === 'reviewing');
  if (open.length) console.log(`Proposals in review are not searched: ${open.map((p) => `${p.name} (${p.id})`).join(', ')}. To see them, run ojak proposals.`);
}
/** 등록은 CI의 계정만 한다. 개발자가 실행했으면 언제 등록되는지와 그 전에 쓰는 방법을 알린다. */
function ciOnly(e) {
  if (e.status === 403 && !process.env.CI && !process.env.OJAK_CLIENT_ID) e.message += '. CI publishes contracts after the merge request is merged, and publishes a proposal from its proposal/<name> branch. To generate code before that, add --local to ojak add or ojak update';
  throw e;
}
/** 배포 기록도 CI의 계정만 바꾼다. */
function recordInCI(e) {
  if (e.status === 403 && !process.env.CI && !process.env.OJAK_CLIENT_ID) e.message += '. CI changes the deployment records. To remove a version that no longer runs, run the manual job ojak:retire in the pipeline of the default branch with the variables SERVICE, ENVIRONMENT and REVISION';
  throw e;
}
/** 이 저장소의 스펙과 ojak.yaml에서 찾은 규칙 위반 */
async function violationsOf(catalog) {
  const { lint } = await import('./lib/lint.js');
  const mine = new Set([...catalog.own.map((c) => `specs/${c.file}`), ...catalog.own.map((c) => `specs/${overlayOf(c.file)}`), ...catalog.projects.map((p) => p.file)]);
  // 읽지 않는 파일은 계약 목록에 없으므로 규칙 이름으로 남긴다.
  return (await lint(catalog)).filter((p) => p.rule === 'unread-file' || mine.has(p.file));
}

async function ruleProblems(catalog) {
  const problems = await violationsOf(catalog);
  for (const p of problems) console.log(`${p.file}:${p.line} ${p.rule}\n  ${p.message}`);
  for (const { create } of problems) if (create) console.log(`${create.file} does not exist yet. Create it with this content, then correct the values. x-privacy is none, indirect or direct.\n\n${create.text}`);
  return problems.length;
}

/** 이벤트에 필수 필드를 더하면 토픽에 남은 이전 메시지를 읽지 못한다. 배포된 버전끼리 비교해서는 나오지 않아 여기서 알려 준다. */
async function newlyRequired(catalog) {
  const { requiredInEvents } = await import('./lib/deployment/impact.js');
  return requiredInEvents(catalog).then((found) => ({ found }), (error) => ({ error }));
}
async function warnRequired(asked) {
  const { found = [], error } = await asked;
  if (error && (process.env.CI || error.status)) throw error;
  if (error) console.log(`Could not check for new required fields. ${error.message}`);
  for (const { id, fields, days } of found) console.log(`WARNING ${id}: required field added: ${fields.join(', ')}\n  Older messages still in the topic lack this field, so subscribers built with the new code cannot read them. Add it as an optional field. To make it required, every publisher must fill it in first and then the retention period of ${days} days must pass.`);
}

/** 짝지어 본 연동마다 깨지는 곳과 할 일을 적는다. */
function printPairs(results) {
  for (const r of results.filter((x) => x.problems.length)) {
    console.log(`${r.problems.some((p) => p.level === 'block') ? 'BREAKING' : 'WARNING'} ${r.contract} (${r.role === 'provider' ? 'consumer' : 'provider'} ${r.other}${r.revision ? ` ${r.revision}` : ''}, ${r.otherVersion ? `deployed version ${r.otherVersion}` : 'no version to compare'})`);
    for (const p of r.problems) console.log(`  - ${p.path}: ${p.message}`);
    if (r.advice) console.log(`  Next step: ${r.advice}`);
  }
}

/** 기본 브랜치에 더 새로운 커밋이 있으면 그 커밋의 파이프라인이 처리한다. */
async function skipOld(what) {
  const newer = await newerCommit();
  if (newer) console.log(`The default branch has a newer commit (${newer.slice(0, 8)}), so ${what} skipped. To go back to an earlier contract, merge a commit that reverts it.`);
  return Boolean(newer);
}

/**
 * 병합이 잇달으면 앞선 커밋의 계약은 등록되지 않는다. 그 커밋은 배포하지 않고 다음 파이프라인에 맡긴다.
 * 계약이 이미 등록된 이전 커밋은 되돌리기 위해 다시 배포하는 것이므로 막지 않는다.
 */
async function skipDeploy(catalog, names) {
  if (!onDefaultBranch()) return false;
  const newer = await newerCommit();
  if (!newer) return false;
  const { versionOfContent } = await import('./lib/registry.js');
  const contracts = names.flatMap((n) => catalog.project(n).provides);
  if ((await Promise.all(contracts.map((id) => versionOfContent(catalog.byId.get(id))))).every(Boolean)) return false;
  console.log(`The default branch has a newer commit (${newer.slice(0, 8)}) and the contracts of this commit are not published, so it is not deployed. The pipeline of the newer commit will deploy.`);
  process.exitCode = SUPERSEDED;
  return true;
}

/** 모의 서버의 주소를 환경 변수로 출력한다. 그대로 .env에 저장할 수 있게 안내는 표준 오류로 보낸다. */
async function listMocks() {
  const { mockAddresses } = await import('./lib/mocks.js'), { devProxy, usesOrval } = await import('./lib/orval.js');
  const catalog = await openCatalog({ proposal: options.proposal }), name = options.service ?? here(), project = name && catalog.project(name);
  const { found, missing } = await mockAddresses(catalog, project, options.proposal), browser = project && usesOrval(project);
  if (!found.length) return console.error(project ? `${name} calls no API of another service. Add one with ojak add.` : 'There is no REST or GraphQL contract.');
  const plain = (value) => (/^[\w.~:/%-]+$/.test(value) ? value : `'${value}'`);
  for (const { name: variable, url } of found) console.log(`${variable}=${plain(url)}`);
  // 모의 서버는 키를 확인하지 않지만, 생성 코드는 키가 없으면 시작하지 않는다.
  if (!browser && found.some((x) => x.rest)) console.log('SERVICE_KEY=local');
  if (missing.length) console.error(`Not on the mock server yet: ${missing.join(', ')}. ${options.proposal ? `CI registers them with ojak mock --proposal ${options.proposal}.` : 'CI registers them with ojak mock after a merge.'}`);
  if (found.some((x) => x.rest)) console.error('REST mocks answer with the success response. To get an error response in the spec, send the header Prefer: code=<status>, such as Prefer: code=404.');
  const apis = browser ? found.filter((x) => x.rest) : [];
  if (apis.length) console.error(`Browser code calls the mock server through the proxy of the development server, because CORS blocks a direct call.\n1. Set settings.baseUrl to '/api' in ${project.output}/http.ts\n2. With Vite, add this to vite.config.js and start the development server:\n   server: { proxy: { ${devProxy(project, catalog.docs, apis)} } },`);
  if (['kotlin', 'java'].includes(project?.language)) console.error('Spring reads the addresses from clients.<service> and the key from service.key. Use the variables there, for example ${' + found[0].name + '}.');
}

const commands = {
  async login() {
    const { login, deviceLogin } = await import('./lib/auth.js');
    const [{ REGISTRY_URL }, { URL_BASE }] = await Promise.all([import('./lib/registry.js'), import('./lib/mocks.js')]);
    const show = (url) => console.log(`Open this address in a browser to log in: ${url}`);
    if (!options.device) console.log('If you cannot use a browser on this computer (for example over SSH), press Ctrl+C and run ojak login --device.');
    console.log(`Logged in as ${await (options.device ? deviceLogin : login)(show, { registry: REGISTRY_URL, mocks: URL_BASE })}.`);
  },
  async logout() {
    await (await import('./lib/auth.js')).logout();
    console.log('Logged out.');
  },
  async status() {
    const { status } = await import('./lib/status.js'), found = await status({ name: here(), support: policy.support });
    if (options.json) console.log(JSON.stringify(found, null, 2));
    else for (const x of found) console.log(`${{ ok: 'OK  ', note: 'NOTE', fix: 'FIX ' }[x.state]}  ${x.name.padEnd(15)} ${x.text}${x.next ? `\n${' '.repeat(22)}${x.next}` : ''}`);
    if (found.some((x) => x.state === 'fix')) process.exitCode = 1;
  },
  async init() {
    const { init, repositoryOf } = await import('./lib/init.js');
    if (options.refresh) {
      if (options.service || options.package || options.output) fail('Use --refresh without other options. It changes only the agent rules, the commit hook and the schema of ojak.yaml');
      const { changed, notes } = (await import('./lib/rules.js')).refresh(repositoryOf());
      console.log(changed.length ? `Updated: ${changed.join(', ')}. Review the change and commit it.` : 'The agent rules, the commit hook and the schema of ojak.yaml are already up to date.');
      for (const line of notes) console.log(line);
      return;
    }
    const { config, created, unsupported, candidates, files, outdated, otherHooks, hookWithout, mcpToAdd, ciToAdd, ciStages } = init(options, policy.ci);
    console.log(`ojak is set up for ${config.service} (${config.language}${config.client ? `, ${config.client}` : ''}).${files.length ? `\nCreated files: ${files.join(', ')}` : ' No new files were created.'}`);
    if (created) console.log(`Generated code goes to ${config.output}. To put it elsewhere, change output${config.package ? ' and package' : ''} in ojak.yaml before the next step.`);
    if (unsupported) console.log(unsupported);
    if (created && candidates.length) console.log(`More than one module could hold the code that calls other services: ${candidates.join(', ')}. To choose one, set output in ojak.yaml, or set uses.<service>.output for each service.`);
    if (outdated) console.log('The agent rules or the commit hook are from an older ojak. To update them, run ojak init --refresh.');
    if (otherHooks) console.log(`A commit hook is already in use: ${otherHooks}. Run .githooks/pre-commit from that hook.`);
    if (hookWithout) console.log(`The existing .githooks/pre-commit was not changed. To check contracts before a commit, add this line to it: ${(await import('./lib/rules.js')).HOOK_LINE}`);
    if (ciToAdd) console.log(`The existing .gitlab-ci.yml was not changed. To check contracts in CI, add the following. If it already has include, only add the items to the list.\n${ciToAdd}${ciStages ? `\n${ciStages}` : ''}`);
    for (const [file, text] of Object.entries(mcpToAdd)) console.log(`The existing ${file} was not changed. To let coding agents use ojak, add this to it. Keep the servers that are already there:\n${text}`);
    console.log('Next: find an API with ojak search, then run ojak add <service>-api --operations <API> --fields <fields you read>');
  },
  async 'seal-contracts'() {
    if (OUTSIDE) fail('Run ojak seal-contracts inside the contract repository.');
    const { sealContracts } = await import('./lib/specs.js');
    const receipt = sealContracts(`${ROOT}specs`);
    console.log(`Sealed ${receipt.files.length} staged contract files for ${receipt.sourceRevision} in .ojak-export.json.`);
  },
  async publish() {
    const { publish } = await import('./lib/registry.js');
    if (options.reason !== undefined && !options['allow-breaking']) fail('Use --reason only with --allow-breaking');
    if (options['allow-breaking'] && !options.reason?.trim()) fail('Give --reason together with --allow-breaking. It is saved with the registered version');
    if (await skipOld('publishing was')) return;
    const catalog = await openCatalog();
    requireOwner(catalog.own.map((c) => c.owner));
    const r = await publish(catalog.contracts, catalog.own, { allowBreaking: options['allow-breaking'], reason: options.reason }).catch(ciOnly);
    console.log(`Published contracts: ${r.created} new, ${r.updated} new versions, ${r.unchanged} unchanged${r.rules ? `, compatibility rules reapplied to ${r.rules}` : ''}`);
    await unlistDeleted(catalog);
    if (r.excluded.length) console.log(`Earlier versions of ${options['allow-breaking']} (${r.excluded.join(', ')}) are not compatible with the new version and are not compared when publishing. ojak impact still checks the effect on deployed services.`);
  },
  async propose() {
    const { propose, withdraw } = await import('./lib/registry.js');
    const name = need(args[0]), catalog = await openCatalog();
    if (!/^[a-z0-9-]+$/.test(name)) fail('A proposal name can only use lowercase letters, digits and -');
    if (options.withdraw) {
      if (options.url) fail('Use --withdraw without --url');
      const ids = await withdraw(name).catch(ciOnly);
      return console.log(`Withdrew the proposal ${name}: ${ids.join(', ')}. Services that generated code from it have to remove its APIs from ojak.yaml. ojak check tells them.`);
    }
    const result = await propose(catalog.own, name, options.url ?? (await import('./lib/approval.js')).mergeRequestLink(process.env)).catch(ciOnly);
    for (const r of result) console.log(`${r.id}: revision ${r.revision}${r.changed ? '' : ' (unchanged)'}`);
    console.log(result.length ? `To use this proposal from another service: ojak add <service>-api --proposal ${name}` : 'No spec differs from the published contracts.');
  },
  async proposals() {
    const open = await (await import('./lib/explore.js')).listProposals();
    if (options.json) return console.log(JSON.stringify({ proposals: open }, null, 2));
    if (!open.length) console.log('There is no proposal.');
    for (const p of open) console.log(`${p.name}  ${p.id}  revision ${p.revision}  ${p.mergedVersion ? `merged (version ${p.mergedVersion})` : 'in review'}  ${p.reviewUrl ?? ''}`.trimEnd());
    if (open.some((p) => p.status === 'reviewing')) console.log('To read one, run ojak show <contract> --proposal <proposal>. To use it, run ojak add <service>-api --proposal <proposal>.');
  },
  async approval() {
    const { checkApproval } = await import('./lib/approval.js');
    const { needed, results } = await checkApproval(await openCatalog(), policy.approval);
    if (!needed) return console.log('This is not a proposal for a new spec, so approvals are not checked.');
    for (const r of results) {
      console.log(`${r.ok ? 'APPROVED' : 'APPROVAL NEEDED'}  ${r.role} (${r.teams.join(', ')}): ${r.alone ? 'passed because nobody else can approve' : r.ok ? r.by.join(', ') : r.noPeople ? 'no person can approve. Add one to approval.teams in platform/policy.yaml' : `one of ${r.others.join(', ')}`}`);
      if (!r.ok && r.stale.length) console.log(`  These approvals were given before the content changed. Revoke them and approve again: ${r.stale.join(', ')}`);
    }
    if (results.every((r) => r.ok)) return console.log('All required approvals are in.');
    console.log('Approve the MR and run this job again. GitLab does not rerun a pipeline on approval alone.');
    process.exitCode = 1;
  },
  async pull() {
    const { pull } = await import('./lib/registry.js');
    const id = contractOf(args[0]);
    console.log(`${id} version ${await pull(id, need(args[1], 'The file'))}`);
  },
  async impact() {
    if (options.guide) return console.log((await import('./lib/rules.js')).meaningProcedure().trimEnd());
    const { impact, impactMarkdown, blocking } = await import('./lib/deployment/impact.js');
    const judged = options.judgments && await import('./lib/compatibility/judgments.js'), judgments = judged && judged.readJudgments(options.judgments);
    const env = options.env ?? PRODUCTION, catalog = await openCatalog(), changed = await impact(catalog, env);
    if (judgments) for (const j of judged.applyJudgments(catalog, changed, judgments)) console.error(`Out of date judgment, not shown: ${j.change}${j.service ? ` (${j.service})` : ''}`);
    // --json은 MCP의 check_impact와 같은 형식이다.
    console.log(options.json ? JSON.stringify((await import('./lib/explore.js')).report(changed, env), null, 2) : impactMarkdown(changed, env));
    if (changed.some((c) => c.violation || c.users.some((u) => blocking(u.problems)))) process.exitCode = 1;
  },
  async 'can-i-deploy'() {
    const { canIDeploy, blocking } = await import('./lib/deployment/impact.js');
    const service = need(args[0] ?? here(), 'The service'), env = needEnv(), gate = deployGate(env), catalog = await openCatalog({ locked: true });
    requireOwner([service]);
    if (await skipDeploy(catalog, [service])) return;
    const results = await canIDeploy(catalog, service, env);
    const report = (await import('./lib/explore.js')).deployReport(results, service, env);
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else {
      printPairs(results);
      const summary = {
        NO_COMPARISONS: `No integrations to compare in ${env}. Compatibility has not been established.`,
        UNKNOWN: `Missing provider deployment records in ${env}.`,
        COMPATIBLE: `Safe to deploy to ${env}. Checked ${results.length} integration(s).`,
        INCOMPATIBLE: `Deploying to ${env} breaks ${results.filter((r) => blocking(r.problems)).length} integration(s).`,
      };
      console.log(summary[report.verdict] + (!report.safe && gate === 'report' ? ' This environment only reports.' : ''));
    }
    if (!report.allowed) process.exitCode = 1;
  },
  async 'record-deploy'() {
    const { recordDeployment, startDeployment } = await import('./lib/deployment/deployments.js');
    const env = needEnv(), catalog = await openCatalog({ locked: true }), gate = deployGate(env);
    const names = need(args[0], 'The service') === 'all' ? catalog.projects.map((p) => p.name) : [args[0]];
    requireOwner(names);
    if (await skipDeploy(catalog, names)) return;
    for (const name of names) {
      if (!options.rolling) { await recordDeployment(catalog, env, name, options.revision ?? 'local'); continue; }
      const broken = await startDeployment(catalog, env, name, options.revision ?? 'local', gate === 'block');
      printPairs(broken);
      if (broken.length && gate === 'block') {
        console.log(`Do not deploy ${name} to ${env}. ${broken.length} integration(s) failed the rollout check. The previous deployment record was restored. Resolve the findings before retrying.`);
        process.exitCode = 1;
        return;
      }
    }
    console.log(`Recorded ${options.rolling ? 'the start of the deployment' : 'the deployment'} to ${env}: ${names.join(', ')}`);
  },
  async retire() {
    const { retireDeployment } = await import('./lib/deployment/deployments.js');
    const service = need(args[0], 'The service');
    requireOwner([service]);
    const left = await retireDeployment(needEnv(), service, need(options.revision, '--revision')).catch(recordInCI);
    console.log(`Removed ${service} ${options.revision} from the ${options.env} record. Running versions: ${left.join(', ') || 'none'}`);
  },
  async add() {
    const { declare, declareAndGenerate, guidance, serviceNamed } = await import('./lib/generation/codegen.js');
    const source = sourceOf(options), asked = need(args[0], 'The service to call'), name = need(options.service ?? here(), '--service');
    let isNew, target;
    const { declared: { added, denied, removed, deprecated }, result } = await declareAndGenerate(() => openCatalog({ proposal: options.proposal }), name, (before) => {
      target = serviceNamed(before, asked.replace(/-api$/, ''));
      isNew = !before.project(name).apis.some((a) => a.service === target);
      return declare(before, name, target, operationNames(options), before.docs.has(`${target}-openapi`) ? oneApi(options) : undefined);
    }, source);
    console.log(added.length ? `Added the ${target} integration to ${name}: ${added.join(', ')}` : options.fields && !denied.length ? `Declared the fields that ${name} uses from ${names(options.operations)[0]} of ${target}.` : `${name} already uses these APIs of ${target}. The code was generated again.`);
    if (added.length && !options.fields) console.log(`All fields were declared as used. To declare only the fields you use, run ojak fields ${target}-api ${added.length === 1 ? added[0] : '<API>'} --only <fields>${here() ? '' : ` --service ${name}`}`);
    if (deprecated) console.log(deprecated);
    for (const [operation, fields] of Object.entries(removed)) console.log(`No longer declared for ${operation}: ${fields.join(', ')}`);
    if (denied.length) console.log(`APIs left out because they need approval: ${denied.join(', ')}`);
    if (result.created) console.log(`Set the address and authentication in this file: ${result.created}`);
    for (const line of guidance({ ...result, created: undefined, trying: undefined, denied: [] })) console.log(line);
    for (const code of [result.receive, result.send]) if (code) console.log(`\n${code}\n`);
    if (isNew) console.log(`To run without the real ${target}, use the mock server: ojak mock --list${options.proposal ? ` --proposal ${options.proposal}` : ''}`);
  },
  async fields() {
    const { eventSchema, responseSchema } = await import('./lib/compatibility/compat.js');
    const { keep, leaves, remaining } = await import('./lib/contracts/fields.js');
    const id = contractOf(args[0]), operation = id.endsWith('-openapi') ? args[1] : undefined;
    const catalog = await openCatalog(), contract = catalog.byId.get(id) ?? unknownContract(id, [...catalog.byId.keys()]);
    if (['ASYNCAPI', 'GRAPHQL'].includes(contract.type)) fail(`Used fields are not declared for ${id}. ${contract.type === 'GRAPHQL' ? 'For GraphQL they are read from your queries' : 'For events, give the topic name'}`);
    if (id.endsWith('-openapi') && !operation) fail(`The operationId is missing. APIs of ${id}: ${Object.values(parse(contract.content).paths).flatMap((methods) => Object.values(methods)).map((o) => o?.operationId).filter(Boolean).join(', ')}\n${usage(command)}`);
    const schema = operation ? responseSchema(contract, operation) ?? fail(`This API has no response body: ${operation}`) : eventSchema(contract);
    const { only, except, all } = options, given = [only, except, all].filter((x) => x !== undefined).length;
    if (!given && (options.service || options.local)) fail(`Use ${options.service ? '--service' : '--local'} only with --only, --except or --all`);
    if (!given) return console.log(leaves(schema).join('\n'));
    if (given > 1) fail(`Use only one of --only, --except and --all\n${usage(command)}`);
    const { declareAndGenerate, declareFields } = await import('./lib/generation/codegen.js');
    const fields = all ? 'all' : except ? remaining(schema, listed(except)) : listed(only), name = need(options.service ?? here(), '--service');
    keep(schema, fields);
    const { declared: file, result } = await declareAndGenerate(openCatalog, name, (before) => declareFields(before, name, id, operation, fields), sourceOf(options));
    console.log(`Written to ${file}. ${operation ?? id}: ${fields === 'all' ? 'all' : fields.join(', ')}`);
    if (result) console.log(`Regenerated ${result.files} file(s).`);
  },
  async update() {
    const { generate, guidance } = await import('./lib/generation/codegen.js'), { exclusive } = await import('./lib/exclusive.js');
    const source = sourceOf(options);
    const made = await exclusive(async () => {
      const catalog = await openCatalog({ proposal: options.proposal });
      const name = generationTarget(catalog, args[0]);
      const projects = name === undefined ? catalog.projects.filter((p) => !p.external && p.language) : [catalog.project(name)];
      if (projects.some((p) => !p.language)) fail(`The ojak.yaml of ${name} has no language. Set the language to generate code`);
      if (!projects.length) return noService(catalog.root, 'There is no service to generate code for.') ?? [];
      return generate(catalog, projects, source).catch((e) => {
        const proposal = !options.proposal && projects.flatMap(usedProposals)[0]?.name;
        if (proposal) e.message += `\nSome code was generated from a proposed spec. Until the proposal is merged, run again with --proposal ${proposal}. If it was withdrawn, remove its APIs from ojak.yaml`;
        throw e;
      });
    });
    for (const r of made) {
      console.log(`${r.name}: ${r.changed.length ? `changed contracts ${r.changed.join(', ')}` : 'no changed contracts'}, ${r.files} generated file(s)${!r.changed.length && r.rewritten ? `, ${r.rewritten} changed because ojak.yaml or the common settings changed` : ''}`);
      for (const line of guidance(r)) console.log(`${r.name}: ${line}`);
      for (const code of [r.receive, r.send]) if (code) console.log(`\n${code}`);
    }
  },
  async check() {
    const { checkGenerated } = await import('./lib/generation/codegen.js'), { deprecatedUses } = await import('./lib/deployment/impact.js');
    const catalog = await openCatalog({ locked: true });
    const name = generationTarget(catalog, args[0], { checking: true });
    (await import('./lib/readable.js')).requireReadable(catalog.own, catalog.docs);
    const projects = name === undefined ? catalog.projects.filter((x) => !x.external) : [catalog.project(name)];
    requireOwner(projects.map((p) => p.name), { reading: true });
    if (!projects.length && !existsSync(`${catalog.root}specs`)) return noService(catalog.root, 'There is no service to check.');
    let count = 0, waiting = 0, ungenerated = false, unseen = false;
    // 전체를 확인할 때는 지금 고치는 서비스의 알림만 자세히 적는다. 문제는 어느 서비스든 모두 적는다.
    const quiet = name === undefined && !process.env.CI, others = [];
    let changed;
    const required = newlyRequired(catalog); // 레지스트리의 답을 기다리는 동안 생성 코드를 확인한다.
    for (const p of projects) {
      const { problems, updates, local = [], ignored = [], undeclared, denied, hidden = [], madeBy } = await checkGenerated(catalog, p);
      const notices = [], tell = (line) => notices.push(`${p.name}: ${line}`);
      if (madeBy && madeBy !== VERSION) tell(`the code was generated by ojak ${madeBy}, and you are running ojak ${VERSION}.${newer(madeBy, VERSION) ? ' Update ojak before you run ojak update' : ''}`);
      const drafts = usedProposals(p), merged = drafts.length ? new Set((await (await import('./lib/explore.js')).listProposals().catch(() => [])).filter((x) => x.status === 'merged').map((x) => `${x.name} ${x.id}`)) : new Set();
      const isMerged = (u) => merged.has(`${u.name} ${u.id}`), proposal = drafts.find((u) => !isMerged(u))?.name, done = new Set(drafts.filter(isMerged).map((u) => u.id));
      const published = updates.filter((id) => !local.includes(id) && !done.has(id)), shown = published.find((id) => !id.endsWith('-asyncapi') && p.lock.contracts[id]?.version);
      if (published.length) tell(`new versions are available (ojak update ${p.name}${proposal ? ` --proposal ${proposal}` : ''}): ${published.join(', ')}${shown ? `. To see what changed: ojak diff ${shown} --from ${p.lock.contracts[shown].version} --caller ${p.name}` : ''}`);
      if (local.length) tell(`the specs in this repository differ from the published ones (ojak update ${p.name} --local generates from them): ${local.join(', ')}`);
      if (ignored.length) tell(`these entries of ojak.yaml have no effect: ${ignored.join('; ')}`);
      const old = deprecatedUses(catalog, p);
      if (old.length) tell(`the provider plans to remove these APIs or fields (deprecated). ojak show <contract> <API> shows the descriptions, which may name a replacement: ${old.join('; ')}`);
      if (undeclared.length) tell(`used fields are not declared, so all fields count as used. Add a field list or all to ojak.yaml: ${undeclared.join(', ')}${undeclared.some((id) => p.consumes.includes(id)) ? `. To stop receiving an event, also remove its receive operation from specs/asyncapi/${p.name}.yaml` : ''}`);
      for (const u of drafts) tell(isMerged(u) ? `the proposal ${u.name} is merged, but the code was generated before that. To move to the published version, run ojak update ${p.name}: ${u.id}` : `has code generated from the spec of proposal ${u.name}. It cannot be deployed until the proposal is merged: ${u.id}`);
      if (notices.length && quiet) changed ??= (await import('./lib/touched.js')).touched(catalog, projects);
      if (notices.length && changed?.size && !changed.has(p.name)) others.push(`${p.name} (${notices.length})`);
      else for (const line of notices) console.log(line);
      for (const problem of [...problems, ...hidden, ...denied]) console.log(`${p.name}: ${problem}`);
      count += problems.length;
      ungenerated ||= problems.some((x) => x.startsWith('Generated code is missing'));
      waiting += denied.length + hidden.length;
      unseen ||= hidden.length > 0;
    }
    if (others.length) console.log(`Notices about services you are not changing: ${others.join(', ')}. To read them, run ojak check <service>.`);
    if (!process.env.CI && ['old', 'unmarked'].includes((await import('./lib/rules.js')).rulesState(catalog.root.replace(/\/$/, '')))) console.log('The ojak rules in AGENTS.md are from an older ojak. To update them, run ojak init --refresh.');
    if (!process.env.CI && (await import('./lib/schema.js')).schemaState(catalog.root.replace(/\/$/, '')) === 'old') console.log('The schema of ojak.yaml in .ojak is from another ojak version. To update it, run ojak init --refresh.');
    const broken = await ruleProblems(catalog);
    await warnRequired(required);
    if (broken) console.log(`${broken} item(s) violate the spec rules.`);
    if (unseen) console.log('Correct .gitignore and commit the generated files.');
    if (count || !unseen) console.log(count ? 'Run ojak update and commit the changed files together.' : 'Generated code matches ojak.yaml and ojak.lock.json.');
    const proposed = count && projects.flatMap(usedProposals)[0]?.name;
    if (proposed) console.log(`Until the proposal is merged, generate services that use it with ojak update <service> --proposal ${proposed}.`);
    if (ungenerated) console.log('Generate code for contracts that are not published yet with ojak update --local.');
    if (count || waiting || broken) process.exitCode = 1;
  },
  async sync() {
    const { syncProtobuf } = await import('./lib/events/request.js');
    const changed = syncProtobuf(await openCatalog());
    console.log(changed.length ? `Documents with updated Protobuf copies: ${changed.join(', ')}` : 'No document needs updating.');
  },
  async lint() {
    const catalog = await openCatalog(), found = options.json && await violationsOf(catalog), count = found ? found.length : await ruleProblems(catalog);
    if (found) console.log(JSON.stringify({ safe: !count, violations: found.map(({ file, line, rule, message }) => ({ file, line, rule, message })) }, null, 2));
    else console.log(count ? `${count} item(s) violate the rules.` : 'No delivery rule or privacy rule is violated.');
    process.exitCode = count ? 1 : 0;
  },
  async request() {
    const { earlier, requestSubscription, requestTopic, teamsInUse, teamsOf } = await import('./lib/events/request.js');
    const [kind, topic] = args;
    if (!['topic', 'subscribe'].includes(kind)) fail(`${kind ? `Unknown request: ${kind}. Write topic (a new topic) or subscribe (an event that exists) first${kind.includes('.') ? `, such as ojak request subscribe ${kind}` : ''}\n` : ''}${usage(command)}`);
    need(topic, 'The topic');
    const known = await openCatalog(), before = kind === 'topic' ? earlier(known, topic) : {};
    const service = need(options.service ?? here() ?? before.service, '--service');
    const ignored = kind === 'subscribe' ? ['format', 'key', 'days'].filter((o) => options[o] !== undefined) : [];
    if (ignored.length) fail(`${ignored.map((o) => `--${o}`).join(', ')} is used only with ojak request topic`);
    const { exclusive } = await import('./lib/exclusive.js');
    const files = await exclusive(async () => (kind === 'topic' ? requestTopic(ROOT, topic, service, { format: options.format ?? before.format ?? 'protobuf', key: options.key ?? before.key, purpose: options.purpose ?? before.purpose, days: options.days ?? before.days, team: options.team, teams: teamsOf(known, service).others })
      : requestSubscription(await openCatalog(), topic, service, options.purpose, options.team, options.fields && listed(options.fields))));
    if (options.team) {
      const { own, others } = teamsOf(await openCatalog(), service), file = `specs/asyncapi/${service}.yaml`;
      if (own !== options.team) console.log(`--team ${options.team} was not used, because ${file} already names the team ${own}.`);
      // 팀 이름이 다르면 나중에 제안의 승인자를 찾지 못한다. 새 팀일 수도 있으므로 막지 않는다.
      else if (!others.includes(own)) console.log(`No other contract uses the team ${own}.${didYouMean(own, others) || teamsInUse(others)} If the name is wrong, fix it in ${file}. If it is a new team, add its approvers to approval.teams in platform/policy.yaml.`);
    }
    console.log(`Changed files: ${files.join(', ')}\n${kind === 'topic' ? 'Fill in the schema, then check' : 'Check'} with ojak lint, and open an MR. After the merge, the person who manages Kafka ${kind === 'topic' ? 'creates the topic' : 'grants the read access'} with ojak topics apply.`);
    if (kind === 'subscribe' && !options.fields && files.some((f) => f.endsWith('ojak.yaml'))) {
      const { eventSchema } = await import('./lib/compatibility/compat.js'), { leaves } = await import('./lib/contracts/fields.js');
      console.log(`All fields of ${topic} are declared as used. After you write the handler, narrow them with ojak fields ${topic} --only <fields>${here() ? '' : ` --service ${service}`}. Fields: ${leaves(eventSchema((await openCatalog()).byId.get(topic))).join(', ')}`);
    }
    console.log(`To generate code and see an example that ${kind === 'topic' ? 'publishes' : 'receives'} it, run ojak update ${service}. ${kind === 'topic' ? 'A new topic is not published yet, so add --local.' : 'If the topic is not published yet, add --local.'}`);
  },
  async 'data-contracts'() {
    const { checkMessages, publishDataContracts } = await import('./lib/datacontracts.js');
    if (args[0] === 'publish') {
      const r = await publishDataContracts(await openCatalog());
      return console.log(`Published data contracts: ${r.created} new, ${r.updated} new versions, ${r.unchanged} unchanged`);
    }
    if (args[0] !== 'check') fail(usage(command));
    const report = await checkMessages(await openCatalog(), { sample: options.sample ?? 200 }), broken = report.filter((r) => r.problems.size);
    for (const r of broken) console.log(`${r.address} (${r.owner})${[...r.problems].map(([p, n]) => `\n  ${p}${n > 1 ? ` (${n} times)` : ''}`).join('')}`);
    const empty = report.filter((r) => !r.checked).length;
    console.log(`Checked ${report.reduce((n, r) => n + r.checked, 0)} message(s) in ${report.length - empty} topic(s). ${broken.length ? `${broken.length} topic(s) differ from the contract` : 'All match the contract'}.${empty ? ` ${empty} topic(s) without messages were not checked.` : ''}`);
    if (broken.length) process.exitCode = 1;
  },
  async portal() {
    const dir = `${ROOT}platform`;
    if (!existsSync(`${dir}/portal/package.json`) && !existsSync(`${dir}/portal/dist`)) fail('The portal runs in the platform repository. Run ojak portal in a repository that has platform/portal');
    const { about } = await import('./lib/about.js'), { servePortal } = await import('./lib/portal-server.js');
    about(`${dir}/catalog.yaml`); // 잘못 적었으면 시작하기 전에 알린다.
    const { http, port, died } = await servePortal({ port: options.port, host: options.host, dist: `${dir}/portal/dist`, about: `${dir}/catalog.yaml` });
    (await import('./lib/graceful.js')).stopOnSignal(http);
    console.log(`Portal: http://localhost:${port}`);
    await died;
  },
  async mock() {
    if (options.list) return listMocks();
    if (options.service) fail('Use --service only with --list');
    if (!options.proposal && await skipOld('updating the mock server was')) return;
    const { importExtras, importSpecs, variableOf } = await import('./lib/mocks.js');
    // 제안은 이름을 붙인 별도 주소로 띄운다. 다른 서비스가 쓰는 모의 서버는 그대로다.
    const catalog = await openCatalog({ proposal: options.proposal });
    const urls = await importSpecs(catalog, policy.contractTest.values, options.proposal);
    if (options.proposal && !Object.keys(urls).length) console.log(`Proposal ${options.proposal} changes no REST API, so there is nothing to mock.`);
    // 제안을 띄울 때는 REST만 한다.
    if (!options.proposal) {
      Object.assign(urls, await importExtras(catalog));
      if (!Object.keys(urls).length) fail('There are no supported mockable contracts (REST, GraphQL or JSON events).');
    }
    for (const [service, url] of Object.entries(urls)) console.log(`${variableOf(service, service.endsWith('-events') ? 'TOPICS' : 'URL').padEnd(20)} ${url}`);
  },
  async 'send-event'() {
    const { sendEvent, parseEventData } = await import('./lib/sendevent.js'), event = need(args[0], 'The event');
    let given;
    if (options.data) {
      if (options.data !== '-' && !existsSync(options.data)) fail(`The file of --data does not exist: ${options.data}`);
      const text = readFileSync(options.data === '-' ? 0 : options.data, 'utf8');
      try { given = parseEventData(text); } catch (e) { fail(`--data is not JSON: ${e.message}`); }
    }
    const { id, key, value, brokers } = await sendEvent(await openCatalog(), event, given?.value, given?.numbers);
    console.log(`Sent ${event} to ${brokers.join(', ')} (ce_id ${id}, key ${key})\n${JSON.stringify(value, null, 2)}`);
  },
  async 'contract-test'() {
    const { contractTest } = await import('./lib/mocks.js');
    const service = need(args[0], 'The service'), endpoint = need(options.endpoint, '--endpoint');
    if (!/^https?:\/\//.test(endpoint) || !URL.canParse(endpoint)) fail(`--endpoint is an address that starts with http:// or https://: ${endpoint}`);
    const values = Object.fromEntries((options.with?.split(',') ?? []).map((x) => (x.includes('=') ? [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)] : fail(`Write --with as name=value: ${x}`))));
    const catalog = await openCatalog();
    const others = catalog.contracts.filter((c) => c.owner === service).map((c) => c.artifactId);
    if (others.length && !catalog.docs.has(`${service}-openapi`)) fail(`${service} has no REST API, and contract tests work for REST APIs only. Its contracts: ${others.join(', ')}`);
    const doc = catalog.docs.get(`${service}-openapi`) ?? unknownOwner(service, [...catalog.docs.keys()].filter((id) => id.endsWith('-openapi')).map((id) => id.slice(0, -8)));
    const operations = operationNames(options), known = new Set(Object.values(doc.paths).flatMap((item) => Object.values(item).map((op) => op?.operationId)));
    const unknown = operations?.filter((id) => !known.has(id)) ?? [];
    if (unknown.length) unknownApi(`${service}-openapi`, unknown, [...known].filter(Boolean));
    // 서비스의 키는 환경 변수로 준다. 없으면 policy.yaml에 적은 개발용 키를 쓴다.
    const { serviceKey, caller = '' } = policy.contractTest;
    const key = process.env.OJAK_SERVICE_KEY || serviceKey?.replaceAll('{caller}', options.caller ?? caller);
    // 로그인한 고객처럼 부르는 API의 토큰. 값은 환경 변수로만 받고 어디에도 출력하지 않는다.
    const given = process.env.OJAK_BEARER_TOKEN;
    if (given && !/^[\w.~+/=-]+$/.test(given)) fail('OJAK_BEARER_TOKEN is the token alone, without "Bearer " or line breaks.');
    const { testToken } = await import('./lib/auth.js'), issued = new Map();
    const tokenOf = (scheme) => {
      const source = policy.contractTest.tokens?.[scheme];
      if (given || !source) return given;
      if (!issued.has(scheme)) issued.set(scheme, testToken(source));
      return issued.get(scheme);
    };
    const result = await contractTest(catalog, service, { endpoint, key, operations, local: options.local, examples: policy.contractTest.values, values, tokenOf, secretEnvOf: (scheme) => policy.contractTest.tokens?.[scheme]?.secretEnv });
    for (const c of result.cases) console.log(`${c.success ? 'PASSED' : 'FAILED'} ${c.operation}${c.messages.map((m) => `\n  ${m}`).join('')}`);
    console.log(`${result.success ? 'The responses match the spec' : 'The responses differ from the spec'}.${result.url ? ` Details: ${result.url}` : ''}`);
    if (result.note) console.error(result.note);
    if (!result.success) process.exitCode = 1;
  },
  async usage() {
    const { compare, observedCalls, observedSubscriptions } = await import('./lib/usage.js');
    const catalog = await openEverything(), lookback = options.lookback ?? '1h';
    const [{ calls, refused }, subscriptions] = await Promise.all([observedCalls(catalog, lookback, policy.usage.gateways), observedSubscriptions(policy.usage.ignoreGroups)]);
    const { undeclared, idle, anonymous } = compare(catalog, calls, subscriptions);
    const total = [...calls.values()].flatMap((c) => [...c.values()]).flatMap((o) => [...o.values()]).reduce((a, b) => a + b, 0);
    console.log(`Checked ${total} call(s) and ${subscriptions.size} consumer group(s) from the last ${lookback}.`);
    const print = (title, items) => items.length && console.log(`\n${title} (${items.length})\n${items.map((x) => `  ${x.who ? `${x.who}: ` : ''}${x.what ?? `${x.operation} of ${x.service}`}${x.count ? ` (${x.count} time${x.count === 1 ? '' : 's'})` : ''}`).join('\n')}`);
    print('Undeclared use', undeclared);
    print('Declared but not used in this period', idle);
    print('Calls refused for lack of permission', refused);
    print('Calls that did not name the caller', anonymous);
    if (undeclared.length) process.exitCode = 1;
  },
  async search() {
    const { search } = await import('./lib/explore.js');
    if ([args.join('').trim(), options.any, options.outline].filter(Boolean).length > 1) fail('Use only one of words, --any and --outline');
    const found = search(await openCatalog(), { query: args.join(' '), any: options.any?.map((group) => group.split(',').filter(Boolean)), outline: options.outline, caller: options.caller, kind: options.kind, owner: options.owner, limit: options.limit, offset: options.offset });
    if (options.json) return console.log(JSON.stringify(found, null, 2));
    const { total, partial, groups, results, contracts } = found;
    if (contracts) {
      for (const c of contracts) console.log(`## ${c.id} (${c.owner})\n${c.operations.map((line) => `  ${line}`).join('\n')}`);
      return console.log(`${contracts.reduce((n, c) => n + c.operations.length, 0)} of ${total}`);
    }
    if (partial) console.log('Nothing matches every word, so partial matches are shown.');
    for (const g of groups ?? []) console.log(`## ${g.terms.join(', ')}: ${g.candidates.join(' | ') || 'nothing found'}${g.more ? ` (${g.more} more, see --offset)` : ''}`);
    for (const r of results) {
      const state = [r.access && r.access !== 'ok' && r.access, r.used && 'already used', r.notImplemented && 'not implemented', r.deprecated && 'deprecated'].filter(Boolean).join(', ');
      console.log(`${r.id}  ${r.name === r.id ? '' : `${r.name}  `}${r.address}  ${r.summary}`.trimEnd() + (state ? `  [${state}]` : ''));
      if (groups && r.inputs) console.log(`    inputs: ${r.inputs.join(', ')}`);
      if (r.fields) console.log(`    fields: ${r.fields.join(', ')}`);
      else if (r.matched) console.log(`    matched fields: ${r.matched.join(', ')}`);
    }
    if (!groups) console.log(total ? `${results.length} of ${total}` : 'Nothing was found. Try other words with --any, or list everything with --outline.');
    if (!total && !partial) await tellProposals();
  },
  async show() {
    const { proposedVersion, show, versions } = await import('./lib/explore.js');
    const id = contractOf(args[0]);
    if (options.versions) {
      const extra = [args[1] && 'an operationId', ...['version', 'proposal', 'caller', 'fields'].map((o) => options[o] !== undefined && `--${o}`)].filter(Boolean);
      if (extra.length) fail(`Use --versions without ${extra.join(', ')}`);
      const found = await versions(id).catch(async (e) => (e.status === 404 ? unknownContract(id, [...(await openCatalog()).byId.keys()]) : Promise.reject(e)));
      if (options.json) return console.log(JSON.stringify(found, null, 2));
      for (const v of found) console.log(`${v.version}  ${v.state}  ${v.createdOn}${v.allowedBreaking ? `  breaking change allowed by ${v.allowedBreaking.account}: ${v.allowedBreaking.reason}` : ''}`);
      return;
    }
    if (options.fields && !options.caller) fail('Give --caller together with --fields');
    if (options.version && options.proposal) fail('Use only one of --version and --proposal');
    const version = options.proposal ? await proposedVersion(id, options.proposal) : options.version;
    const c = await show(openCatalog, { id, operation: args[1], version, caller: options.caller, fields: chosenFields(options) });
    if (options.json) return console.log(JSON.stringify(c, null, 2));
    console.log(`# ${c.id} version ${c.version}, owned by ${c.owner}${c.kind === 'event' && !c.publisher && !c.proposal ? '. No service publishes this event' : ''}`);
    console.log(c.content ?? c.operations.map((o) => `${o.name}  ${o.address}  ${o.summary}${o.deprecated ? '  [deprecated]' : ''}`).join('\n'));
    if (c.next) console.log(`\n# To use it\n${[c.next.note, c.next.command, c.next.commandAfterApproval].filter(Boolean).join('\n')}`);
  },
  async users() {
    const { users } = await import('./lib/explore.js');
    const r = await users(await openCatalog(), { id: contractOf(args[0]), operation: args[1], fields: chosenFields(options), env: options.env });
    if (options.json) return console.log(JSON.stringify(r, null, 2));
    for (const u of r.users) console.log(`${u.service}${u.team ? ` (${u.team})` : ''}  ${u.deployedVersion ? `deployed contract version ${u.deployedVersion} (${u.revisions.join(', ')})` : 'no deployment record'}  ${u.operations?.join(', ') ?? u.purpose ?? ''}${options.fields ? (u.reads === 'yes' ? '  reads it' : '  unknown: it did not list the fields it reads') : usedFields(u.fields)}`.trimEnd());
    if (!r.users.length) console.log(options.fields ? `No service reads ${names(options.fields).join(' or ')}.` : 'No service that uses it was found.');
    if (r.notReading?.length) console.log(`Use the contract without reading it: ${r.notReading.join(', ')}`);
  },
  async diff() {
    const { compareVersions } = await import('./lib/explore.js');
    const id = contractOf(args[0]), catalog = await openCatalog(), user = options.caller ?? here();
    // 버전을 적지 않으면 이 서비스의 코드를 만든 버전부터 견준다.
    const used = options.from === undefined && user ? (options.caller ? catalog.project(user) : catalog.local(user))?.lock?.contracts[id]?.version : undefined;
    const from = options.from ?? used ?? fail(`--from is missing${user ? `, and ${user} has no code generated from ${id}` : ''}. To see the versions: ojak show ${id} --versions\n${usage(command)}`);
    const r = await compareVersions(catalog, { id, from, to: options.to, caller: options.caller ?? (used && user) });
    if (options.json) return console.log(JSON.stringify(r, null, 2));
    if (r.meaningUnchecked) console.log((await import('./lib/deployment/impact.js')).UNCHECKED);
    if (r.meaningChanges) console.log((await import('./lib/deployment/impact.js')).meaningMarkdown(r.meaningChanges).join('\n'));
    for (const p of r.problems) console.log(`${p.level === 'block' ? 'BREAKING' : 'WARNING'} ${p.path}: ${p.message}`);
    if (used && r.from === r.to) return console.log(`The code of ${user} was generated from version ${r.from}, which is the latest.`);
    console.log(r.safe ? `Code for version ${r.from} also works with version ${r.to}.` : `Code for version ${r.from} breaks with version ${r.to}.`);
  },
  async mcp() {
    const { serveLocal, serveShared } = await import('./lib/mcp.js');
    const extra = ['port', 'host'].filter((o) => options[o] !== undefined);
    if (!options.http && extra.length) fail(`Use ${extra.map((o) => `--${o}`).join(', ')} only with --http`);
    if (!options.http) return serveLocal();
    const http = await serveShared({ port: options.port ?? 8770, host: options.host }), { port } = http.address();
    (await import('./lib/graceful.js')).stopOnSignal(http);
    console.log(`Shared MCP server for agents: http://localhost:${port}/mcp`);
  },
  async topics() {
    const { apply, describe, hashOf, plan } = await import('./lib/topics.js');
    const mode = args[0] ?? 'plan';
    if (!['plan', 'apply'].includes(mode)) fail(usage(command));
    const extra = ['revoke', 'plan'].filter((o) => options[o] !== undefined);
    if (mode === 'plan' && extra.length) fail(`Use ${extra.map((o) => `--${o}`).join(', ')} only with ojak topics apply`);
    if (options.revoke && !options.plan) fail('Give --plan together with --revoke. Review the plan with ojak topics, which prints its hash');
    const steps = await (mode === 'apply' ? apply(await openCatalog(), { revoke: options.revoke, plan: options.plan }) : plan(await openCatalog()));
    for (const s of steps) if (!options.quiet || s.kind === 'skipped') console.log(describe(s));
    const count = (...kinds) => steps.filter((s) => kinds.includes(s.kind)).length;
    console.log(`${mode === 'apply' ? 'Applied' : 'Plan'}: topics to create ${count('create')}, changes ${count('config', 'partitions')}, grants added ${count('grant')}, ${mode === 'apply' ? 'revoked' : 'to revoke'} ${mode === 'apply' && !options.revoke ? 0 : count('revoke')}, topics not in specs ${count('undeclared')}`);
    if (mode === 'plan' && !count('error')) {
      const hash = hashOf(steps);
      console.log(`Plan hash: ${hash}. To apply exactly this plan, run ojak topics apply --plan ${hash}${count('revoke') ? ', and add --revoke to revoke the grants too' : ''}`);
    }
    if (mode === 'apply' && count('revoke') && !options.revoke) console.log(`${count('revoke')} grant(s) were not revoked. Review the plan with ojak topics, then run ojak topics apply --revoke --plan <hash> to revoke them.`);
    if (count('error')) process.exitCode = 1;
  },
};

/** 권한이 없다는 문구에 어느 계정인지와 물어볼 곳을 더한다. */
async function withAccount(text) {
  const { name } = await (await import('./lib/auth.js')).whoami().catch(() => ({}));
  return `${text}${/[.!?]$/.test(text) ? '' : '.'}${name ? ` You are using the account ${name}.` : ''}${policy.support ? ` To ask for access: ${policy.support}` : ''}`;
}

/** 파일을 쓸 수 없거나 주소를 열 수 없는 시스템 오류는 할 일을 한 줄로 알린다. */
function fixable(e) {
  const text = e.syscall === 'listen' || e.syscall?.startsWith('getaddrinfo')
    ? `Cannot listen on ${e.address ?? e.hostname ?? options.host}${e.port > 0 ? `:${e.port}` : ''} (${e.code}). Give another --port or --host`
    : ['EACCES', 'EPERM', 'EROFS'].includes(e.code) && e.path ? `Cannot write or read ${e.path} (${e.code}). Change the permission of its folder, or use another folder` : undefined;
  return text ? Object.assign(new Error(text), { expected: true }) : e;
}

try {
  const { help, name, ...given } = read(process.argv.slice(2));
  if (help) console.log(help);
  else {
    ({ args, options } = given);
    command = name;
    if (OUTSIDE && ['impact', 'lint', 'propose', 'publish', 'request'].includes(command)) fail(`This folder is not in a repository, so there are no specs to read: ${process.cwd()}. Run ojak ${command} in your repository`);
    // MCP 서버는 오래 실행되므로 값을 기억하지 않는다.
    if (command !== 'mcp') (await import('./lib/registry.js')).oneCommand();
    if (['impact', 'can-i-deploy', 'users'].includes(command)) (await import('./lib/registry.js')).prefetch(options.env ?? PRODUCTION);
    await commands[command]();
  }
} catch (thrown) {
  const e = fixable(thrown);
  // 레지스트리의 응답 오류와 연결 오류는 사용자가 고칠 수 있으므로 한 줄로 알린다. 나머지는 ojak의 결함이라 위치까지 출력한다.
  if (!e.expected && !e.cause && !e.status) throw e;
  const proposed = e.contract && !options?.local && !options?.proposal && !options?.version
    ? await (await import('./lib/explore.js')).proposalHint(e) : undefined;
  const text = e.expected ? [e.message, proposed ?? e.hint?.cli].filter(Boolean).join(proposed ? '\n' : ' ') : e.cause ? `${e.message}: ${e.cause.message}` : `The server refused the request (${e.status}): ${e.message}`;
  console.error(e.status === 403 ? await withAccount(text) : text);
  if (process.env.OJAK_DEBUG && e.detail) console.error(e.detail);
  // 커밋 훅은 로그인하지 않은 사람의 커밋을 막지 않는다. CI가 MR에서 같은 검사를 한다.
  const letThrough = command === 'check' && process.env.OJAK_HOOK && !process.env.CI && classify(e).code === 'AUTH_REQUIRED';
  if (letThrough) console.error('The integration check was skipped and the commit goes through. CI checks it again.');
  process.exitCode = letThrough ? 0 : 2;
}
