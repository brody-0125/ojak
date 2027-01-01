// 화면에 그린 맵을 파일과 글로 내보낸다.
import { make, svg } from '@/client/dom';
import { t } from '@/client/i18n';
import type { Box } from '@/lib/map/geometry';
const STYLES = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'font-size',
  'font-weight',
  'text-anchor',
  'opacity',
  'marker-end',
];

/** 파일에는 포털의 CSS가 없으므로 계산된 모양을 요소마다 적는다. */
function picture(map: SVGSVGElement, box: Box) {
  const copy = map.cloneNode(true) as SVGSVGElement,
    [from, to] = [map, copy].map((root) => [...root.querySelectorAll<SVGElement>('*')]);
  from.forEach((element, i) => {
    const style = getComputedStyle(element);
    for (const name of STYLES) if (style.getPropertyValue(name)) to[i].setAttribute(name, style.getPropertyValue(name));
    to[i].removeAttribute('class');
  });
  // 화면에서 숨긴 태그는 파일에도 넣지 않는다.
  from.forEach((element, i) => {
    if (getComputedStyle(element).display === 'none') to[i].remove();
  });
  for (const dot of copy.querySelectorAll('animateMotion')) dot.parentElement!.remove();
  for (const a of copy.querySelectorAll('a')) {
    const g = svg('g', { transform: a.getAttribute('transform') ?? undefined });
    g.append(...a.childNodes);
    a.replaceWith(g);
  }
  const [w, h] = [Math.ceil(box.w + 40), Math.ceil(box.h + 40)];
  for (const [name, value] of Object.entries({
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: `${box.x - 20} ${box.y - 20} ${w} ${h}`,
    width: w,
    height: h,
    'font-family': getComputedStyle(document.body).fontFamily,
  }))
    copy.setAttribute(name, String(value));
  for (const attr of ['class', 'aria-hidden', 'inert', 'data-print-map']) copy.removeAttribute(attr);
  copy.prepend(
    svg('rect', {
      x: box.x - 20,
      y: box.y - 20,
      width: w,
      height: h,
      fill: getComputedStyle(document.body).backgroundColor,
    }),
  );
  return { text: new XMLSerializer().serializeToString(copy), w, h };
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = make('a', { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const saveSvg = (map: SVGSVGElement, box: Box) =>
  save(new Blob([picture(map, box).text], { type: 'image/svg+xml' }), 'service-map.svg');
export async function savePng(map: SVGSVGElement, box: Box) {
  const { text, w, h } = picture(map, box),
    scale = Math.min(2, 8000 / Math.max(w, h)),
    image = new Image(),
    url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  image.src = url;
  await image.decode();
  const canvas = make('canvas', { width: String(Math.round(w * scale)), height: String(Math.round(h * scale)) });
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(url);
  const blob = await new Promise<Blob | null>((done) => {
    canvas.toBlob(done, 'image/png');
  });
  if (!blob) throw new Error(t('mapNote.imageFailed'));
  save(blob, 'service-map.png');
}
