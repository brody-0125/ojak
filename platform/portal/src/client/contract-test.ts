// 서비스 페이지의 "계약 시험". 실행 중인 서비스를 호출해 응답이 스펙과 같은지 확인한다.
import { badge, row, textButton } from '@/styles/classes';
import { busy, isBusy, make, need } from './dom';
import { localTime, t } from './i18n';
import { findTest, type Operation, recentTests, runTest, type Server, type TestResult } from './seopdari';
import { problem, ready } from './session';

/** 로그인하러 다녀오는 동안 적은 내용을 두는 곳 */
const DRAFT = 'contract-test';
/** 요청에 넣을 값을 적는 칸의 이름 앞에 붙인다. */
const VALUE = 'value:';

const mark = (ok: boolean, text: string) => make('span', { class: ok ? badge.ok : badge.bad }, text);
const verdict = (ok: boolean) => mark(ok, t(ok ? 'contractTest.matches' : 'contractTest.differs'));
/** 시험 서버는 이유 여러 개를 \n이라는 글자로 이어 보낸다. */
const reasons = (one: TestResult['testCaseResults'][number]) =>
  one.testStepResults
    .filter((step) => !step.success)
    .flatMap((step) => (step.message ?? t('contractTest.noReason')).split('\\n'))
    .filter(Boolean);

class ContractTest extends HTMLElement {
  server!: Server;
  operations!: Operation[];
  form!: HTMLFormElement;

  async connectedCallback() {
    const { base, realm: realmUrl, operations } = this.dataset as Record<string, string>;
    this.server = { base, realmUrl };
    this.operations = JSON.parse(operations);
    this.form = need<HTMLFormElement>('form', this);
    if (!(await ready(need('[data-account]', this), realmUrl, t('contractTest.logIn')))) return;

    this.form.hidden = false;
    this.recall();
    this.form.onsubmit = (event) => {
      event.preventDefault();
      return this.run();
    };
    // ojak contract-test가 알려 주는 주소에는 시험 번호가 들어 있다.
    const id = new URLSearchParams(location.search).get('test');
    if (id) await this.open(id);
    await this.showPast().catch((e) => this.fail(e));
  }

  async run() {
    const data = new FormData(this.form);
    const names = data.getAll('operation');
    const operations = this.operations.filter((o) => names.includes(o.name));
    if (!operations.length) {
      this.say(t('contractTest.selectOne'));
      return need('[name=operation]', this.form).focus();
    }

    const button = need<HTMLButtonElement>('[type=submit]', this.form);
    const { title, version } = this.dataset as Record<string, string>;
    const text = (name: string) => String(data.get(name) ?? '');
    if (isBusy(button)) return;
    busy(button, true);
    this.say(t('contractTest.running'));
    try {
      const key = text('key'),
        token = text('token').trim();
      const request = { title, version, endpoint: text('endpoint'), key, token, values: this.values(data) };
      this.show(await runTest(this.server, { ...request, operations }));
      await this.showPast();
    } catch (error) {
      this.fail(error);
    } finally {
      busy(button, false);
    }
  }

  /** 적은 값만 보낸다. */
  values(data: FormData) {
    const given = [...data].filter(([name, value]) => name.startsWith(VALUE) && value !== '');
    return Object.fromEntries(given.map(([name, value]) => [name.slice(VALUE.length), String(value)]));
  }

  async open(id: string) {
    try {
      this.show(await findTest(this.server, id));
      this.scrollIntoView({ block: 'start' });
    } catch (error) {
      this.fail(error);
    }
  }

  get result() {
    return need('[data-result]', this);
  }
  say(text: string) {
    this.result.textContent = text;
  }
  fail(error: unknown) {
    this.result.replaceChildren(problem(this.server.realmUrl, error, () => this.remember()));
  }

  show(result: TestResult) {
    const labels = new Map(this.operations.map((o) => [o.name, o.label]));
    const endpoint = result.testedEndpoint.replace('//host.docker.internal', '//localhost');
    this.result.replaceChildren(
      make(
        'div',
        { class: row },
        verdict(result.success),
        make('span', { class: 'text-muted' }, `${localTime(result.testDate)}, ${endpoint}`),
      ),
      ...result.testCaseResults.map((one) => {
        const messages = reasons(one);
        return make(
          'div',
          {},
          make(
            'div',
            { class: row },
            mark(one.success, t(one.success ? 'contractTest.passed' : 'contractTest.failed')),
            labels.get(one.operationName) ?? '',
            make('span', { class: 'text-muted' }, one.operationName),
          ),
          messages.length > 0 &&
            make('ul', { class: 'mt-1 list-disc pl-5' }, ...messages.map((text) => make('li', {}, text))),
        );
      }),
    );
  }

  async showPast() {
    const { title, version } = this.dataset as Record<string, string>;
    const tests = await recentTests(this.server, title, version);
    if (!tests.length) return;
    need('[data-past]', this).replaceChildren(
      make('h3', { class: 'm-0 text-panel' }, t('contractTest.past')),
      ...tests.map((test) => {
        const open = make('button', { class: textButton, type: 'button' }, localTime(test.testDate));
        open.onclick = () => this.show(test);
        return make('div', { class: row }, verdict(test.success), open);
      }),
    );
  }

  /** 로그인하러 다녀와도 적은 내용이 남게 한다. 서비스 키와 토큰은 저장하지 않는다. */
  remember() {
    const data = new FormData(this.form);
    const draft = {
      at: location.pathname,
      endpoint: data.get('endpoint'),
      names: data.getAll('operation'),
      values: this.values(data),
    };
    sessionStorage.setItem(DRAFT, JSON.stringify(draft));
  }
  recall() {
    const { at, endpoint, names, values } = JSON.parse(sessionStorage.getItem(DRAFT) ?? '{}');
    if (at !== location.pathname) return;
    sessionStorage.removeItem(DRAFT);
    need<HTMLInputElement>('[name=endpoint]', this.form).value = endpoint;
    for (const [name, value] of Object.entries<string>(values))
      need<HTMLInputElement>(`[name="${CSS.escape(VALUE + name)}"]`, this.form).value = value;
    for (const box of this.form.querySelectorAll<HTMLInputElement>('[name=operation]'))
      box.checked = names.includes(box.value);
  }
}
if (!customElements.get('ojak-contract-test')) customElements.define('ojak-contract-test', ContractTest);
