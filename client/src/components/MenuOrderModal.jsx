import { useState } from 'react';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';

export default function MenuOrderModal({ items, onClose, onSave }) {
  const [orderedItems, setOrderedItems] = useState(items);
  const [draggedKey, setDraggedKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function moveItem(from, to) {
    if (from < 0 || to < 0 || from >= orderedItems.length || to >= orderedItems.length || from === to) return;
    setOrderedItems((current) => {
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setError('');
  }

  async function saveOrder() {
    setSaving(true);
    setError('');
    try {
      await onSave(orderedItems.map((item) => item.key));
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const changed = orderedItems.some((item, index) => item.key !== items[index]?.key);

  return (
    <Modal
      title="Organizar ordem dos menus"
      wide
      onClose={() => { if (!saving) onClose(); }}
      footer={<>
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
        <button type="button" className="btn btn-primary" onClick={saveOrder} disabled={saving || !changed}>
          {saving ? 'Salvando...' : 'Salvar ordem'}
        </button>
      </>}
    >
      <div className="menu-order-editor">
        <p className="muted small">Arraste os itens para mudar a ordem. No celular, use as setas ao lado de cada menu.</p>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <ol className="menu-order-list" aria-label="Menus na ordem atual">
          {orderedItems.map((item, index) => (
            <li
              key={item.key}
              className={draggedKey === item.key ? 'is-dragging' : ''}
              draggable={!saving}
              onDragStart={(event) => {
                setDraggedKey(item.key);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', item.key);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const key = event.dataTransfer.getData('text/plain') || draggedKey;
                moveItem(orderedItems.findIndex((entry) => entry.key === key), index);
                setDraggedKey('');
              }}
              onDragEnd={() => setDraggedKey('')}
            >
              <span className="menu-order-title"><Icon name={item.icon || 'list'} size={18} />{item.label}</span>
              <span className="menu-order-controls">
                <button type="button" className="icon-btn" aria-label={`Mover ${item.label} para cima`} onClick={() => moveItem(index, index - 1)} disabled={saving || index === 0}><Icon name="up" size={16} /></button>
                <button type="button" className="icon-btn" aria-label={`Mover ${item.label} para baixo`} onClick={() => moveItem(index, index + 1)} disabled={saving || index === orderedItems.length - 1}><Icon name="down" size={16} /></button>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </Modal>
  );
}
