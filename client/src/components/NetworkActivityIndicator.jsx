import { useEffect, useState } from 'react';
import { getNetworkActivityCount } from '../api.js';

export default function NetworkActivityIndicator() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let delay;
    const update = (event) => {
      window.clearTimeout(delay);
      if (event.detail.count > 0) {
        delay = window.setTimeout(() => setVisible(true), 180);
      } else {
        setVisible(false);
      }
    };
    window.addEventListener('dm:network-activity', update);
    if (getNetworkActivityCount() > 0) update({ detail: { count: getNetworkActivityCount() } });
    return () => {
      window.clearTimeout(delay);
      window.removeEventListener('dm:network-activity', update);
    };
  }, []);

  if (!visible) return null;
  return (
    <div className="network-activity" role="status" aria-live="polite" aria-label="Processando sua solicitação">
      <span className="network-activity-track" aria-hidden="true"><span /></span>
      <span className="network-activity-spinner" aria-hidden="true" />
    </div>
  );
}
