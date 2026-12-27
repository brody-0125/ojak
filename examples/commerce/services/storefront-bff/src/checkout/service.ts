import type { CreateOrderRequest } from '../clients/order/generated/index.ts';
import { evict, myPageKey } from '../support/cache.ts';
import { ApiError } from '../support/http.ts';
import { confirmPayment, createOrder, findPayment } from './infrastructure.ts';

export async function checkout(member: string, key: string, request: CreateOrderRequest) {
  const order = await createOrder(member, key, request);
  await evict(myPageKey(member));
  return { orderId: order.orderId, paymentId: order.paymentId, amount: order.amounts.paid, expiresAt: order.expiresAt };
}

/** 카드사 거절은 오류가 아니라 결과다. 화면은 다른 결제 수단을 안내한다. */
export async function confirm(member: string, key: string, orderId: string, paymentId: string, pgToken: string) {
  if ((await findPayment(paymentId)).orderId !== orderId) throw new ApiError(404, 'PAYMENT_NOT_FOUND', '결제가 없습니다.');
  let status: string;
  try {
    ({ status } = await confirmPayment(member, key, paymentId, pgToken));
  } catch (e) {
    if (e instanceof ApiError && e.code === 'PAYMENT_DECLINED') return { orderId, paymentStatus: 'FAILED' };
    throw e;
  }
  await evict(myPageKey(member));
  // PG의 응답이 끊기면 승인됐는지 아직 모른다. payment가 뒤에서 확인한다.
  return { orderId, paymentStatus: status === 'CONFIRMING' ? 'CONFIRMING' : 'CAPTURED' };
}
