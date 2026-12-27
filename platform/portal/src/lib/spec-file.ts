// 서비스 페이지에서 내려받는 스펙 파일
import type { APIRoute } from 'astro';
import { specByFile } from './catalog/select';

export const specFile =
  (extension: string): APIRoute =>
  ({ params }) => {
    const spec = specByFile(`${params.file}.${extension}`);
    return spec ? new Response(spec.content) : new Response(null, { status: 404 });
  };
