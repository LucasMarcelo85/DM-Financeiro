import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import Icon from '../components/Icon.jsx';
import StoreBar from '../components/StoreBar.jsx';
import { useToast } from '../components/Toast.jsx';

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
const timeLabel = (iso) => new Date(iso).toLocaleTimeString('pt-BR', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit',
});

export default function AiCalendar() {
  const { agentId } = useParams();
  const toast = useToast();
  const today = dateInSaoPaulo(new Date());
  const [from, setFrom] = useState(today);
  const [calendar, setCalendar] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await api.get(`/ai/agents/${agentId}/calendar?from=${encodeURIComponent(from)}&days=7`);
      setCalendar(result);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, [agentId, from]);
  useEffect(() => { load(); }, [load]);

  const groupedSlots = useMemo(() => {
    const groups = new Map();
    for (const slot of calendar?.slots || []) {
      const date = dateInSaoPaulo(new Date(slot.startAt));
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date).push(slot);
    }
    return [...groups.entries()];
  }, [calendar]);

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

  const maxDate = calendar ? addDays(today, calendar.availability.horizonDays - 1) : addDays(today, 89);
  const appointments = calendar?.appointments || [];

  return (
    <div className="ai-calendar-page">
      <StoreBar />
      <header className="page-head head-row">
        <div>
          <Link to="/ia" className="back-link"><Icon name="left" size={16} /> Atendimento com IA</Link>
          <h1>Agenda{calendar?.agent?.name ? ` · ${calendar.agent.name}` : ''}</h1>
          <p className="muted">Consulte as reservas e bloqueie ou libere horários livres. Os horários usam o fuso de Brasília.</p>
        </div>
        <Link className="btn btn-ghost" to={`/ia?agendaAgent=${agentId}`}><Icon name="edit" size={16} /> Editar disponibilidade</Link>
      </header>

      <section className="card ai-calendar-card">
        <div className="ai-calendar-toolbar">
          <label className="field"><span>Ver a partir de</span><input className="input" type="date" min={today} max={maxDate} value={from} onChange={(event) => { if (event.target.value) setFrom(event.target.value); }} /></label>
          {calendar && <p className="muted small">Horários de {calendar.availability.start} a {calendar.availability.end} · {calendar.availability.slotMinutes} min · até {calendar.availability.horizonDays} dias à frente.</p>}
        </div>
        {error && <div className="alert alert-error" role="alert">{error} <button type="button" className="link-btn" onClick={load}>Tentar novamente</button></div>}
        {!calendar && !error && <p className="muted">Carregando agenda...</p>}
        {calendar && groupedSlots.length === 0 && <p className="muted">Não há horários disponíveis neste período.</p>}
        {calendar && <div className="ai-calendar-days">
          {groupedSlots.map(([date, slots]) => (
            <section className="ai-calendar-day" key={date}>
              <h2>{dateLabel(date)}</h2>
              <div className="ai-calendar-slots">
                {slots.map((slot) => (
                  <article className={`ai-calendar-slot is-${slot.status}`} key={slot.startAt}>
                    <strong>{timeLabel(slot.startAt)}</strong>
                    {slot.status === 'booked' ? (
                      <span className="ai-calendar-booking">{slot.appointment?.name || 'Reservado'} · {slot.appointment?.phone || ''}{slot.appointment?.location ? ` · ${slot.appointment.location}` : ''}</span>
                    ) : (
                      <span className="muted small">{slot.status === 'blocked' ? 'Bloqueado' : 'Livre para agendamento'}</span>
                    )}
                    {slot.status !== 'booked' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleBlock(slot)} disabled={busy === slot.startAt}>
                      {busy === slot.startAt ? 'Salvando...' : slot.status === 'blocked' ? 'Liberar horário' : 'Bloquear horário'}
                    </button>}
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>}
      </section>

      {calendar && <section className="card ai-calendar-bookings">
        <h2>Horários agendados neste período</h2>
        {!appointments.length ? <p className="muted">Nenhuma reserva nos próximos dias desta visualização.</p> : (
          <ul>{appointments.map((appointment) => (
            <li key={appointment.id}>
              <span><strong>{appointment.name}</strong><small>{dateLabel(dateInSaoPaulo(new Date(appointment.startAt)))} às {timeLabel(appointment.startAt)} · {appointment.phone}{appointment.location ? ` · ${appointment.location}` : ''}</small></span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => cancelAppointment(appointment)} disabled={busy === String(appointment.id)}>Cancelar</button>
            </li>
          ))}</ul>
        )}
      </section>}
    </div>
  );
}
