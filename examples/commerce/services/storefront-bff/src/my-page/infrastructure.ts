import { orders, points, promotions, upstream } from '../support/clients.ts';

export const loadOrders = (xMemberId: string) => upstream('order', orders.listOrders({ xMemberId }));
export const loadBalance = (xMemberId: string) => upstream('point', points.getPointBalance({ xMemberId }));
export const loadCoupons = (xMemberId: string) => upstream('promotion', promotions.getCoupons({ xMemberId }));
