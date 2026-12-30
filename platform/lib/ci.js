// GitLab CI에서 계약과 배포 기록을 바꾸기 전에 저장소와 커밋을 확인한다. 개발자 PC에서는 아무것도 막지 않는다.
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline, repositoryPath } from './adapters/gitlab.js';
import { fail } from './fail.js';
import { policy } from './policy.js';

const run = promisify(execFile);

/**
 * 저장소는 policy.yaml의 repositories에 적힌 서비스의 계약과 배포 기록만 바꾼다.
 * reading이면 바꾸지 않고 확인만 하는 명령이다. 포크에서 올린 MR은 병합할 저장소를 기준으로 본다.
 */
export function requireOwner(services, { reading = false, repositories = policy.repositories, env = process.env } = {}) {
  const repository = repositoryPath(env, { target: reading });
  if (!repository) return;
  const allowed = repositories[repository] ?? fail(`This repository is not registered: ${repository}. List the services it owns under repositories in platform/policy.yaml`);
  const others = [...new Set(services)].filter((s) => !allowed.includes(s)).sort();
  if (others.length) fail(`The repository ${repository} does not own these services: ${others.join(', ')}. Services it can change: ${allowed.join(', ')}`);
}

/** 이 저장소가 소유한 서비스. CI가 아니면 origin의 주소로 저장소를 찾는다. 등록하지 않은 저장소면 비어 있다. */
export function servicesOfRepository(root, { env = process.env, repositories = policy.repositories } = {}) {
  const inCI = repositoryPath(env, { target: true });
  if (inCI) return repositories[inCI] ?? [];
  const { stdout } = spawnSync('git', ['-C', root, 'config', '--get', 'remote.origin.url'], { encoding: 'utf8' });
  // GitLab을 하위 주소에 설치하면 그룹 앞에 경로가 더 있다.
  const path = stdout?.trim().replace(/^(?:[a-z+]+:\/\/[^/]+\/|[^/]*:)/, '/').replace(/\/?(?:\.git)?\/?$/, '') ?? '';
  return Object.entries(repositories).find(([repository]) => path.endsWith(`/${repository}`))?.[1] ?? [];
}

/** Identity of the current artifact-producing pipeline, independent of the deployment branch. */
export function sourcePipeline(env = process.env) {
  const { commit, id } = pipeline(env);
  return { commit: commit || env.GITHUB_SHA, id: id ? `gitlab:${id}` : env.GITHUB_RUN_ID ? `github:${env.GITHUB_RUN_ID}:${env.GITHUB_RUN_ATTEMPT || '1'}` : null };
}

/** 기본 브랜치의 파이프라인인지 본다. CI가 아니면 그렇다고 본다. */
export const onDefaultBranch = (env = process.env) => pipeline(env).branch === pipeline(env).defaultBranch;

/** 배포할 필요가 없어 멈춘 작업의 종료 코드. ci/deploy.yml의 allow_failure에 같은 값을 적는다. */
export const SUPERSEDED = 75;

/** 이전 파이프라인을 다시 실행하면 옛 계약이 최신 버전이 된다. 이 커밋보다 새로운 커밋이 기본 브랜치에 있으면 그 커밋을 돌려준다. */
export async function newerCommit(env = process.env, cwd = pipeline(env).directory) {
  const { commit: mine, defaultBranch: branch } = pipeline(env);
  if (!mine || !branch) return undefined;
  const { stdout } = await run('git', ['ls-remote', 'origin', `refs/heads/${branch}`], { cwd, timeout: 30_000 })
    .catch((e) => fail(`Could not check the latest commit of the ${branch} branch. Check that the CI image has git: ${(e.stderr || e.message).trim().split('\n')[0]}`));
  const head = stdout.split(/\s/)[0] || fail(`The remote repository has no ${branch} branch`);
  return head === mine ? undefined : head;
}
