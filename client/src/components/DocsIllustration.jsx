function wrapText(value, maxLength) {
  const words = String(value).split(/\s+/);
  const lines = [];
  let line = '';
  words.forEach((word) => {
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxLength && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  });
  if (line) lines.push(line);
  return lines;
}

export default function DocsIllustration({ title, summary, guide, slug }) {
  const titleId = `guide-title-${slug}`;
  const descriptionId = `guide-description-${slug}`;
  const menu = ['Início', 'Clientes', 'Cobranças', 'Pedidos'];

  return (
    <figure className="docs-illustration">
      <figcaption>
        <strong>Ilustração da tela</strong>
        <span>Exemplo visual com dados fictícios. Em telas estreitas, deslize para o lado; as explicações também aparecem abaixo.</span>
      </figcaption>
      <div className="docs-illustration-scroll">
        <svg viewBox="0 0 1200 620" role="img" aria-labelledby={`${titleId} ${descriptionId}`}>
          <title id={titleId}>{`Ilustração do menu ${title}`}</title>
          <desc id={descriptionId}>{summary}</desc>
          <defs>
            <marker id="guide-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#d97706" />
            </marker>
          </defs>
          <rect x="20" y="24" width="752" height="570" rx="14" fill="#fff" stroke="#d7dee8" strokeWidth="2" />
          <path d="M34 24h724a14 14 0 0 1 14 14v32H20V38a14 14 0 0 1 14-14z" fill="#14202e" />
          <circle cx="43" cy="45" r="5" fill="#f2a33a" />
          <text x="58" y="50" fill="#fff" fontSize="16" fontWeight="700">DM Gerenciador</text>
          <text x="612" y="49" fill="#dbe4ef" fontSize="12">Exemplo demonstrativo</text>
          <rect x="20" y="70" width="176" height="524" fill="#f5f7fa" />
          <text x="40" y="103" fill="#637083" fontSize="11" fontWeight="700">MENU</text>
          {menu.map((item, index) => {
            const y = 116 + index * 36;
            const active = item.toLowerCase() === title.toLowerCase();
            return (
              <g key={item}>
                {active && <rect x="30" y={y - 19} width="156" height="29" rx="7" fill="#ffedce" />}
                <circle cx="45" cy={y - 5} r="5" fill={active ? '#d97706' : '#9aa6b5'} />
                <text x="59" y={y - 1} fill={active ? '#14202e' : '#556273'} fontSize="12" fontWeight={active ? '700' : '500'}>{item}</text>
              </g>
            );
          })}
          <text x="220" y="107" fill="#14202e" fontSize="20" fontWeight="700">{title}</text>
          <text x="220" y="130" fill="#647184" fontSize="11">{wrapText(summary, 72)[0]}</text>

          {guide.map(([label, value], index) => {
            const y = 151 + index * 96;
            const noteLines = wrapText(guide[index][2], 39).slice(0, 3);
            const calloutY = 62 + index * 128;
            const fieldCenter = y + 34;
            const calloutCenter = calloutY + 50;
            return (
              <g key={`${label}-${index}`}>
                <rect x="218" y={y} width="530" height="72" rx="8" fill="#fbfcfe" stroke="#d7dee8" />
                <circle cx="239" cy={fieldCenter} r="13" fill="#f2a33a" />
                <text x="239" y={fieldCenter + 4} textAnchor="middle" fill="#14202e" fontSize="12" fontWeight="800">{index + 1}</text>
                <text x="262" y={y + 27} fill="#637083" fontSize="11">{label}</text>
                <text x="262" y={y + 49} fill="#14202e" fontSize="14" fontWeight="700">{wrapText(value, 49)[0]}</text>
                <path d={`M 810 ${calloutCenter} C 790 ${calloutCenter}, 790 ${fieldCenter}, 752 ${fieldCenter}`} fill="none" stroke="#d97706" strokeWidth="2.5" markerEnd="url(#guide-arrow)" />
                <rect x="810" y={calloutY} width="365" height="100" rx="10" fill="#fff" stroke="#f2a33a" strokeWidth="2" />
                <circle cx="836" cy={calloutY + 25} r="13" fill="#f2a33a" />
                <text x="836" y={calloutY + 29} textAnchor="middle" fill="#14202e" fontSize="12" fontWeight="800">{index + 1}</text>
                <text x="858" y={calloutY + 29} fill="#14202e" fontSize="14" fontWeight="700">{label}</text>
                <text x="858" y={calloutY + 51} fill="#526071" fontSize="12">
                  {noteLines.map((line, lineIndex) => <tspan key={lineIndex} x="858" dy={lineIndex === 0 ? 0 : 17}>{line}</tspan>)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <ol className="docs-illustration-key">
        {guide.map(([label, value, detail], index) => (
          <li key={`${label}-${index}`}>
            <span className="docs-illustration-number">{index + 1}</span>
            <div><strong>{label}: {value}</strong><span>{detail}</span></div>
          </li>
        ))}
      </ol>
    </figure>
  );
}
