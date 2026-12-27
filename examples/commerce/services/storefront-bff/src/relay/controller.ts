// 화면에 맞게 합칠 것이 없는 공개 API는 같은 경로로 그대로 전달한다. 제한 API는 이 목록에 넣지 않는다.
import { log } from '@commerce/gateway';
import { memberId } from '../support/auth.ts';
import { evict, myPageKey } from '../support/cache.ts';
import { connection, ownOrder, type Service } from '../support/clients.ts';
import { ApiError, route, type Request } from '../support/http.ts';

type Access = 'anyone' | 'member' | 'order-owner'; // order-owner는 응답의 주문이 본인 것인지까지 확인한다.

/** specs/openapi/storefront-bff.yaml에도 같은 경로를 적는다. relay.test.ts가 양쪽을 견준다. */
export const RELAYED: [Service, Access, string, string][] = [
  ['member', 'anyone', 'POST', '/members'],
  ['member', 'member', 'GET', '/members/me'],
  ['search', 'anyone', 'GET', '/search'],
  ['search', 'anyone', 'GET', '/suggestions'],
  ['cart', 'member', 'GET', '/cart'],
  ['cart', 'member', 'PUT', '/cart/items/{skuId}'],
  ['cart', 'member', 'DELETE', '/cart/items/{skuId}'],
  ['promotion', 'member', 'GET', '/coupons'],
  ['promotion', 'anyone', 'POST', '/quotes'],
  ['review', 'member', 'POST', '/reviews'],
  ['order', 'member', 'POST', '/orders'],
  ['order', 'member', 'GET', '/orders'],
  ['order', 'order-owner', 'GET', '/orders/{orderId}'],
  ['order', 'member', 'POST', '/orders/{orderId}/complete'],
  ['payment', 'member', 'POST', '/payments/{paymentId}/confirm'],
  ['payment', 'order-owner', 'GET', '/payments/{paymentId}'],
  ['point', 'member', 'GET', '/points/balance'],
  ['point', 'member', 'GET', '/points/transactions'],
  ['claim', 'member', 'POST', '/claims'],
  ['claim', 'member', 'GET', '/claims/{claimId}'],
  ['notification', 'member', 'GET', '/preferences'],
  ['notification', 'member', 'PUT', '/preferences'],
  ['inventory', 'anyone', 'GET', '/availability'],
  ['shipping', 'order-owner', 'GET', '/shipments/{trackingNumber}'],
];

export const relayRoutes = RELAYED.map(([service, access, method, template]) => route(method, template, async (req) => {
  const member = access === 'anyone' ? undefined : memberId(req);
  const reply = await send(service, req, member);
  if (access === 'order-owner' && reply.status < 400) await ownOrder((reply.body as { orderId: string }).orderId, member!);
  if (member && method !== 'GET') await evict(myPageKey(member));
  return reply;
}));

async function send(service: Service, req: Request, member?: string) {
  // 게이트웨이가 보낸 헤더를 그대로 넘기지 않고 필요한 것만 새로 만든다.
  const { apiKey, basePath, fetchApi } = connection(service);
  const headers: Record<string, string> = { 'x-service-key': apiKey };
  if (member) headers['x-member-id'] = member;
  if (typeof req.headers['idempotency-key'] === 'string') headers['idempotency-key'] = req.headers['idempotency-key'];
  if (req.body !== undefined) headers['content-type'] = 'application/json';
  let response: Response;
  try {
    response = await fetchApi(basePath + req.path.slice('/api/v1'.length) + req.query, {
      method: req.method, headers, body: req.body === undefined ? undefined : JSON.stringify(req.body),
    });
  } catch (e) {
    log('error', `${service} 호출 실패`, { error: e });
    throw new ApiError(502, 'UPSTREAM_ERROR', `${service} 서비스를 호출하지 못했습니다.`);
  }
  if (response.status >= 500 || (member && [401, 403].includes(response.status))) throw new ApiError(502, 'UPSTREAM_ERROR', `${service} 서비스를 호출하지 못했습니다.`);
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) as unknown : undefined };
}
