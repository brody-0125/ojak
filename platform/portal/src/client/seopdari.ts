// 포털 화면이 뒤에서 부르는 모의 서버의 API. platform/seopdari가 받는다.
import { t } from './i18n';
import { call } from './session';

const WAIT = 500,
  TRIES = 60;

type Step = { success: boolean; message?: string };
export type TestResult = {
  id: string;
  success: boolean;
  inProgress: boolean;
  testDate: number;
  testedEndpoint: string;
  testCaseResults: { operationName: string; success: boolean; testStepResults: Step[] }[];
};

export type Server = { base: string; realmUrl: string };

async function api<T>({ base, realmUrl }: Server, path: string, body?: unknown): Promise<T> {
  return call<T>(realmUrl, `${base}/api${path}`, body).catch((e) => {
    throw e.status === 404 ? new Error(t('contractTest.notRegistered')) : e;
  });
}

export const findTest = (server: Server, id: string) => api<TestResult>(server, `/tests/${id}`);

export async function recentTests(server: Server, title: string, version: string) {
  const services = await api<{ id: string; name: string; version: string }[]>(server, '/services?size=200');
  const service = services.find((s) => s.name === title && s.version === version);
  return !service ? [] : api<TestResult[]>(server, `/tests/service/${service.id}?page=0&size=5`);
}

/** 고른 API마다 받을 자격 증명만 보낸다. */
export type Operation = { name: string; label: string; keyHeaders: string[]; token: boolean };

export async function runTest(
  server: Server,
  request: {
    title: string;
    version: string;
    endpoint: string;
    key: string;
    token: string;
    /** 파라미터 이름마다 보낼 값. 비운 것은 넣지 않으면 모의 서버가 명세의 예시를 보낸다. */
    values: Record<string, string>;
    operations: Operation[];
  },
) {
  const headers = (o: Operation) => [
    ...(request.key ? o.keyHeaders.map((name) => ({ name, values: request.key })) : []),
    ...(o.token && request.token ? [{ name: 'Authorization', values: `Bearer ${request.token}` }] : []),
  ];
  let result = await api<TestResult>(server, '/tests', {
    serviceId: `${request.title}:${request.version}`,
    testEndpoint: request.endpoint.replace('//localhost', '//host.docker.internal'),
    runnerType: 'OPEN_API_SCHEMA',
    timeout: 10_000,
    filteredOperations: request.operations.map((o) => o.name),
    parameterValues: request.values,
    operationsHeaders: Object.fromEntries(request.operations.map((o) => [o.name, headers(o)])),
  });
  for (let i = 0; i < TRIES && result.inProgress; i++) {
    await new Promise((done) => setTimeout(done, WAIT));
    result = await findTest(server, result.id);
  }
  if (result.inProgress) throw new Error(t('contractTest.timeout', { seconds: (WAIT * TRIES) / 1000 }));
  return result;
}
