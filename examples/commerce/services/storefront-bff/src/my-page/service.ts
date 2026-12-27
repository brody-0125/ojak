import { cached, myPageKey } from '../support/cache.ts';
import { loadBalance, loadCoupons, loadOrders } from './infrastructure.ts';

/** 배송 상태가 바뀌면 10초까지 늦게 보일 수 있다. */
export const myPage = (member: string) => cached(myPageKey(member), 10, async () => {
  const [orders, points, coupons] = await Promise.all([loadOrders(member), loadBalance(member), loadCoupons(member)]);
  return {
    pointBalance: points.balance,
    couponCount: coupons.items.length,
    orders: orders.items.map((o) => ({ orderId: o.orderId, status: o.status, paid: o.amounts.paid, createdAt: o.createdAt })),
  };
});
