import { log, remote, RemoteError, serviceConnection } from '@commerce/gateway';
import { Configuration as OrderConfig, OrderApi } from '../clients/order/generated/index.ts';
import { Configuration as PaymentConfig, PaymentApi } from '../clients/payment/generated/index.ts';
import { Configuration as PointConfig, PointApi } from '../clients/point/generated/index.ts';
import { Configuration as PromotionConfig, PromotionApi } from '../clients/promotion/generated/index.ts';
import { Configuration as ShippingConfig, ShippingApi } from '../clients/shipping/generated/index.ts';
import { callPolicies as cartPolicies } from '../clients/cart/generated/policy.ts';
import { callPolicies as claimPolicies } from '../clients/claim/generated/policy.ts';
import { callPolicies as inventoryPolicies } from '../clients/inventory/generated/policy.ts';
import { callPolicies as memberPolicies } from '../clients/member/generated/policy.ts';
import { callPolicies as notificationPolicies } from '../clients/notification/generated/policy.ts';
import { callPolicies as orderPolicies } from '../clients/order/generated/policy.ts';
import { callPolicies as paymentPolicies } from '../clients/payment/generated/policy.ts';
import { callPolicies as pointPolicies } from '../clients/point/generated/policy.ts';
import { callPolicies as promotionPolicies } from '../clients/promotion/generated/policy.ts';
import { callPolicies as reviewPolicies } from '../clients/review/generated/policy.ts';
import { callPolicies as searchPolicies } from '../clients/search/generated/policy.ts';
import { callPolicies as shippingPolicies } from '../clients/shipping/generated/policy.ts';
import { ApiError } from './http.ts';

const local = (port: number) => `http://localhost:${port}/api/v1`;
const URLS = {
  member: local(8091), search: local(8093), cart: local(8094), promotion: local(8095), review: local(8096), point: local(8097), claim: local(8098), notification: local(8099),
  order: local(8082), payment: local(8083), inventory: local(8085), shipping: local(8086),
};
const POLICIES = {
  member: memberPolicies,
  search: searchPolicies,
  cart: cartPolicies,
  promotion: promotionPolicies,
  review: reviewPolicies,
  point: pointPolicies,
  claim: claimPolicies,
  notification: notificationPolicies,
  order: orderPolicies,
  payment: paymentPolicies,
  inventory: inventoryPolicies,
  shipping: shippingPolicies,
};
export type Service = keyof typeof URLS;

/** 이 프로젝트가 소유한 파일이다. 생성된 클라이언트에 주소를 넣는다. 시간 제한과 재시도는 생성된 표를 따른다. */
const connect = serviceConnection({ urls: URLS });
const connections = Object.fromEntries((Object.keys(URLS) as Service[]).map((s) => [s, connect(s, POLICIES[s])])) as Record<Service, ReturnType<typeof connect>>;
export const connection = (service: Service) => connections[service];
export const orders = new OrderApi(new OrderConfig(connection('order')));
export const payments = new PaymentApi(new PaymentConfig(connection('payment')));
export const points = new PointApi(new PointConfig(connection('point')));
export const promotions = new PromotionApi(new PromotionConfig(connection('promotion')));
export const shipping = new ShippingApi(new ShippingConfig(connection('shipping')));

/** 상대 서비스의 4xx는 그대로 전달하고, 나머지는 502로 바꾼다. */
export async function upstream<T>(service: Service, call: Promise<T>): Promise<T> {
  try {
    return await remote(service, call);
  } catch (e) {
    if (!(e instanceof RemoteError)) throw e;
    // 401과 403은 고객이 아니라 BFF의 자격 증명 문제다.
    if (e.kind === 'rejected' && e.status !== 401 && e.status !== 403) throw new ApiError(e.status, e.code, e.message);
    log('error', `${service} 호출 실패`, { status: e.status, error: e });
    throw new ApiError(502, 'UPSTREAM_ERROR', `${service} 서비스를 호출하지 못했습니다.`);
  }
}

/** 본인 주문만 돌려준다. 남의 주문은 없는 주문과 똑같이 404로 답한다. */
export async function ownOrder(orderId: string, member: string) {
  const order = await upstream('order', orders.getOrder({ orderId }));
  if (order.memberId !== member) throw new ApiError(404, 'ORDER_NOT_FOUND', '주문이 없습니다.');
  return order;
}
