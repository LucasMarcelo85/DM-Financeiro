import { isWithinSchedule, localNow, normalizeSchedule } from './ai-schedule.js';
import { addCalendarDays, dateAtLocalTime, localDateISO } from './ai-calendar.js';

export function normalizeNoAiMarketingSchedule(campaign) {
  const schedule = normalizeSchedule({
    enabled: true,
    days: String(campaign.scheduleDays || '0,1,2,3,4,5,6').split(','),
    start: campaign.scheduleStart || '00:00',
    end: campaign.scheduleEnd || '23:59',
  });
  if (schedule.error) throw new Error(`Horário da campanha inválido: ${schedule.error}`);
  return schedule;
}

export function nextNoAiMarketingRunAt(campaign, proposedAt) {
  const schedule = normalizeNoAiMarketingSchedule(campaign);
  if (isWithinSchedule(schedule, proposedAt)) return proposedAt;
  const firstDate = localDateISO(proposedAt);
  for (let offset = 0; offset <= 7; offset += 1) {
    const date = addCalendarDays(firstDate, offset);
    const candidate = dateAtLocalTime(date, schedule.start);
    if (schedule.days.includes(localNow(candidate).day) && candidate >= proposedAt) return candidate;
  }
  throw new Error('Não foi possível calcular o próximo horário de envio da campanha.');
}
