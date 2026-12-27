// 서버가 UTC로 적은 시각을 보는 사람의 시간대로 바꾼다.
import { localTime } from './i18n';

for (const time of document.querySelectorAll('time')) time.textContent = localTime(time.dateTime);
