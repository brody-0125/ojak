import type { CreateOrderRequest } from '../clients/order/generated/index.ts';
import { orders, payments, upstream } from '../support/clients.ts';

export const createOrder = (xMemberId: string, idempotencyKey: string, createOrderRequest: CreateOrderRequest) =>
  upstream('order', orders.createOrder({ xMemberId, idempotencyKey, createOrderRequest }));

export const findPayment = (paymentId: string) => upstream('payment', payments.getPayment({ paymentId }));

export const confirmPayment = (xMemberId: string, idempotencyKey: string, paymentId: string, pgToken: string) =>
  upstream('payment', payments.confirmPayment({ xMemberId, idempotencyKey, paymentId, confirmPaymentRequest: { pgToken } }));
