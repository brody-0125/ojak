import type { Schema } from '@/lib/catalog/types';

export type EventOperation = {
  id: string;
  sends: boolean;
  address?: string;
  description?: string;
  payload?: Schema;
};

/** AsyncAPI 문서의 작업마다 채널과 메시지의 참조를 따라가 필요한 값만 모은다. */
export function eventOperations(doc: Schema): EventOperation[] {
  const at = (ref?: string): Schema | undefined =>
    ref
      ?.split('/')
      .slice(1)
      .reduce<any>((node, key) => node?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], doc);
  const resolve = (node?: Schema) => (node?.$ref ? at(node.$ref) : node);

  return Object.entries<Schema>(doc.operations ?? {}).map(([id, operation]) => {
    const channel = at(operation.channel?.$ref);
    const message = resolve(Object.values<Schema>(channel?.messages ?? {})[0]);
    return {
      id,
      sends: operation.action === 'send',
      address: channel?.address,
      description: operation.description ?? channel?.description,
      payload: resolve(message?.payload?.schema ?? message?.payload),
    };
  });
}
