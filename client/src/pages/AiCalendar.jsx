import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import Icon from '../components/Icon.jsx';
import Modal from '../components/Modal.jsx';
import StoreBar from '../components/StoreBar.jsx';
import { useToast } from '../components/Toast.jsx';

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DEFAULT_AVAILABILITY = { days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', slotMinutes: 30, horizonDays: 30 };

const dateInSaoPaulo = (date) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};
const addDays = (date, days) => {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
};
const dateLabel = (iso) => new Date(`${iso}T12:00:00-03:00`).toLocaleDateString('pt-BR', {
  timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: 'long',
});
const monthStart = (iso) => `${iso.slice(0, 7)}-01`;
const daysInMonth = (month) => {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value, 0)).getUTCDate();
};
const monthName = (month) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString('pt-BR', {
  timeZone: 'UTC', month: 'long', year: 'numeric',
});
const changeMonth = (month, delta) => {
  const [year, value] = month.split('-').map(Number);
  const changed = new Date(Date.UTC(year, value - 1 + delta, 1));
  return `${changed.getUTCFullYear()}-${String(changed.getUTCMonth() + 1).padStart(2, '0')}`;
};
const timeLabel = (iso) => new Date(iso).toLocaleTimeString('pt-BR', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit',
});

export default function AiCalendar() {
  const { agentId } = useParams();
  const toast = useToast();
  const today = dateInSaoPaulo(new Date());
  const currentMonth = monthStart(today);
  const [month, setMonth] = useState(currentMonth.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState(today);
  const [calendar, setCalendar] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [availabilityOpen, setAvailabilityOpen] = useState(false);
  const [availabilityAction, setAvailabilityAction] = useState(null);
  const [availabilityDraft, setAvailabilityDraft] = useState(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilitySaving, setAvailabilitySaving] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const calendarRequest = useRef(0);

  const firstBookableDate = month === currentMonth.slice(0, 7) ? today : `${month}-01`;
  const visibleFrom = firstBookableDate > `${month}-01` ? firstBookableDate : `${month}-01`;
  const visibleDays = Math.min(daysInMonth(month) - Number(visibleFrom.slice(-2)) + 1, 31);

  const load = useCallback(async () => {
    const request = ++calendarRequest.current;
    setError('');
    try {
      const result = await api.get(`/ai/agents/${agentId}/calendar?from=${encodeURIComponent(visibleFrom)}&days=${visibleDays}`);
      if (request !== calendarRequest.current) return;
      setCalendar(result);
    } catch (err) {
      if (request === calendarRequest.current) setError(err.message);
    }
  }, [agentId, visibleDays, visibleFrom]);
  useEffect(() => { load(); }, [load]);

  const slotsByDate = useMemo(() => {
    const groups = new Map();
    for (const slot of calendar?.slots || []) {
      const date = dateInSaoPaulo(new Date(slot.startAt));
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date).push(slot);
    }
    return groups;
  }, [calendar]);

  const monthDates = useMemo(() => {
    const [year, value] = month.split('-').map(Number);
    const totalDays = daysInMonth(month);
    const leading = new Date(Date.UTC(year, value - 1, 1)).getUTCDay();
    const cells = Array.from({ length: leading }, () => null);
    for (let day = 1; day <= totalDays; day += 1) {
      cells.push(`${month}-${String(day).padStart(2, '0')}`);
    }
    while (cells.length % 7) cells.push(null);
    return cells;
  }, [month]);

  const maxDate = calendar ? addDays(today, calendar.availability.horizonDays - 1) : addDays(today, 89);
  const maxMonth = maxDate.slice(0, 7);
  const selectedSlots = slotsByDate.get(selectedDate) || [];
  const canGoBack = month > currentMonth.slice(0, 7);
  const canGoForward = month < maxMonth;

  function navigateMonth(delta) {
    const nextMonth = changeMonth(month, delta);
    setMonth(nextMonth);
    const first = nextMonth === currentMonth.slice(0, 7) ? today : `${nextMonth}-01`;
    setSelectedDate(first);
  }

  async function openAvailabilityEditor() {
    setAvailabilityOpen(true);
    setAvailabilityLoading(true);
    setAvailabilityError('');
    setAvailabilityAction(null);
    setAvailabilityDraft(null);
    try {
      const { actions } = await api.get(`/ai/agents/${agentId}/actions`);
      const action = actions?.find((item) => item.kind === 'appointment');
      if (!action) throw new Error('Não foi possível encontrar a configuração de agendamento deste agente.');
      const config = action.config || calendar?.availability || DEFAULT_AVAILABILITY;
      setAvailabilityAction(action);
      setAvailabilityDraft({
        days: [...(config.days || DEFAULT_AVAILABILITY.days)],
        start: config.start || DEFAULT_AVAILABILITY.start,
        end: config.end || DEFAULT_AVAILABILITY.end,
        slotMinutes: Number(config.slotMinutes || DEFAULT_AVAILABILITY.slotMinutes),
        horizonDays: Number(config.horizonDays || DEFAULT_AVAILABILITY.horizonDays),
      });
    } catch (err) {
      setAvailabilityError(err.message);
    } finally {
      setAvailabilityLoading(false);
    }
  }

  function toggleAvailabilityDay(day) {
    setAvailabilityDraft((current) => ({
      ...current,
      days: current.days.includes(day)
        ? current.days.filter((item) => item !== day)
        : [...current.days, day].sort(),
    }));
  }

  async function saveAvailability(event) {
    event.preventDefault();
    if (!availabilityDraft.days.length) {
      setAvailabilityError('Selecione pelo menos um dia de atendimento.');
      return;
    }
    if (availabilityDraft.end <= availabilityDraft.start) {
      setAvailabilityError('O horário de encerramento precisa ser depois do horário de início.');
      return;
    }
    setAvailabilitySaving(true);
    setAvailabilityError('');
    try {
      await api.put(`/ai/agents/${agentId}/actions/${availabilityAction.id}`, {
        ...availabilityAction,
        config: {
          ...availabilityDraft,
          slotMinutes: Number(availabilityDraft.slotMinutes),
          horizonDays: Number(availabilityDraft.horizonDays),
        },
      });
      setAvailabilityOpen(false);
      setMonth(currentMonth.slice(0, 7));
      setSelectedDate(today);
      if (month === currentMonth.slice(0, 7)) await load();
      toast('Disponibilidade atualizada.');
    } catch (err) {
      setAvailabilityError(err.message);
    } finally {
      setAvailabilitySaving(false);
    }
  }

  async function toggleBlock(slot) {
    const key = slot.startAt;
    setBusy(key);
    try {
      if (slot.status === 'blocked') await api.del(`/ai/agents/${agentId}/calendar/blocks/${slot.blockId}`);
      else await api.post(`/ai/agents/${agentId}/calendar/blocks`, { startAt: slot.startAt });
      await load();
      toast(slot.status === 'blocked' ? 'Horário liberado.' : 'Horário bloqueado.');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function cancelAppointment(appointment) {
    if (!window.confirm(`Cancelar o horário de ${appointment.name} em ${timeLabel(appointment.startAt)}?`)) return;
    setBusy(String(appointment.id));
    try {
      await api.post(`/ai/agents/${agentId}/appointments/${appointment.id}/cancel`);
      await load();
      toast('Agendamento cancelado; o horário voltou a ficar disponível.');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="ai-calendar-page">
      <StoreBar />
      <header className="page-head head-row">
        <div>
          <Link to="/ia" className="back-link"><Icon name="left" size={16} /> Atendimento com IA</Link>
          <h1>Agenda{calendar?.agent?.name ? ` · ${calendar.agent.name}` : ''}</h1>
          <p className="muted">Consulte as reservas e bloqueie ou libere horários livres. Os horários usam o fuso de Brasília.</p>
        </div>
        <button type="button" className="btn btn-ghost" onClick={openAvailabilityEditor}><Icon name="edit" size={16} /> Editar disponibilidade</button>
      </header>

      <section className="card ai-calendar-card">
        <div className="ai-calendar-toolbar">
          <div className="ai-calendar-month-nav" aria-label="Navegação entre meses">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigateMonth(-1)} disabled={!canGoBack} aria-label="Mês anterior"><Icon name="left" size={16} /></button>
            <h2>{monthName(month)}</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigateMonth(1)} disabled={!canGoForward} aria-label="Próximo mês"><Icon name="right" size={16} /></button>
          </div>
          {calendar && <p className="muted small">Horários de {calendar.availability.start} a {calendar.availability.end} · {calendar.availability.slotMinutes} min · até {calendar.availability.horizonDays} dias à frente.</p>}
        </div>
        {error && <div className="alert alert-error" role="alert">{error} <button type="button" className="link-btn" onClick={load}>Tentar novamente</button></div>}
        {!calendar && !error && <p className="muted">Carregando agenda...</p>}
        {calendar && <div className="ai-calendar-month">
          <div className="ai-calendar-weekdays" aria-hidden="true">
            {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="ai-calendar-grid">
            {monthDates.map((date, index) => {
              const slots = date ? slotsByDate.get(date) || [] : [];
              const booked = slots.filter((slot) => slot.status === 'booked').length;
              const blocked = slots.filter((slot) => slot.status === 'blocked').length;
              const available = slots.filter((slot) => slot.status === 'available').length;
              const dayStatus = booked ? 'booked' : blocked && !available ? 'blocked' : available ? 'available' : 'unavailable';
              const disabled = !date || date < today || date > maxDate;
              return <button
                type="button"
                key={date || `empty-${index}`}
                className={`ai-calendar-date is-${dayStatus} ${date === selectedDate ? 'is-selected' : ''} ${date === today ? 'is-today' : ''}`}
                onClick={() => date && setSelectedDate(date)}
                disabled={disabled}
                aria-pressed={date === selectedDate}
                aria-label={date ? `${dateLabel(date)}${booked ? `, ${booked} agendado(s)` : ''}${blocked ? `, ${blocked} bloqueado(s)` : ''}${available ? `, ${available} livre(s)` : ''}` : undefined}
              >
                {date && <>
                  <strong>{Number(date.slice(-2))}</strong>
                  <span className="ai-calendar-date-counts">
                    {booked > 0 && <i className="is-booked">{booked} agendado{booked === 1 ? '' : 's'}</i>}
                    {blocked > 0 && <i className="is-blocked">{blocked} bloqueado{blocked === 1 ? '' : 's'}</i>}
                    {!booked && !blocked && available > 0 && <i className="is-available">{available} livre{available === 1 ? '' : 's'}</i>}
                  </span>
                </>}
              </button>;
            })}
          </div>
          <div className="ai-calendar-legend" aria-label="Legenda da agenda">
            <span><i className="is-available" /> Livre</span>
            <span><i className="is-booked" /> Agendado</span>
            <span><i className="is-blocked" /> Bloqueado</span>
          </div>
        </div>}
      </section>

      {calendar && <section className="card ai-calendar-bookings">
        <h2>{dateLabel(selectedDate)}</h2>
        {!selectedSlots.length ? <p className="muted">Não há horários para exibir nesta data.</p> : (
          <div className="ai-calendar-slots">
            {selectedSlots.map((slot) => (
              <article className={`ai-calendar-slot is-${slot.status}`} key={slot.startAt}>
                <strong>{timeLabel(slot.startAt)}</strong>
                {slot.status === 'booked' ? <>
                  <span className="ai-calendar-booking">{slot.appointment?.name || 'Reservado'} · {slot.appointment?.phone || ''}{slot.appointment?.location ? ` · ${slot.appointment.location}` : ''}</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => cancelAppointment({ ...slot.appointment, startAt: slot.startAt })} disabled={busy === String(slot.appointment?.id)}>Cancelar agendamento</button>
                </> : <>
                  <span className="muted small">{slot.status === 'blocked' ? 'Bloqueado' : 'Livre para agendamento'}</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleBlock(slot)} disabled={busy === slot.startAt}>
                    {busy === slot.startAt ? 'Salvando...' : slot.status === 'blocked' ? 'Liberar horário' : 'Bloquear horário'}
                  </button>
                </>}
              </article>
            ))}
          </div>
        )}
      </section>}

      {availabilityOpen && <Modal
        title="Editar disponibilidade"
        wide
        onClose={() => { if (!availabilitySaving) setAvailabilityOpen(false); }}
        footer={<>
          <button type="button" className="btn btn-ghost" onClick={() => setAvailabilityOpen(false)} disabled={availabilitySaving}>Cancelar</button>
          <button type="submit" form="ai-calendar-availability-form" className="btn btn-primary" disabled={availabilityLoading || availabilitySaving || !availabilityDraft}>
            {availabilitySaving ? 'Salvando...' : 'Salvar disponibilidade'}
          </button>
        </>}
      >
        {availabilityLoading ? <p className="muted">Carregando horários configurados para este agente...</p> : availabilityError && !availabilityDraft ? (
          <div className="alert alert-error" role="alert">{availabilityError} <button type="button" className="link-btn" onClick={openAvailabilityEditor}>Tentar novamente</button></div>
        ) : availabilityDraft && <form id="ai-calendar-availability-form" className="ai-availability-editor" onSubmit={saveAvailability}>
          <p className="muted small">Defina quando o agente pode oferecer novos agendamentos. Fuso horário: Brasília.</p>
          {availabilityError && <div className="alert alert-error" role="alert">{availabilityError}</div>}
          <fieldset className="ai-schedule">
            <legend>Dias de atendimento</legend>
            <div className="ai-days">
              {WEEKDAYS.map((dayName, day) => <button type="button" key={day} className={availabilityDraft.days.includes(day) ? 'is-on' : ''} aria-pressed={availabilityDraft.days.includes(day)} onClick={() => toggleAvailabilityDay(day)}>{dayName}</button>)}
            </div>
            {!availabilityDraft.days.length && <small className="form-error">Selecione pelo menos um dia.</small>}
          </fieldset>
          <fieldset className="ai-schedule">
            <legend>Horário de atendimento</legend>
            <div className="form-row">
              <label className="field"><span>Início</span><input className="input" type="time" value={availabilityDraft.start} onChange={(event) => setAvailabilityDraft((current) => ({ ...current, start: event.target.value }))} required /></label>
              <label className="field"><span>Encerramento</span><input className="input" type="time" value={availabilityDraft.end} onChange={(event) => setAvailabilityDraft((current) => ({ ...current, end: event.target.value }))} required /></label>
            </div>
          </fieldset>
          <div className="form-row">
            <label className="field"><span>Duração de cada atendimento</span><input className="input" type="number" min="15" max="180" step="5" value={availabilityDraft.slotMinutes} onChange={(event) => setAvailabilityDraft((current) => ({ ...current, slotMinutes: event.target.value }))} required /><small>Em minutos, de 15 a 180.</small></label>
            <label className="field"><span>Permitir agendamentos até</span><input className="input" type="number" min="1" max="90" step="1" value={availabilityDraft.horizonDays} onChange={(event) => setAvailabilityDraft((current) => ({ ...current, horizonDays: event.target.value }))} required /><small>Dias a partir de hoje (máximo de 90).</small></label>
          </div>
          <p className="ai-availability-note"><Icon name="calendar" size={16} /> Alterar a disponibilidade não modifica horários já agendados.</p>
        </form>}
      </Modal>}
    </div>
  );
}
