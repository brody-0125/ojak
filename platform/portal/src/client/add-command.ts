// API와 이벤트 페이지에서 고른 필드로 명령을 만든다. 복사는 client/command.ts가 맡는다.
import { addApi, cleanPurpose, requestSubscription } from '@/lib/command';
import type { Command } from './command';
import './command';
import { need } from './dom';
import { t } from './i18n';

class AddCommand extends HTMLElement {
  connectedCallback() {
    const { service, operation, event } = this.dataset;
    const purpose = this.querySelector<HTMLInputElement>('[data-purpose]');
    const command = need<Command>('ojak-command', this);
    const update = () => {
      const picked = [...this.querySelectorAll<HTMLInputElement>('input:checked')].map((box) => box.value);
      const why = purpose && cleanPurpose(purpose.value);
      if (purpose) {
        const valid = Boolean(why);
        purpose.setCustomValidity(valid ? '' : t('event.purposeNeeded'));
        need<HTMLButtonElement>('button', command).disabled = !valid;
      }
      command.show(
        event
          ? requestSubscription(event, picked, purpose ? why || `<${t('event.whyYouUseIt')}>` : undefined)
          : addApi(service!, operation!, picked),
      );
    };
    this.addEventListener('change', update);
    purpose?.addEventListener('input', update);
    // 뒤로 돌아오면 브라우저가 체크한 상태를 되살리므로 명령도 맞춘다.
    update();
  }
}
if (!customElements.get('ojak-add')) customElements.define('ojak-add', AddCommand);
