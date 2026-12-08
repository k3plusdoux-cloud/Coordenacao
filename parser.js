/* Coordenação — interpretador das mensagens do chat.
   Transforma "Jader chegou 20 min atrasado" em um registro para a planilha.
   Funciona no navegador (window.CoordParser) e no Node (module.exports). */
(function (root) {
  'use strict';

  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // um token por palavra separada por espaço (mantém o alinhamento com o texto original)
  const words = s => norm(s).trim().split(/\s+/).map(x => x.replace(/[^a-z0-9]/g, ''));
  const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = fromIso(s); d.setDate(d.getDate() + n); return iso(d); };
  const br = s => s ? s.split('-').reverse().join('/') : '';

  /* ---------- pessoas ---------- */
  function buildIndex(nomes) {
    const people = nomes.filter(Boolean).map(n => ({ nome: n, parts: words(n).filter(p => p && !STOP.has(p)) }));
    const partCount = {};
    people.forEach(p => new Set(p.parts).forEach(x => { partCount[x] = (partCount[x] || 0) + 1; }));
    const firstCount = {};
    people.forEach(p => { firstCount[p.parts[0]] = (firstCount[p.parts[0]] || 0) + 1; });
    return { people, partCount, firstCount };
  }

  function findPeople(text, idx) {
    const w = words(text);
    const found = [];
    const used = new Set();
    const add = (p, i, n = 1) => { if (!found.includes(p)) found.push(p); for (let k = 0; k < n; k++) used.add(i + k); };
    for (let i = 0; i < w.length; i++) {
      const t = w[i];
      if (t.length < 3 || STOP.has(t)) continue;
      // 1) primeiro nome
      let c = idx.people.filter(p => p.parts[0] === t);
      if (c.length > 1 && w[i + 1]) {
        const c2 = c.filter(p => p.parts.includes(w[i + 1]));
        if (c2.length === 1) { add(c2[0], i, 2); continue; }
      }
      if (c.length === 1) {
        let n = 1; // consome sobrenomes digitados em seguida
        while (w[i + n] && (c[0].parts.includes(w[i + n]) || STOP.has(w[i + n]))) n++;
        add(c[0], i, n); i += n - 1; continue;
      }
      if (c.length > 1) { found.push({ ambiguo: c.map(p => p.nome), termo: t }); continue; }
      // 2) começo do primeiro nome (ex.: "kat", "heug") — só se for único
      if (t.length >= 3) {
        c = idx.people.filter(p => p.parts[0].startsWith(t));
        if (c.length === 1) { add(c[0], i); continue; }
      }
      // 3) sobrenome que só uma pessoa do time tem
      if (t.length >= 4 && idx.partCount[t] === 1) {
        c = idx.people.filter(p => p.parts.includes(t) && p.parts[0] !== t);
        if (c.length === 1) { add(c[0], i); continue; }
      }
    }
    return { pessoas: found.filter(f => f.nome).map(f => f.nome), ambiguos: found.filter(f => f.ambiguo), usados: used, palavras: w };
  }

  /* ---------- datas e horas ---------- */
  const DIAS = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };

  function inferYear(d, m, hoje) {
    const y = fromIso(hoje).getFullYear();
    let c = iso(new Date(y, m - 1, d));
    if (c < addDays(hoje, -60)) c = iso(new Date(y + 1, m - 1, d));
    return c;
  }

  function findDates(text, hoje) {
    const t = norm(text);
    const out = [];
    const push = (pos, v) => out.push({ pos, v });
    let m;
    const reFull = /\b(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?\b/g;
    while ((m = reFull.exec(t))) {
      const d = +m[1], mo = +m[2];
      if (d < 1 || d > 31 || mo < 1 || mo > 12) continue;
      let v;
      if (m[3]) { let y = +m[3]; if (y < 100) y += 2000; v = iso(new Date(y, mo - 1, d)); }
      else v = inferYear(d, mo, hoje);
      push(m.index, v);
    }
    const reDia = /\bdia (\d{1,2})\b(?![\/\-.]\d)/g;
    while ((m = reDia.exec(t))) {
      const d = +m[1]; const h = fromIso(hoje);
      if (d < 1 || d > 31) continue;
      let c = new Date(h.getFullYear(), h.getMonth(), d);
      if (iso(c) < hoje) c = new Date(h.getFullYear(), h.getMonth() + 1, d);
      push(m.index, iso(c));
    }
    const reRel = /\b(depois de amanha|amanha|hoje|ontem|anteontem)\b/g;
    while ((m = reRel.exec(t))) {
      const k = m[1];
      push(m.index, addDays(hoje, k === 'hoje' ? 0 : k === 'amanha' ? 1 : k === 'ontem' ? -1 : k === 'anteontem' ? -2 : 2));
    }
    const reSem = /\b(proxima |proximo |na |no |nessa |nesta |essa |esta )?(domingo|segunda|terca|quarta|quinta|sexta|sabado)(-feira| feira)?( que vem| passada| passado)?\b/g;
    while ((m = reSem.exec(t))) {
      const alvo = DIAS[m[2]]; const atual = fromIso(hoje).getDay();
      let diff = (alvo - atual + 7) % 7;
      if (m[4] && /passad/.test(m[4])) diff = diff === 0 ? -7 : diff - 7;
      else if (diff === 0 || /proxim|que vem/.test((m[1] || '') + (m[4] || ''))) diff = diff === 0 ? 7 : diff;
      push(m.index, addDays(hoje, diff));
    }
    return out.sort((a, b) => a.pos - b.pos).map(x => x.v);
  }

  function findHours(text) {
    const t = norm(text);
    let m = t.match(/([+-])?\s*(\d{1,2})\s*(?:h|:|hrs?|horas?)\s*(\d{1,2})?(?:\s*min)?\b/);
    if (m) return { valor: `${+m[2]}:${pad(+(m[3] || 0))}`, sinal: m[1] || '' };
    m = t.match(/([+-])?\s*(\d{1,3})\s*(?:min|minutos)\b/);
    if (m) { const tot = +m[2]; return { valor: `${Math.floor(tot / 60)}:${pad(tot % 60)}`, sinal: m[1] || '' }; }
    return null;
  }

  /* ---------- classificação ---------- */
  const has = (t, re) => re.test(t);

  function tipoObservacao(t) {
    if (has(t, /advertencia escrita|advertencia por escrito/)) return 'Advertência escrita';
    if (has(t, /advert/)) return 'Advertência verbal';
    if (has(t, /suspens|suspend/)) return 'Suspensão';
    if (has(t, /feedback/) && has(t, /positiv|bom|boa|elogi|parab/)) return 'Feedback positivo';
    if (has(t, /feedback|corrigi|orientei|chamei atencao|conversei sobre/)) return 'Feedback de correção';
    if (has(t, /atras|chegou tarde|chegou \d|nao bateu ponto/)) return 'Atraso';
    if (has(t, /elogi|parab|mandou bem|excelente|otim|destaque|bom trabalho|muito bem|top\b/)) return 'Elogio';
    if (has(t, /entreg|concluiu|finalizou|bateu (a )?meta|terminou/)) return 'Entrega';
    if (has(t, /falt/)) return 'Falta';
    return 'Outro';
  }

  function assunto(t) {
    if (has(t, /atras|pontual|horario|ponto/)) return 'Pontualidade';
    if (has(t, /folga|escala|dsr|troca/)) return 'Escala e folgas';
    if (has(t, /epi|seguranca|acidente/)) return 'Segurança';
    if (has(t, /erro|diverg|qualidade|avaria/)) return 'Qualidade';
    if (has(t, /produtiv|meta|ritmo|contagem|inventario/)) return 'Produtividade';
    if (has(t, /celular|postura|comportamento|respeito|conversa paralela/)) return 'Comportamento';
    return 'Geral';
  }

  function limparTexto(original, achados) {
    // remove o nome do começo da frase e conectores ("Jader, ...", "cobrei o Jader de ...")
    const toks = original.trim().split(/\s+/);
    const w = toks.map(x => norm(x).replace(/[^a-z0-9]/g, ''));
    let i = 0;
    while (i < toks.length && (achados.usados.has(i) || STOP.has(w[i]) || /^(o|a|pro|pra|para|com|cobrei|cobrar|cobrado|cobrada|alinhado|alinhada|alinhei|alinhamos|combinado|combinamos)$/.test(w[i]) || w[i] === '')) i++;
    let s = toks.slice(i).join(' ').replace(/^[,:;\-–\s]+/, '');
    if (!s) s = original.trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function parse(text, ctx) {
    const hoje = ctx.hoje;
    const idx = ctx._idx || buildIndex(ctx.nomes || []);
    const t = norm(text).trim();
    if (ehListaDiaristas(text)) return { kind: 'diaristas', texto: text, lista: parseDiaristas(text, hoje) };
    if (/^(atribuicoes|atribuicao|atribuir|distribuir|organizar o time|organizacao)\b/.test(t)) return { kind: 'query', q: { tipo: 'atribuicoes' }, texto: text, pessoas: [], datas: [] };
    // e-mail: "manda um e-mail para fulano@x.com: texto"
    if (/^(manda|mande|mandar|envia|envie|enviar|escreve|escreva)\s+(um\s+)?e-?mail\b/.test(t)) {
      const emails = String(text).match(/[^@\s,;:]+@[^@\s,;:]+\.[^@\s,;:]+/g) || [];
      let corpo = String(text).replace(/^\s*\S+\s+(um\s+)?e-?mail\s*/i, '').replace(/[^@\s,;:]+@[^@\s,;:]+\.[^@\s,;:]+/g, '').replace(/^\s*(para|pra|pro)\s*/i, '').replace(/^[\s:,-]+/, '').trim();
      const sobre = corpo.match(/^sobre\s+(.{3,60}?)(?:[:.\n]|$)/i);
      return { kind: 'email', texto: text, email: { para: emails.join(', '), assunto: sobre ? sobre[1].trim() : '', corpo: sobre ? corpo.slice(sobre[0].length).trim() : corpo } };
    }
    // lembrete: "me lembra amanhã às 8h de cobrar o Jader"
    if (/\b(me lembra|me lembre|lembrete|lembrar|me avisa|me avise|notifica|notificacao|alarme)\b/.test(t)) {
      const datas = findDates(text, hoje);
      const h = t.match(/\b(?:as|a)?\s*(\d{1,2})\s*(?:h|:)\s*(\d{2})?\b/);
      const hora = h && +h[1] < 24 ? `${pad(+h[1])}:${pad(+(h[2] || 0))}` : '';
      // tira as palavras de comando, data e hora, mantendo o resto do texto
      const FORA = new Set(['me', 'lembra', 'lembre', 'lembrete', 'lembrar', 'avisa', 'avise', 'notifica', 'notificacao', 'notificar', 'alarme', 'coloca', 'cria', 'criar', 'poe', 'aqui', 'salva', 'salvar', 'hoje', 'amanha', 'ontem', 'as', 'a', 'pra', 'para', 'mim', 'e', 'um', 'uma', 'depois', 'de', 'proxima', 'proximo', 'na', 'no', 'dia', 'domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'feira', 'que', 'vem']);
      const toks = String(text).trim().split(/\s+/);
      let ini = 0;
      while (ini < toks.length) {
        const w = norm(toks[ini]).replace(/[^a-z0-9:\/]/g, '');
        if (FORA.has(w) || /^\d{1,2}(h|:)?\d{0,2}h?$/.test(w) || /^\d{1,2}\/\d{1,2}(\/\d{2,4})?$/.test(w) || /^\d{1,2}:\d{2}$/.test(w) || /^-?feira$/.test(w) || !w) ini++; else break;
      }
      let titulo = toks.slice(ini).filter(x => !/^(às|as)$/i.test(x) && !/^\d{1,2}(h|:\d{2})h?$/i.test(x)).join(' ').replace(/\s+/g, ' ').trim();
      if (titulo.split(' ').every(w => FORA.has(norm(w).replace(/[^a-z]/g, '')))) titulo = '';
      return { kind: 'lembrete', texto: text, lembrete: { titulo, data: datas[0] || '', hora } };
    }
    const achados = findPeople(text, idx);
    const pessoas = achados.pessoas;
    const datas = findDates(text, hoje);
    const res = { texto: text, pessoas, ambiguos: achados.ambiguos, datas };

    /* saiu/voltou da conta: muda o status na Equipe (continua no time, mas sai de contagens e reportes) */
    if (/nao faz mais parte|mudou de turno|trocou de turno|foi pra outro turno|foi para outro turno|saiu do (meu )?time|fora da conta|nao (conta|contar|contabiliza)\b.{0,40}(conta|reporte|calculo)|tira(r)?\b.{0,30}\bda conta|transferid[oa]/.test(t))
      return { ...res, kind: 'status', status: 'Fora da conta', data: datas[0] || hoje };
    if (/voltou (pro|para o|ao) (meu )?time|volta(r)? a contar|conta(r)? (ele|ela|com ele|com ela) de novo|volta(r)? pra conta|volta(r)? para a conta/.test(t))
      return { ...res, kind: 'status', status: 'Ativo', data: datas[0] || hoje };

    /* consultas */
    if (/^(ajuda|help|\?|comandos)$/.test(t)) return { ...res, kind: 'query', q: { tipo: 'ajuda' } };
    if (/^(resumo|painel|bom dia|status)\b/.test(t)) return { ...res, kind: 'query', q: { tipo: 'resumo' } };
    if (/^(reporte|relatorio|absenteismo|controle de absenteismo)\b/.test(t)) return { ...res, kind: 'query', q: { tipo: 'reporte', data: datas[0] || hoje } };
    if (/^(cobrancas|pendencias|pendentes|cobrancas abertas)\b/.test(t)) return { ...res, kind: 'query', q: { tipo: 'cobrancas' } };
    if (/^quem\b|de folga\?|\bescala (de |do |da )?(hoje|amanha|dia|\d)|^escala\b|^folgas?\b.*\?$/.test(t)) {
      return { ...res, kind: 'query', q: { tipo: 'escala', data: datas[0] || hoje, fim: datas[1] || null } };
    }
    const soNome = pessoas.length === 1 && achados.palavras.every((x, i) => achados.usados.has(i) || STOP.has(x) || !x);
    if (soNome) return { ...res, kind: 'query', q: { tipo: 'pessoa', nome: pessoas[0] } };

    const textoLimpo = limparTexto(text, achados);
    const timeTodo = /\b(time todo|todo o time|equipe toda|toda a equipe|todos|geral)\b/.test(t);
    let tab, base = {}, porPessoa = true;

    const disciplinar = has(t, /advert|suspens|suspend|feedback|elogi|parab/);
    if (!disciplinar && (has(t, /banco de horas|\bbh\b|hora extra|horas extras|compens|\bextra\b/) || (/^[+-]\s*\d/.test(t.replace(/^[a-z\s,]+/, '')) && findHours(text)))) {
      tab = 'Banco de Horas';
      const h = findHours(text);
      const debito = h && h.sinal === '-' || has(t, /compens|debito|saiu (mais )?cedo|folgou|descont/);
      base = { 'Data': datas[0] || hoje, 'Tipo': debito ? 'Débito' : 'Crédito', 'Horas (h:mm)': h ? h.valor : '', 'Motivo': textoLimpo, 'Aprovado por': 'Álex' };
    } else if (!disciplinar && has(t, /\b(veio hoje|veio trabalhar|veio sim|compareceu|esta presente|estava presente|presente hoje|trabalhou hoje|veio)[.!]?$|\bpresentes?[.!]?$|^presentes?\b/) && !has(t, /\bnao (veio|compareceu|trabalhou|esta)|falt|ausen|atras|atestado|folga|ferias/)) {
      tab = 'Ajustes Presença';
      base = { 'Data': datas[0] && datas[0] <= hoje ? datas[0] : hoje, 'Código': 'P', 'Motivo': textoLimpo || 'Presente', 'Origem': 'Chat' };
    } else if (!disciplinar && has(t, /folga|troca|ferias|atestado|faltou|falta(?! de )\b|faltar|ausente|ausencia|licenca|afastad|\binss\b|viagem|nao veio|nao compareceu/)) {
      tab = 'Folgas';
      const tipo = has(t, /troca/) ? 'Troca de folga' : has(t, /ferias/) ? 'Férias' : has(t, /\binss\b/) ? 'INSS' : has(t, /viagem/) ? 'Viagem a trabalho' : has(t, /licenca|afastad/) ? 'Licença' : has(t, /atestado/) ? 'Atestado'
        : has(t, /falt|ausen|nao veio|nao compareceu/) ? (has(t, /justific|avisou|abonad/) && !has(t, /injustific|sem avisar|nao avisou/) ? 'Falta justificada' : 'Falta injustificada') : 'Folga alinhada';
      base = { 'Data início': datas[0] || hoje, 'Data fim': datas[1] && datas[1] > (datas[0] || hoje) ? datas[1] : '', 'Tipo': tipo, 'Aprovado por': 'Álex', 'Observação': textoLimpo };
    } else if (!disciplinar && has(t, /cobr|prazo|\bate (o )?(dia|amanha|hoje|segunda|terca|quarta|quinta|sexta|sabado|domingo|\d)|tem que|precisa|pendente|entregar/)) {
      tab = 'Cobranças';
      base = { 'Data': hoje, 'O que foi cobrado': textoLimpo, 'Prazo': datas.find(d => d >= hoje) || '', 'Status': 'Aberta' };
    } else if (!disciplinar && has(t, /alinh|combinamos|combinado|acordamos|acertamos|ficou acertado|reuniao|1:1|one on one/)) {
      tab = 'Alinhamentos'; porPessoa = false;
      base = { 'Data': hoje, 'Assunto': assunto(t), 'O que ficou combinado': textoLimpo, 'Prazo': datas.find(d => d > hoje) || '', 'Status': 'Aberto' };
    } else {
      tab = 'Observações';
      base = { 'Data': datas[0] && datas[0] <= hoje ? datas[0] : hoje, 'Tipo': tipoObservacao(t), 'Fato (o que aconteceu)': textoLimpo, 'Ação tomada': '', 'Alinhado com RH?': 'Não' };
    }

    // sem nome: observação e cobrança viram anotação geral (não trava perguntando); o resto precisa de pessoa
    // (atraso, falta, elogio, advertência… são sobre alguém: continua perguntando)
    if (!pessoas.length && ((tab === 'Observações' && base.Tipo === 'Outro') || tab === 'Cobranças')) {
      return { ...res, kind: 'records', tab, pessoas: [], geral: true, records: [{ tab, data: { ...base, 'Colaborador': GERAL } }] };
    }
    if (!pessoas.length && !(tab === 'Alinhamentos' && timeTodo)) return { ...res, kind: 'needPerson', tab, base, porPessoa };

    let records;
    if (porPessoa) {
      const campo = 'Colaborador';
      records = pessoas.map(p => ({ tab, data: { ...base, [campo]: p } }));
    } else {
      const quem = timeTodo && !pessoas.length ? 'Time todo' : pessoas.join(', ');
      records = [{ tab, data: { ...base, 'Com quem': quem, 'Responsável': pessoas.length === 1 ? pessoas[0] : quem } }];
    }
    return { ...res, kind: 'records', tab, records };
  }

  /* ---------- lista de diaristas (texto do WhatsApp da agência) ---------- */
  const MIN = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  const titulo = s => String(s).trim().toLowerCase().split(/\s+/).map((w, i) => i > 0 && MIN.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  function ehListaDiaristas(text) {
    const t = norm(text);
    return /lista de confirmados/.test(t) || (t.match(/cpf\s*:/g) || []).length >= 1 && /horario\s*:/.test(t);
  }
  function parseDiaristas(text, hoje) {
    const linhas = String(text).split(/\r?\n/);
    let data = '', local = '', cliente = '', horario = '', atrib = '';
    const itens = [];
    let atual = null;
    for (const bruta of linhas) {
      const l = bruta.trim(); if (!l) continue;
      const n = norm(l);
      let m;
      if ((m = n.match(/^data\s*:\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) { let y = +m[3]; if (y < 100) y += 2000; data = iso(new Date(y, +m[2] - 1, +m[1])); continue; }
      if ((m = l.match(/^local\s*:\s*(.+)$/i))) { local = titulo(m[1]).replace(/\bKn\b/, 'KN'); continue; }
      if ((m = l.match(/^cliente\s*:\s*(.+)$/i))) { cliente = m[1].trim(); continue; }
      if ((m = n.match(/^horario\s*:\s*(\d{1,2})[:h](\d{2})\s*(?:-|a|as|ate)\s*(\d{1,2})[:h](\d{2})\s*(?:\/\s*(.+))?$/))) {
        horario = `${pad(+m[1])}:${m[2]} às ${pad(+m[3])}:${m[4]}`;
        const orig = l.split('/').slice(1).join('/').trim();
        atrib = orig ? titulo(orig) : '';
        continue;
      }
      if ((m = l.match(/^(?:✅|☑️|✔️|\*)?\s*\d{1,3}\s*[-–.)]\s*(.+)$/u)) && !/cpf|e-?mail|nascimento/i.test(l)) {
        atual = { nome: titulo(m[1].replace(/[*✅]/g, '')), cpf: '', horario, atribuicao: atrib };
        itens.push(atual); continue;
      }
      if ((m = l.match(/cpf\s*:\s*([\d.\-\s]+)/i)) && atual) {
        const dig = m[1].replace(/\D/g, '');
        atual.cpf = dig.length === 11 ? `${dig.slice(0, 3)}.${dig.slice(3, 6)}.${dig.slice(6, 9)}-${dig.slice(9)}` : m[1].trim();
      }
    }
    return { data: data || hoje, local, cliente, itens };
  }

  const GERAL = 'Geral (sem pessoa)';
  function completarComPessoa(parsed, nome) {
    const r = parsed.porPessoa === false
      ? { tab: parsed.tab, data: { ...parsed.base, 'Com quem': nome, 'Responsável': nome } }
      : { tab: parsed.tab, data: { ...parsed.base, 'Colaborador': nome } };
    return { ...parsed, kind: 'records', pessoas: [nome], records: [r] };
  }

  const api = { GERAL, parse, parseDiaristas, ehListaDiaristas, titulo, buildIndex, findPeople, findDates, findHours, completarComPessoa, norm, br, iso, fromIso, addDays };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CoordParser = api;
})(typeof self !== 'undefined' ? self : this);
