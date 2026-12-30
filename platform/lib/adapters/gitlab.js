// 저장소 플랫폼(MR 승인과 CI 정보)의 GitLab 구현.
import { fail } from '../fail.js';

/** CI에서 실행 중인 저장소. target이면 MR을 병합할 저장소를 먼저 본다. CI가 아니면 undefined. */
export const repositoryPath = (env, { target = false } = {}) => (target && env.CI_MERGE_REQUEST_PROJECT_PATH) || env.CI_PROJECT_PATH;
/** 지금 파이프라인의 커밋, 기본 브랜치 이름, 작업 폴더 */
export const pipeline = (env) => ({ commit: env.CI_COMMIT_SHA, id: env.CI_PIPELINE_ID, branch: env.CI_COMMIT_BRANCH, defaultBranch: env.CI_DEFAULT_BRANCH, directory: env.CI_PROJECT_DIR });
/** MR 파이프라인이 아니면 id가 없다. head는 검사하는 원본 브랜치의 커밋이다. */
export const mergeRequestPipeline = (env) => ({ id: env.CI_MERGE_REQUEST_IID, sourceBranch: env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME, head: env.CI_MERGE_REQUEST_SOURCE_BRANCH_SHA || env.CI_COMMIT_SHA, token: env.OJAK_GITLAB_TOKEN });

async function get(env, path) {
  const response = await fetch(`${env.CI_API_V4_URL}/projects/${env.CI_MERGE_REQUEST_PROJECT_ID}/merge_requests/${env.CI_MERGE_REQUEST_IID}${path}`, { headers: { 'PRIVATE-TOKEN': env.OJAK_GITLAB_TOKEN }, signal: AbortSignal.timeout(10_000) });
  if (response.ok) return response.json().catch(() => fail('Cannot read the response of GitLab. Check CI_API_V4_URL'));
  if ([401, 403, 404].includes(response.status)) fail(`Cannot read the MR from GitLab (${response.status}). Check that OJAK_GITLAB_TOKEN has not expired, has the read_api scope and has access to this project`);
  return fail(`GitLab returned ${response.status}, so approvals could not be checked. Run the job again`);
}

async function read(env, url) {
  const response = await fetch(url, { headers: { 'PRIVATE-TOKEN': env.OJAK_GITLAB_TOKEN }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) fail(`GitLab returned ${response.status} for a user lookup, so bot approvals could not be told apart. Check the token and run the job again`);
  return response.json().catch(() => fail('Cannot read the response of GitLab. Check CI_API_V4_URL'));
}
/** 그 이름의 계정이 봇인지. 없는 계정은 승인할 수 없으므로 봇으로 보지 않는다. */
export async function isBot(env, username) {
  const [found] = await read(env, `${env.CI_API_V4_URL}/users?username=${encodeURIComponent(username)}`);
  return Boolean(found) && (await read(env, `${env.CI_API_V4_URL}/users/${encodeURIComponent(found.id)}`)).bot === true;
}
/** CI에서 지금 실행 중인 MR의 화면 주소. MR 파이프라인이 아니면 undefined. */
export const mergeRequestLink = (env) => (env.CI_MERGE_REQUEST_IID ? `${env.CI_MERGE_REQUEST_PROJECT_URL}/-/merge_requests/${env.CI_MERGE_REQUEST_IID}` : undefined);
export const mergeRequest = (env) => get(env, '');
export const mergeRequestApprovals = (env) => get(env, '/approvals');
export const mergeRequestVersions = (env) => get(env, '/versions?per_page=100');
