import type { CreateOrderRequest } from '../clients/order/generated/index.ts';
import { memberId } from '../support/auth.ts';
import { ApiError, idempotencyKey, route } from '../support/http.ts';
import { checkout, confirm } from './service.ts';

export const checkoutRoutes = [
  route('POST', '/checkout', async (req) => {
    const member = memberId(req);
    // 항목 검사는 order가 한다. 여기서는 본문이 있는지만 본다.
    if (!req.body || typeof req.body !== 'object') throw new ApiError(400, 'INVALID_REQUEST', '본문이 필요합니다.');
    return { status: 201, body: await checkout(member, idempotencyKey(req), req.body as CreateOrderRequest) };
  }),
  route('POST', '/checkout/{orderId}/confirm', async (req) => {
    const member = memberId(req);
    const { paymentId, pgToken } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof paymentId !== 'string' || typeof pgToken !== 'string') throw new ApiError(400, 'INVALID_REQUEST', 'paymentId와 pgToken이 필요합니다.');
    return { status: 200, body: await confirm(member, idempotencyKey(req), req.params[0], paymentId, pgToken) };
  }),
];
