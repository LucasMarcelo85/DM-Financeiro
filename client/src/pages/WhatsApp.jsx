import HelpNote from '../components/HelpNote.jsx';
import InstanceManager from '../components/InstanceManager.jsx';

export default function WhatsApp() {
  return (
    <>
      <header className="page-head">
        <h1>WhatsApp</h1>
        <HelpNote topic="whatsapp" compact />
      </header>
      <InstanceManager purpose="envio" />
    </>
  );
}
