import { memberId } from '../support/auth.ts';
import { route } from '../support/http.ts';
import { tracking } from './service.ts';

export const trackingRoutes = [
  route('GET', '/orders/{orderId}/tracking', async (req) => ({ status: 200, body: await tracking(memberId(req), req.params[0]) })),
];
