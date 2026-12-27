import { loadOrder, loadShipment } from './infrastructure.ts';

export async function tracking(member: string, orderId: string) {
  const order = await loadOrder(orderId, member);
  const shipment = order.trackingNumber ? await loadShipment(order.trackingNumber) : undefined;
  return {
    orderId, orderStatus: order.status,
    shipment: shipment && { trackingNumber: shipment.trackingNumber, status: shipment.status },
  };
}
