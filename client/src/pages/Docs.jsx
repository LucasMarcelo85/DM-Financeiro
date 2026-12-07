import { Link, Navigate, useParams } from 'react-router-dom';
import { DOCS, docBySlug, docHref } from '../lib/docs.js';
import { DEMOS } from '../components/DocsDemos.jsx';
import DocsIllustration from '../components/DocsIllustration.jsx';
import { Brand } from '../components/Layout.jsx';
import Icon from '../components/Icon.jsx';

// Documentação pública das funções do sistema (/ajuda e /ajuda/:topic), com prévia interativa de exemplo.
export default function Docs() {
  const { topic } = useParams();
  const doc = topic ? docBySlug(topic) : null;
  if (topic && !doc) return <Navigate to="/ajuda" replace />;
  const Demo = doc ? DEMOS[doc.slug] : null;
  return (
    <div className="docs-shell">
      <header className="docs-top">
        <Link to="/ajuda" className="docs-brand"><Brand /></Link>
        <a href="/" className="btn btn-ghost btn-sm">Voltar ao sistema</a>
      </header>
      <div className="docs-body">
        <nav className="docs-nav" aria-label="Funções">
          {DOCS.map((d) => <Link key={d.slug} to={docHref(d.slug)} className={d.slug === doc?.slug ? 'is-active' : ''}><Icon name={d.icon} size={16} /> {d.title}</Link>)}
        </nav>
        <main className="docs-main">
          {!doc ? (
            <>
              <h1>Documentação</h1>
              <p className="muted">Escolha um menu para ver uma ilustração da tela, entender os campos principais e seguir o passo a passo.</p>
              <div className="docs-grid">
                {DOCS.map((d) => <Link key={d.slug} to={docHref(d.slug)} className="card docs-card"><strong><Icon name={d.icon} size={18} /> {d.title}</strong><span className="muted small">{d.summary}</span></Link>)}
              </div>
            </>
          ) : (
            <article className="docs-article">
              <h1>{doc.title}</h1>
              <p className="docs-lead">{doc.about}</p>
              <DocsIllustration title={doc.title} summary={doc.summary} guide={doc.guide} slug={doc.slug} />
              {Demo && <section className="card">
                <h2>Teste de exemplo</h2>
                <p className="muted small">Esta demonstração usa dados fictícios. Nada é salvo nem enviado.</p>
                <div className="dc"><Demo /></div>
              </section>}
              <section><h2>Como usar</h2><ol>{doc.steps.map((s) => <li key={s}>{s}</li>)}</ol></section>
              {doc.fieldHelp?.length > 0 && <section className="docs-fields">
                <h2>O que significa cada campo</h2>
                <dl>{doc.fieldHelp.map(([label, explanation]) => (
                  <div key={label}><dt>{label}</dt><dd>{explanation}</dd></div>
                ))}</dl>
              </section>}
              <section><h2>Limitações</h2><ul>{doc.limitsList.map((s) => <li key={s}>{s}</li>)}</ul></section>
              {doc.links?.length > 0 && <section className="docs-more">
                <h2>Saiba mais</h2>
                <ul>{doc.links.map((item) => (
                  <li key={item.href}>
                    {item.href.startsWith('/')
                      ? <Link to={item.href}>{item.label}</Link>
                      : <a href={item.href} target="_blank" rel="noopener noreferrer">{item.label}</a>}
                  </li>
                ))}</ul>
              </section>}
            </article>
          )}
        </main>
      </div>
    </div>
  );
}
