// 손으로 해 보는 주문. node e2e/demo.js order | status <주문 번호> | traffic [초]
import { call, login } from './support.js';

const [mode = 'order', value] = process.argv.slice(2);
const won = (n) => `${n.toLocaleString('ko-KR')}원`;
const token = await login('a@example.com', 'temp-password');
const checkout = (quantity, skuId = 'SKU-10023', unchecked = false) => call('storefront-bff', 'POST', '/checkout', { token, unchecked, body: { items: [{ skuId, quantity }], addressId: 'adr_1', pointAmount: 0, paymentMethod: 'CARD' } });

if (mode === 'order') {
  const { status, body } = await checkout(2, 'SKU-10023', true);
  if (status !== 201) { console.error(`주문 실패    ${status} ${body.detail}`); process.exit(1); }
  console.log(`주문 접수    ${body.orderId}  무선 마우스 2개  ${won(body.amount)}`);
  const paid = await call('storefront-bff', 'POST', `/checkout/${body.orderId}/confirm`, { token, body: { paymentId: body.paymentId, pgToken: 'pg_ok' } });
  console.log(`결제 승인    ${paid.body.paymentStatus}`);
} else if (mode === 'status') {
  const { body } = await call('storefront-bff', 'GET', `/orders/${value}/tracking`, { token });
  console.log(`주문 상태    ${body.orderStatus}\n송장 번호    ${body.shipment?.trackingNumber ?? '아직 없음'}\n배송 상태    ${body.shipment?.status ?? '출고 전'}`);
} else if (mode === 'traffic') {
  // 1초에 두 번 주문한다. 실패해도 멈추지 않는다. 주문은 결제 기한이 지나면 스스로 취소된다.
  const end = Date.now() + Number(value ?? 30) * 1000;
  while (Date.now() < end) {
    const started = Date.now(), { status, body } = await checkout(1, 'SKU-10024', true);
    console.log(`${new Date().toTimeString().slice(0, 8)}  주문 ${status}  ${status === 201 ? body.orderId : body.code}  ${Date.now() - started}ms`);
    await new Promise((r) => setTimeout(r, Math.max(0, 500 - (Date.now() - started))));
  }
}
