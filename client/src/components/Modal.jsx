import { useEffect, useId } from 'react';
import { lockBodyScroll } from '../lib/bodyScrollLock.js';
import { useModalErrors } from './Toast.jsx';

export default function Modal({ title, onClose, children, footer, wide }) {
  const modalId = useId();
  const { errors, registerModal, clearModalError } = useModalErrors();
  const error = errors[modalId];

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const releaseBodyScroll = lockBodyScroll();
    const unregisterModal = registerModal(modalId);
    return () => {
      document.removeEventListener('keydown', onKey);
      releaseBodyScroll();
      unregisterModal();
    };
  }, [modalId, onClose, registerModal]);

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={`modal${wide ? ' modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClickCapture={(event) => {
          if (event.target.closest('button')) clearModalError(modalId);
        }}
        onSubmitCapture={() => clearModalError(modalId)}
        onInputCapture={() => clearModalError(modalId)}
        onChangeCapture={() => clearModalError(modalId)}
      >
        <button type="button" className="modal-x" onClick={onClose} aria-label="Fechar">×</button>
        <h2 className="modal-title">{title}</h2>
        <div className="modal-body">
          {error && <div className="alert alert-error modal-error" role="alert" aria-live="assertive">{error}</div>}
          {children}
        </div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
