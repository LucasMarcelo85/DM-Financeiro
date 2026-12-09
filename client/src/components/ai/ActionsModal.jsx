import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import Icon from '../Icon.jsx';
import { useToast } from '../Toast.jsx';
import { formatStoredPhone } from '../../lib/format.js';

const EMPTY = {
  name: '', trigger: '', kind: 'notify', targetPhone: '', message: '',
  config: { pixKey: '', maxAmountCents: 1000000, days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', slotMinutes: 30, horizonDays: 30, inactivityMinutes: 60 },
  pauseAfter: false, active: true,
};
const EXAMPLE = {
  name: 'Chamar especialista',
  trigger: 'o cliente pedir para falar com um especialista, atendente humano ou tiver um problema que você não consegue resolver',
  kind: 'notify',
  message: '🔔 Atendimento IA: {{cliente}} ({{telefone}}) pediu um especialista.\nMotivo: {{resumo}}',
  pauseAfter: true,
};
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export default function ActionsModal({ agent, onClose }) {
  const toast = useToast();
  const isServiceAgent = agent.setup?.businessType === 'services';
  const [actions, setActions] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    try { setActions((await api.get(`/ai/agents/${agent.id}/actions`)).actions); } catch (error) { toast(error.message, 'error'); }
  }, [agent.id, toast]);
  useEffect(() => { load(); }, [load]);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const setConfig = (key) => (event) => setForm((current) => ({ ...current, config: { ...current.config, [key]: event.target.value } }));
  const setDay = (day) => setForm((current) => ({
    ...current,
    config: {
      ...current.config,
      days: current.config.days.includes(day)
        ? current.config.days.filter((item) => item !== day)
        : [...current.config.days, day].sort(),
    },
  }));
  const setKind = (kind) => setForm((current) => ({
    ...current,
    kind,
    trigger: kind === 'appointment' ? 'quando o cliente pedir para marcar, remarcar ou cancelar um horário'
      : kind === 'abandoned_sale' ? 'quando a conversa ficar inativa e não houver venda paga'
        : kind === 'payment_link' ? 'quando o cliente quiser concluir uma compra ou pagar por um produto/serviço' : current.trigger,
    message: kind === 'appointment' ? 'Seu horário está confirmado para {{horario}}.' : current.message,
    config: { ...EMPTY.config, ...current.config },
  }));
  const setMaxAmount = (event) => setForm((current) => ({
    ...current,
    config: { ...current.config, maxAmountCents: Math.round(Number(event.target.value) * 100) },
  }));

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    try {
      if (form.id) await api.put(`/ai/agents/${agent.id}/actions/${form.id}`, form);
      else await api.post(`/ai/agents/${agent.id}/actions`, form);
      setForm(null);
      await load();
    } catch (error) { toast(error.message, 'error'); }
    finally { setSaving(false); }
  }
  async function remove(action) {
    if (!window.confirm(`Excluir a função "${action.name}"?`)) return;
    try { await api.del(`/ai/agents/${agent.id}/actions/${action.id}`); await load(); } catch (error) { toast(error.message, 'error'); }
  }
  async function toggle(action) {
    try { await api.put(`/ai/agents/${agent.id}/actions/${action.id}`, { ...action, active: !action.active }); await load(); } catch (error) { toast(error.message, 'error'); }
  }

  return (
    <div className="ai-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="ai-editor" role="dialog" aria-modal="true" aria-label="Funções do agente">
        <div className="ai-editor-head">
          <div><h2>Funções de {agent.name}</h2><p className="muted small">Ações que o agente executa por fora da conversa. Ex.: se o cliente pedir um especialista, o sistema avisa um número no WhatsApp.</p></div>
          <div className="btn-group">
            {isServiceAgent && actions?.some((action) => action.kind === 'appointment') && <Link className="btn btn-ghost btn-sm" to={`/ia/agenda/${agent.id}`} target="_blank" rel="noreferrer"><Icon name="calendar" size={16} /> Abrir agenda</Link>}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar"><Icon name="x" /></button>
          </div>
        </div>
        {form ? (
          <form className="ai-form" onSubmit={save}>
            <label className="field"><span>Nome da função</span><input className="input" value={form.name} onChange={set('name')} required minLength={2} maxLength={80} placeholder="Ex.: Chamar especialista" /></label>
            <label className="field"><span>O que esta função faz?</span>
              <select className="input" value={form.kind || 'notify'} onChange={(event) => setKind(event.target.value)}>
                <option value="notify">Chamar atendimento humano</option>
                <option value="payment_link">Criar link de pagamento InfinitePay</option>
                <option value="pix">Enviar chave Pix</option>
                <option value="abandoned_sale">Enviar relatório se a venda não for finalizada</option>
                {(isServiceAgent || form.kind === 'appointment') && <option value="appointment">Agendar horário no calendário</option>}
                <option value="label">Aplicar etiqueta à conversa</option>
                <option value="note">Salvar anotação interna</option>
              </select>
            </label>
            {form.kind !== 'abandoned_sale' && <label className="field"><span>Quando executar</span><textarea className="input" rows={3} value={form.trigger} onChange={set('trigger')} required minLength={5} maxLength={500} placeholder="Ex.: o cliente pedir para falar com um especialista" /><small>Descreva a situação em linguagem natural; a IA decide quando ela ocorreu na conversa.</small></label>}
            {(form.kind || 'notify') === 'notify' && <label className="field"><span>Número que receberá o aviso</span><input className="input" value={form.targetPhone} onChange={set('targetPhone')} required placeholder="(85) 99999-9999" /><small>Enviado pela mesma instância do agente.</small></label>}
            {form.kind === 'payment_link' && <div className="field"><span>Limite máximo por link (R$)</span>
              <input className="input" type="number" min="1" max="1000000" step="0.01" value={(Number(form.config?.maxAmountCents || 1000000) / 100).toFixed(2)} onChange={setMaxAmount} required />
              <small>O agente confirma o nome do produto/serviço e o valor com o cliente. A cobrança usa a InfiniteTag conectada à loja e identifica o item no link. Configure a conexão em Entregas e frete.</small>
            </div>}
            {form.kind === 'abandoned_sale' && <>
              <label className="field"><span>Número que receberá o relatório</span><input className="input" value={form.targetPhone} onChange={set('targetPhone')} required placeholder="(85) 99999-9999" /><small>O relatório será enviado pelo WhatsApp conectado ao agente.</small></label>
              <label className="field"><span>Considerar conversa sem resposta após</span>
                <select className="input" value={form.config?.inactivityMinutes || 60} onChange={setConfig('inactivityMinutes')}>
                  {[15, 30, 60, 120, 240, 1440].map((minutes) => <option value={minutes} key={minutes}>{minutes < 60 ? `${minutes} minutos` : minutes === 1440 ? '24 horas' : `${minutes / 60} horas`}</option>)}
                </select>
                <small>Sem venda paga, o sistema enviará um relatório após esse período de silêncio. Uma nova mensagem do cliente reinicia a contagem.</small>
              </label>
            </>}
            {form.kind === 'appointment' && <fieldset className="ai-schedule">
              <legend>Disponibilidade do calendário</legend>
              <small>O agente agenda, remarca ou cancela reservas do próprio cliente. Para remarcar, só troca o horário após a confirmação de uma nova opção livre. Fuso horário: Brasília.</small>
              <div className="ai-days">
                {WEEKDAYS.map((dayName, day) => <button type="button" key={day} className={form.config?.days?.includes(day) ? 'is-on' : ''} aria-pressed={form.config?.days?.includes(day) || false} onClick={() => setDay(day)}>{dayName}</button>)}
              </div>
              <div className="form-row">
                <label className="field"><span>Das</span><input className="input" type="time" value={form.config?.start || '09:00'} onChange={setConfig('start')} required /></label>
                <label className="field"><span>Até</span><input className="input" type="time" value={form.config?.end || '17:00'} onChange={setConfig('end')} required /></label>
              </div>
              <div className="form-row">
                <label className="field"><span>Duração de cada horário</span><select className="input" value={form.config?.slotMinutes || 30} onChange={setConfig('slotMinutes')}>{[15, 20, 30, 45, 60, 90, 120].map((minutes) => <option value={minutes} key={minutes}>{minutes} min</option>)}</select></label>
                <label className="field"><span>Agendar até quantos dias à frente</span><select className="input" value={form.config?.horizonDays || 30} onChange={setConfig('horizonDays')}>{[7, 14, 30, 60, 90].map((days) => <option value={days} key={days}>{days} dias</option>)}</select></label>
              </div>
              <small>Depois de salvar a função, use “Abrir agenda” para bloquear horários livres ou cancelar reservas.</small>
            </fieldset>}
            {form.kind === 'pix' && <label className="field"><span>Chave Pix {form.config?.pixKeyConfigured && <small>(em branco mantém a chave atual)</small>}</span>
              <input className="input" value={form.config?.pixKey || ''} onChange={setConfig('pixKey')} required={!form.config?.pixKeyConfigured} maxLength={140} placeholder={form.config?.pixKeyConfigured ? '••••••••••••' : 'CPF, CNPJ, e-mail, telefone ou chave aleatória'} />
              <small>A IA envia a chave, mas não confirma automaticamente um Pix manual. A confirmação deve vir da integração bancária ou de um responsável.</small>
            </label>}
            {form.kind === 'pix' && <label className="field"><span>Limite máximo por cobrança Pix (R$)</span>
              <input className="input" type="number" min="1" max="1000000" step="0.01" value={(Number(form.config?.maxAmountCents || 1000000) / 100).toFixed(2)} onChange={setMaxAmount} required />
            </label>}
            {['notify', 'payment_link', 'pix', 'appointment'].includes(form.kind || 'notify') && <label className="field"><span>Mensagem para envio (opcional)</span><textarea className="input" rows={3} value={form.message} onChange={set('message')} maxLength={1500} placeholder="Deixe vazio para usar o texto padrão" /><small>Variáveis: {'{{cliente}}'}, {'{{telefone}}'}, {'{{resumo}}'}, {'{{agente}}'}, {'{{link}}'}, {'{{valor}}'}, {'{{item}}'}, {'{{horario}}'}, {'{{chave_pix}}'}.</small></label>}
            {form.kind === 'label' && <p className="muted small">A IA pode criar e adicionar etiquetas curtas a esta conversa. Elas ficam visíveis no painel e no contexto do próprio agente.</p>}
            {form.kind === 'note' && <p className="muted small">A IA pode registrar um resumo interno na conversa. A anotação não é enviada ao cliente.</p>}
            {form.kind !== 'abandoned_sale' && <label className="ai-checkbox"><input type="checkbox" checked={form.pauseAfter} onChange={(event) => setForm((current) => ({ ...current, pauseAfter: event.target.checked }))} /> Interromper o agente nesta conversa depois da ação</label>}
            <div className="ai-editor-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setForm(null)} disabled={saving}>Voltar</button>
              <button className="btn btn-primary" disabled={saving}>{saving ? 'Salvando...' : 'Salvar função'}</button>
            </div>
          </form>
        ) : (
          <div className="ai-form">
            {!actions && <p className="muted">Carregando...</p>}
            {actions && !actions.length && <p className="muted">Nenhuma função criada ainda.</p>}
            {actions?.map((action) => (
              <article className="ai-action-item" key={action.id}>
                <div><strong>{action.name}</strong> {!action.active && <span className="ai-agent-state">Desligada</span>}
                  <p className="muted small">Quando {action.trigger}</p>
                  <p className="muted small">{action.kind === 'notify' || !action.kind
                    ? `Avisa ${formatStoredPhone(action.targetPhone)}`
                    : action.kind === 'payment_link' ? `Cria link até R$ ${(Number(action.config?.maxAmountCents || 1000000) / 100).toFixed(2).replace('.', ',')}`
                      : action.kind === 'pix' ? 'Envia a chave Pix configurada'
                        : action.kind === 'abandoned_sale' ? `Relatório para ${formatStoredPhone(action.targetPhone)} após ${action.config?.inactivityMinutes || 60} min sem resposta`
                          : action.kind === 'appointment' ? `Agenda ${action.config?.slotMinutes || 30} min · ${action.config?.horizonDays || 30} dias à frente`
                            : action.kind === 'label' ? 'Aplica etiqueta à conversa' : 'Salva anotação interna'}{action.pauseAfter ? ' · interrompe o agente' : ''}</p></div>
                <div className="btn-group">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggle(action)}>{action.active ? 'Desligar' : 'Ligar'}</button>
                  {action.kind === 'appointment' && <Link className="btn btn-ghost btn-sm" to={`/ia/agenda/${agent.id}`} target="_blank" rel="noreferrer"><Icon name="calendar" size={15} /> Agenda</Link>}
                  <button type="button" className="icon-btn" onClick={() => setForm({ ...EMPTY, ...action })} aria-label="Editar"><Icon name="edit" size={16} /></button>
                  <button type="button" className="icon-btn icon-btn-danger" onClick={() => remove(action)} aria-label="Excluir"><Icon name="trash" size={16} /></button>
                </div>
              </article>
            ))}
            <div className="ai-editor-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setForm({ ...EMPTY, ...EXAMPLE })}>Usar exemplo: chamar especialista</button>
              <button type="button" className="btn btn-primary" onClick={() => setForm({ ...EMPTY })}><Icon name="plus" size={17} /> Nova função</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
