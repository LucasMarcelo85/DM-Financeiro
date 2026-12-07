import { docBySlug, docHref } from '../lib/docs.js';

// Texto curto no topo de cada menu e link para a documentação completa.
export default function HelpNote({ topic }) {
  const doc = docBySlug(topic);
  if (!doc) return null;
  return (
    <p className="muted help-note">
      {doc.summary} <a href={docHref(topic)} target="_blank" rel="noopener noreferrer">Saiba mais</a>
    </p>
  );
}
