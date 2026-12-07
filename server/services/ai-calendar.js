import { AppError } from '../utils/helpers.js';

const ZONE = 'America/Sao_Paulo';
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_CONFIG = {
  days: [1, 2, 3, 4, 5],
  start: '09:00',
  end: '17:00',
  slotMinutes: 30,
  horizonDays: 30,
};

const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function normalizeAppointmentConfig(input = {}) {
  const rawDays = Array.isArray(input.days) ? input.days : DEFAULT_CONFIG.days;
  const days = [...new Set(rawDays.map(Number).filter((day) => DAYS.includes(day)))].sort();
  const start = String(input.start || DEFAULT_CONFIG.start);
  const end = String(input.end || DEFAULT_CONFIG.end);
  const slotMinutes = Number(input.slotMinutes ?? DEFAULT_CONFIG.slotMinutes);
  const horizonDays = Number(input.horizonDays ?? DEFAULT_CONFIG.horizonDays);

  if (!days.length) throw new AppError(400, 'Escolha ao menos um dia disponível para agendamentos.');
  if (!TIME.test(start) || !TIME.test(end) || toMinutes(end) <= toMinutes(start)) {
    throw new AppError(400, 'Informe horários válidos; o fim precisa ser depois do início.');
  }
  if (!Number.isInteger(slotMinutes) || slotMinutes < 15 || slotMinutes > 180 || slotMinutes % 5 !== 0) {
    throw new AppError(400, 'A duração do atendimento deve ser entre 15 e 180 minutos, em intervalos de 5.');
  }
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 90) {
    throw new AppError(400, 'A agenda pode aceitar reservas entre 1 e 90 dias à frente.');
  }
  if (toMinutes(end) - toMinutes(start) < slotMinutes) {
    throw new AppError(400, 'O período disponível precisa comportar ao menos um horário completo.');
  }
  return { days, start, end, slotMinutes, horizonDays };
}

export function parseCalendarDate(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? text
    : null;
}

export function localDateISO(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function addCalendarDays(value, amount) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function dateAtLocalTime(date, time) {
  return new Date(`${date}T${time}:00-03:00`);
}

export function calendarWeekday(date) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function generateAppointmentSlots(config, fromDate, days, now = new Date()) {
  const firstDate = parseCalendarDate(fromDate);
  if (!firstDate) throw new AppError(400, 'Data inicial da agenda inválida.');
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new AppError(400, 'Consulte entre 1 e 90 dias da agenda.');

  const slots = [];
  const firstMinute = toMinutes(config.start);
  const lastMinute = toMinutes(config.end);
  for (let offset = 0; offset < days; offset += 1) {
    const date = addCalendarDays(firstDate, offset);
    if (!config.days.includes(calendarWeekday(date))) continue;
    for (let minute = firstMinute; minute + config.slotMinutes <= lastMinute; minute += config.slotMinutes) {
      const start = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
      const endMinute = minute + config.slotMinutes;
      const end = `${String(Math.floor(endMinute / 60)).padStart(2, '0')}:${String(endMinute % 60).padStart(2, '0')}`;
      const startAt = dateAtLocalTime(date, start);
      if (startAt <= now) continue;
      slots.push({ startAt, endAt: dateAtLocalTime(date, end) });
    }
  }
  return slots;
}

export function filterAppointmentSlotsByBusinessHours(slots, businessHours) {
  if (!businessHours?.enabled) return slots;
  const days = new Set(Array.isArray(businessHours.days) ? businessHours.days.map(Number) : []);
  if (!days.size || !TIME.test(String(businessHours.start || '')) || !TIME.test(String(businessHours.end || ''))
    || toMinutes(businessHours.end) <= toMinutes(businessHours.start)) return [];
  const openAt = toMinutes(businessHours.start);
  const closeAt = toMinutes(businessHours.end);
  const localParts = (date) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: ZONE, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(values.weekday);
    return { day: weekday, minutes: Number(values.hour) * 60 + Number(values.minute) };
  };
  return slots.filter((slot) => {
    const start = localParts(slot.startAt);
    const end = localParts(slot.endAt);
    return days.has(start.day) && end.day === start.day && start.minutes >= openAt && end.minutes <= closeAt;
  });
}

export function formatAppointmentTime(date) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: ZONE, dateStyle: 'short', timeStyle: 'short',
  }).format(date);
}
