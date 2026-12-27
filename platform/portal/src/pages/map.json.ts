// 서비스 맵이 읽는 데이터. 전체를 보는 화면의 배치는 서버가 사본을 새로 만들 때 한 번 계산한다. 글은 브라우저가 붙이므로 언어와 관계없다.
import { translators } from '@/i18n/server';
import { DEFAULT_LOCALE } from '@/i18n/locales';
import { mapSource, wholeMaps } from '@/lib/views/map-source';

export const GET = () => {
  const source = mapSource();
  return Response.json({ source, whole: wholeMaps(source, translators.get(DEFAULT_LOCALE)!) });
};
