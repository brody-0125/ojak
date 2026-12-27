// @vitest-environment jsdom
// 생성한 코드를 실제 서버에 붙여 본다. 두 앱이 같은 주소, 토큰, 오류 처리를 쓰는지도 확인한다.
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { useCheckout, useGetTracking } from '../apps/web/src/api/storefront-bff/generated/index.ts';
import { getTracking } from '../apps/web-tracking/src/api/storefront-bff/generated/index.ts';
import { ApiError, settings } from '../packages/http/src/index.ts';

let server: Server;
const seen: { path?: string; headers: IncomingHttpHeaders }[] = [];
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, content-type, idempotency-key', 'content-type': 'application/json' };
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.method === 'OPTIONS') return void res.writeHead(204, cors).end();
    seen.push({ path: req.url, headers: req.headers });
    const missing = req.url?.includes('none'), body = req.url === '/checkout' ? { orderId: 'ord_1' } : missing ? { code: 'ORDER_NOT_FOUND' } : { orderId: 'ord_1', shipments: [] };
    res.writeHead(missing ? 404 : 200, cors).end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server.listen(0, r));
  settings.baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  settings.token = async () => 'user-token';
});
afterAll(() => server.close());
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

test('React Query 앱: 조회 훅이 로그인 토큰을 붙여 부른다', async () => {
  const { result } = renderHook(() => useGetTracking('ord_1'), { wrapper });
  await waitFor(() => expect(result.current.data?.orderId).toBe('ord_1'));
  expect(seen.at(-1)?.headers.authorization).toBe('Bearer user-token');
});
test('React Query 앱: 변경 훅이 스펙의 필수 헤더를 보낸다', async () => {
  const { result } = renderHook(() => useCheckout(), { wrapper });
  await act(() => result.current.mutateAsync({ data: {} as never, headers: { 'Idempotency-Key': 'key-1' } }));
  expect(seen.at(-1)).toMatchObject({ path: '/checkout', headers: { 'idempotency-key': 'key-1' } });
});
test('React Query 앱: 실패하면 상태 코드와 오류 본문을 준다', async () => {
  const { result } = renderHook(() => useGetTracking('none'), { wrapper });
  await waitFor(() => expect(result.current.error?.status).toBe(404));
  expect(result.current.error?.problem.code).toBe('ORDER_NOT_FOUND');
});
test('fetch 앱: 같은 설정으로 함수를 부른다', async () => {
  expect((await getTracking('ord_1')).orderId).toBe('ord_1');
  expect(seen.at(-1)?.headers.authorization).toBe('Bearer user-token');
  await expect(getTracking('none')).rejects.toBeInstanceOf(ApiError);
});
