import { ownOrder, shipping, upstream } from '../support/clients.ts';

export const loadOrder = ownOrder;
export const loadShipment = (trackingNumber: string) => upstream('shipping', shipping.getShipment({ trackingNumber }));
