// 어떤 언어로 보여 줄지 정한다. 언어를 더하려면 messages/에 파일을 하나 더 둔다.
export const DEFAULT_LOCALE = 'en';
/** 사람이 고른 언어를 담는 쿠키. 까치(인증 프록시)가 이 이름의 쿠키만 포털 서버로 넘긴다. */
export const LOCALE_COOKIE = 'ojak-locale';

export const localeOf = (path: string) => /([\w-]+)\.json$/.exec(path)![1];
/** 언어의 이름은 그 언어로 적는다. */
export const nameOf = (locale: string) => new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale;

/** 고른 언어가 먼저고, 없으면 브라우저가 알려 준 순서를 따른다. ko-KR처럼 지역까지 적힌 것은 언어만 본다. */
export function chooseLocale(available: string[], chosen?: string, accepted?: string | null) {
  if (chosen && available.includes(chosen)) return chosen;
  const wanted = (accepted ?? '')
    .split(',')
    .map((one) => {
      const [tag, quality] = one.trim().split(/;\s*q=/);
      return { language: tag.split('-')[0].toLowerCase(), quality: quality === undefined ? 1 : Number(quality) || 0 };
    })
    .filter(({ language, quality }) => quality > 0 && available.includes(language))
    .sort((a, b) => b.quality - a.quality);
  return wanted[0]?.language ?? DEFAULT_LOCALE;
}
