import type { Translate } from '@/i18n/translate';
import type { Event } from './types';

const DAY = 86_400_000;

export function retentionText(event: Pick<Event, 'segmentRetention'>, t: Translate): string {
  const ms = event.segmentRetention;
  if (ms === 'compact-only') return t('event.compactOnly');
  if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 0) return t('event.unknown');
  if (ms > 0 && ms % DAY === 0) return t('event.segmentAge', { duration: t('common.dayCount', { count: ms / DAY }) });

  // Pick the largest exact unit. Do not round a short interval to zero days.
  const sizes = { hour: 3_600_000, minute: 60_000, second: 1000 };
  const [unit, size] = Object.entries(sizes).find(([, size]) => ms > 0 && ms % size === 0) ?? ['millisecond', 1];
  const duration = new Intl.NumberFormat(t.locale, { style: 'unit', unit, unitDisplay: 'long' }).format(ms / size);
  return t('event.segmentAge', { duration });
}
