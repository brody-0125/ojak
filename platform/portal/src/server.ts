// 포털 서버(platform/lib/portal-server.js)가 부르는 입구. 주소와 데이터를 받아 화면 하나를 끝까지 만들어 돌려준다.
import { createApp } from 'astro/app/entrypoint';
import { within } from '@/lib/catalog/store';
import type { Data } from '@/lib/catalog/types';

const app = createApp({ streaming: false });

export const render = (request: Request, data: Data) =>
  within(data, async () => {
    const response = await app.render(request);
    const location = response.headers.get('location');
    return {
      status: response.status,
      type: response.headers.get('content-type') ?? undefined,
      body: await response.text(),
      headers: location ? { location } : undefined,
    };
  });
