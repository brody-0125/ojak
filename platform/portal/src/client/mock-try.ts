// API 페이지의 "호출해 보기". 스펙의 예시로 답하는 모의 서버를 부른다.
import { badge, row } from '@/styles/classes';
import { busy, isBusy, make, need } from './dom';
import { t } from './i18n';
import { watchScroll } from './scrollable';

const pretty = (text: string) => {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text || t('mock.noBody');
  }
};

class MockTry extends HTMLElement {
  connectedCallback() {
    const form = need<HTMLFormElement>('form', this);
    const out = need('[data-out]', this);
    const button = need<HTMLButtonElement>('[type=submit]', form);
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (isBusy(button)) return;
      busy(button, true);
      try {
        out.replaceChildren(...(await this.call(form)));
        watchScroll(out);
      } catch {
        out.textContent = t('mock.failed');
      } finally {
        busy(button, false);
      }
    };
  }

  async call(form: HTMLFormElement) {
    const { base, method } = this.dataset;
    const path = this.address(form);
    const body = form.querySelector('textarea')?.value;
    const headers = this.headers(form);
    if (body) headers.set('content-type', 'application/json');
    const response = await fetch(`${base}${path}`, { method, body, headers });
    const status = make('span', { class: response.ok ? badge.ok : badge.bad }, String(response.status));
    return [
      make('div', { class: row }, status, `${method} ${path}`),
      make(
        'pre',
        { class: 'm-0 max-h-88 p-3 text-code', 'data-scroll': t('mock.response') },
        pretty(await response.text()),
      ),
    ];
  }

  /** 헤더로 보내는 값. 빈 칸은 보내지 않는다. 기본이 아닌 응답은 Prefer로 고른다. */
  headers(form: HTMLFormElement) {
    const headers = new Headers();
    const status = form.querySelector('select')?.value;
    if (status) headers.set('prefer', `code=${status}`);
    for (const input of form.querySelectorAll<HTMLInputElement>('[data-in=header]'))
      if (input.value) headers.set(input.dataset.param!, input.value);
    return headers;
  }

  /** 적은 값을 경로와 ? 뒤에 넣은 주소 */
  address(form: HTMLFormElement) {
    const query = new URLSearchParams();
    let path = this.dataset.path!;
    for (const input of form.querySelectorAll<HTMLInputElement>('[data-param]')) {
      const { param, in: at } = input.dataset;
      if (at === 'path') path = path.replace(`{${param}}`, encodeURIComponent(input.value));
      else if (at === 'query' && input.value) query.append(param!, input.value);
    }
    return query.size ? `${path}?${query}` : path;
  }
}
if (!customElements.get('seopdari-try')) customElements.define('seopdari-try', MockTry);
