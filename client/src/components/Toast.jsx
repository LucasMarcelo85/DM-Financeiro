import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const ToastContext = createContext(() => {});
const ModalErrorContext = createContext({
  errors: {},
  registerModal: () => () => {},
  clearModalError: () => {},
});
export const useToast = () => useContext(ToastContext);
export const useModalErrors = () => useContext(ModalErrorContext);
export const TOAST_DURATION_MS = 4000;

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const [modalErrors, setModalErrors] = useState({});
  const [fullscreenTarget, setFullscreenTarget] = useState(null);
  const seq = useRef(0);
  const announcedError = useRef(0);
  const modalStack = useRef([]);

  const registerModal = useCallback((id) => {
    modalStack.current = [...modalStack.current.filter((item) => item !== id), id];
    return () => {
      modalStack.current = modalStack.current.filter((item) => item !== id);
      setModalErrors((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    };
  }, []);

  const clearModalError = useCallback((id) => {
    setModalErrors((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);

  const toast = useCallback((message, type = 'ok') => {
    if (type === 'error' && modalStack.current.length) {
      const modalId = modalStack.current[modalStack.current.length - 1];
      setModalErrors((current) => ({ ...current, [modalId]: message }));
      return;
    }
    const id = ++seq.current;
    setItems((list) => [...list, { id, message, type }]);
    setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), type === 'error' ? 6500 : TOAST_DURATION_MS);
  }, []);

  useEffect(() => {
    const error = [...items].reverse().find((item) => item.type === 'error');
    if (!error || error.id === announcedError.current) return;
    announcedError.current = error.id;
    const notification = document.getElementById(`toast-${error.id}`);
    notification?.focus({ preventScroll: true });
    notification?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [items]);

  useEffect(() => {
    const syncFullscreenTarget = () => setFullscreenTarget(document.fullscreenElement);
    document.addEventListener('fullscreenchange', syncFullscreenTarget);
    syncFullscreenTarget();
    return () => document.removeEventListener('fullscreenchange', syncFullscreenTarget);
  }, []);

  const toastList = (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div
          key={t.id}
          id={`toast-${t.id}`}
          className={`toast toast-${t.type}`}
          role={t.type === 'error' ? 'alert' : undefined}
          aria-live={t.type === 'error' ? 'assertive' : undefined}
          tabIndex={t.type === 'error' ? -1 : undefined}
        >
          {t.message}
        </div>
      ))}
    </div>
  );

  return (
    <ModalErrorContext.Provider value={{ errors: modalErrors, registerModal, clearModalError }}>
      <ToastContext.Provider value={toast}>
        {children}
        {fullscreenTarget ? createPortal(toastList, fullscreenTarget) : toastList}
      </ToastContext.Provider>
    </ModalErrorContext.Provider>
  );
}
