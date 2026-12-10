function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function offsetDate(date, offset) {
  const result = new Date(date);
  result.setDate(result.getDate() + offset);
  return result;
}

function nthWeekday(year, month, weekday, occurrence) {
  const first = new Date(year, month, 1);
  const offset = (weekday - first.getDay() + 7) % 7;
  return new Date(year, month, 1 + offset + (occurrence - 1) * 7);
}

export function createMarketingObservances(year) {
  const byDay = new Map();
  const add = (date, name, category, description, opportunity) => {
    const key = dateKey(date);
    byDay.set(key, [...(byDay.get(key) || []), { name, category, description, opportunity }]);
  };
  const fixedDates = [
    [0, 1, 'Confraternização Universal', 'Feriado nacional', 'Início do ano e período de férias.', 'Apresente novidades, metas e mensagens de boas-vindas ao novo ano.'],
    [3, 21, 'Tiradentes', 'Feriado nacional', 'Feriado nacional em homenagem a Tiradentes.', 'Planeje uma comunicação leve ou informe horários especiais de atendimento.'],
    [4, 1, 'Dia do Trabalho', 'Feriado nacional', 'Feriado nacional dedicado aos trabalhadores.', 'Valorize sua equipe e prepare avisos sobre o funcionamento da empresa.'],
    [8, 7, 'Independência do Brasil', 'Feriado nacional', 'Feriado nacional da Independência do Brasil.', 'Considere campanhas temáticas e horários de atendimento.'],
    [9, 12, 'Nossa Senhora Aparecida', 'Feriado nacional', 'Feriado nacional e Dia das Crianças.', 'Prepare uma campanha infantil e divulgue horários especiais.'],
    [9, 12, 'Dia das Crianças', 'Data sazonal', 'Data comemorativa voltada ao público infantil e às famílias.', 'Prepare uma comunicação adequada ao público e divulgue condições e prazos com clareza.'],
    [9, 15, 'Dia do Professor', 'Oportunidade', 'Data para reconhecer educadores e profissionais de ensino.', 'Crie uma homenagem ou uma oferta voltada a professores.'],
    [10, 2, 'Finados', 'Feriado nacional', 'Feriado nacional de memória e reflexão.', 'Prefira uma comunicação respeitosa e evite campanhas promocionais invasivas.'],
    [10, 15, 'Proclamação da República', 'Feriado nacional', 'Feriado nacional da Proclamação da República.', 'Informe alterações no atendimento e programe conteúdos com antecedência.'],
    [10, 20, 'Dia da Consciência Negra', 'Feriado nacional', 'Feriado nacional de valorização da cultura e da história negra.', 'Planeje uma comunicação respeitosa, representativa e ligada a ações reais.'],
    [11, 25, 'Natal', 'Feriado nacional', 'Feriado nacional e período de celebrações.', 'Organize ofertas, prazos de entrega e mensagens de fim de ano com antecedência.'],
    [2, 8, 'Dia Internacional da Mulher', 'Oportunidade', 'Data de reconhecimento dos direitos e das conquistas das mulheres.', 'Dê destaque a iniciativas concretas e evite mensagens estereotipadas.'],
    [2, 15, 'Dia do Consumidor', 'Oportunidade', 'Data ligada aos direitos e à experiência de quem compra.', 'Divulgue benefícios, condições claras e canais de atendimento.'],
    [5, 5, 'Dia Mundial do Meio Ambiente', 'Oportunidade', 'Data para refletir sobre cuidado ambiental e sustentabilidade.', 'Compartilhe práticas verificáveis da empresa e evite alegações sem comprovação.'],
    [8, 15, 'Dia do Cliente', 'Oportunidade', 'Data para agradecer e fortalecer o relacionamento com clientes.', 'Prepare agradecimentos, benefícios e ações de fidelização.'],
  ];

  fixedDates.forEach(([month, day, name, category, description, opportunity]) => {
    add(new Date(year, month, day), name, category, description, opportunity);
  });

  const easter = easterSunday(year);
  add(offsetDate(easter, -47), 'Carnaval', 'Data sazonal', 'Período de festas e mudanças no funcionamento de muitas cidades.', 'Avise sobre horários, entregas e campanhas sazonais.');
  add(offsetDate(easter, -2), 'Sexta-feira Santa', 'Data religiosa', 'Data religiosa que pode ser feriado conforme a localidade.', 'Considere o contexto local e ajuste a comunicação da empresa.');
  add(easter, 'Páscoa', 'Data sazonal', 'Celebração tradicional e oportunidade de campanhas sazonais.', 'Planeje ofertas e conteúdos temáticos com antecedência.');
  add(offsetDate(easter, 60), 'Corpus Christi', 'Data religiosa', 'Data religiosa que pode ser feriado municipal conforme a localidade.', 'Confira as regras locais e informe alterações no atendimento.');
  add(nthWeekday(year, 4, 0, 2), 'Dia das Mães', 'Data sazonal', 'Uma das datas mais importantes para presentes e homenagens.', 'Prepare sugestões de presentes, prazos e conteúdos de homenagem.');
  add(new Date(year, 5, 12), 'Dia dos Namorados', 'Data sazonal', 'Data comemorativa popular no Brasil.', 'Divulgue ideias para presentear e ofertas com condições transparentes.');
  add(nthWeekday(year, 7, 0, 2), 'Dia dos Pais', 'Data sazonal', 'Data comemorativa celebrada no segundo domingo de agosto.', 'Prepare kits, sugestões de presentes e prazos de entrega.');
  add(nthWeekday(year, 10, 5, 4), 'Black Friday', 'Data sazonal', 'Período de ofertas e grande volume de compras.', 'Planeje estoque, preços, regras da oferta e atendimento antes da campanha.');
  add(offsetDate(nthWeekday(year, 10, 5, 4), 3), 'Cyber Monday', 'Data sazonal', 'Data de ofertas online após a Black Friday.', 'Estenda campanhas digitais com condições e disponibilidade claras.');

  return byDay;
}

export function marketingDateKey(date) {
  return dateKey(date);
}
