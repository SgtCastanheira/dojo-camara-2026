// Dojô — estudo guiado: quando a pessoa erra, NÃO entrega a resposta de cara. Mostra por que a marcada não serve (só quando
// isso não revela a certa), uma dica e a fonte para ler (artigo da lei ou lição do app). O gabarito só aparece se ela
// acertar ou pedir. Fonte: DOJO/estudo-guiado/guia.js (instalar.mjs grava como guia-<hash>.js).
const ARQUIVO_DADOS = './guia-dados-5B2201CC.json';
const MARCA = '\u2063g:'; // texto que o componente Angular escreve no <p>; o observador troca pelo painel

// ---------------------------------------------------------------- questões de concurso
export function eConcurso(q) { return !!(q && (q.src || /^\((Selecon|Unochapec)/.test(q.p || ''))); }
export function rotulo(q) { return [q && q.materiaNome, eConcurso(q) ? '📝 Questão de concurso' : ''].filter(Boolean).join(' · '); }
// rodada sorteada: pelo menos metade de questões de concurso (quando houver), mantendo a ordem das faixas
export function mistura(lista, limite, embaralhar) {
  const reais = embaralhar(lista.filter(eConcurso)), resto = embaralhar(lista.filter((q) => !eConcurso(q)));
  const nr = Math.min(reais.length, Math.ceil(limite / 2));
  let r = reais.slice(0, nr).concat(resto.slice(0, limite - nr));
  if (r.length < limite) r = r.concat(reais.slice(nr, nr + limite - r.length));
  return r.sort((a, b) => a.n - b.n);
}

// ---------------------------------------------------------------- ligação com os componentes
let seq = 0;
const registro = new Map();
const porResultado = new WeakMap();
function registrar(entrada) { const id = String(++seq); entrada.id = id; registro.set(id, entrada); return entrada; }

export function quiz(cmp) {
  const q = cmp.q(); if (!q) return '';
  const sig = [cmp.escolha(), cmp.tentadas().join('.'), cmp.revelado()].join('|');
  let e = cmp.__guia;
  if (!e || e.q !== q || e.sig !== sig) e = cmp.__guia = registrar({ tipo: 'quiz', cmp, q, sig, escolha: cmp.escolha(), tentadas: cmp.tentadas().slice(), revelado: cmp.revelado(), letras: cmp.letras });
  return MARCA + e.id;
}
export function resultado(q, resposta) {
  if (!q) return '';
  let e = porResultado.get(q);
  if (!e || e.escolha !== resposta) { e = registrar({ tipo: 'resultado', q, escolha: resposta, revelado: false }); porResultado.set(q, e); }
  return MARCA + e.id;
}

// ---------------------------------------------------------------- dados (artigos e lições), carregados quando preciso
let promessa = null;
function carregar() {
  if (!promessa) promessa = fetch(new URL(ARQUIVO_DADOS, import.meta.url)).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).catch((e) => { promessa = null; throw e; });
  return promessa;
}
const normaliza = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
export function chaveQuestao(p, o) {
  const s = normaliza(p) + '|' + o.map(normaliza).sort().join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36) + '-' + s.length.toString(36);
}

// ---------------------------------------------------------------- a justificativa da alternativa marcada pode aparecer antes?
const fichas = (s) => normaliza(s).split(/[^a-z0-9]+/).filter((w) => /^\d+$/.test(w) || w.length > 3).map((w) => (w.length > 6 ? w.slice(0, 6) : w));
export function entregaResposta(q, k) {
  const j = q.j && q.j[k];
  if (!j) return true;
  const n = normaliza(j);
  if (/\be nao\b|\be sim\b|\bmas sim\b|\bcorret[oa]s?\b|\bnao [^.;]{1,60}, (e )?sim\b|\bo certo\b/.test(n)) return true;
  const certa = normaliza(q.o[q.c]);
  if (certa.length > 3 && n.includes(certa)) return true;
  const fm = fichas(q.o[k]), fc = fichas(q.o[q.c]);
  // marcada quase igual à certa (mesmas palavras em outra ordem, um detalhe trocado): explicar a diferença entrega a resposta
  const comuns = new Set(fc.filter((t) => fm.includes(t))).size, juntas = new Set(fc.concat(fm)).size;
  if (juntas && comuns / juntas >= 0.6) return true;
  // repete um par de palavras da certa que a marcada não tem
  const pares = (a) => a.slice(1).map((t, i) => a[i] + ' ' + t);
  const naJ = fichas(j), paresJ = new Set(pares(naJ)), paresMarcada = new Set(pares(fm));
  if (pares(fc).some((x) => paresJ.has(x) && !paresMarcada.has(x))) return true;
  const conhecidas = new Set(fichas(q.p + ' ' + q.o[k]));
  const noJ = new Set(naJ);
  return fc.some((t) => !conhecidas.has(t) && noJ.has(t));
}

// ---------------------------------------------------------------- interface
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const letra = (e, i) => (e.q.o.length === 2 ? (e.q.o[i] === 'Certo' ? 'C' : 'E') : (e.letras || ['A', 'B', 'C', 'D', 'E'])[i]);

function estilo() {
  if (document.getElementById('guia-css')) return;
  const st = document.createElement('style'); st.id = 'guia-css';
  st.textContent = [
    'p.guia-marca{display:none!important}',
    '.guia{margin-top:6px;color:var(--texto,#3a332b);font-size:.98rem;line-height:1.5;text-align:left}',
    '.guia p{margin:8px 0;white-space:pre-line}',
    '.guia strong{color:var(--tinta,#1c1814)}',
    '.guia details{background:var(--cartao,#fffdf8);border:1px solid var(--linha,#e3d9c7);border-radius:10px;margin:10px 0;overflow:hidden}',
    '.guia summary{cursor:pointer;padding:10px 12px;font-weight:700;color:var(--tinta,#1c1814)}',
    '.guia .guia-texto{padding:2px 14px 12px;max-height:340px;overflow:auto;border-top:1px solid var(--linha,#e3d9c7)}',
    '.guia .guia-texto p{margin:7px 0}.guia .guia-texto ul{margin:6px 0;padding-left:20px}.guia .guia-texto li{margin:5px 0}',
    '.guia a{color:var(--shu,#b5372a)}',
    '.guia .guia-acoes{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:10px 0 4px}',
    '.guia .guia-acoes .botao{cursor:pointer}',
    '.guia .guia-suave{color:var(--suave,#6e6457);font-size:.9rem}',
    '.guia .guia-gabarito{background:var(--verde-fundo,#e5f1e7);border:1px solid var(--verde,#2f7a4a);border-radius:10px;padding:2px 12px;margin:10px 0}',
    '@media (max-width:520px){.guia .guia-texto{max-height:300px}}',
  ].join('\n');
  document.head.appendChild(st);
}

function dicaPadrao(e, g) {
  const m = (g && g.m) || e.q.materiaId || e.q.area || '';
  if (m === 'raciocinio') return 'Refaça a conta (ou monte a tabela-verdade) passo a passo antes de olhar as alternativas de novo.';
  if (m === 'portugues') return 'Volte ao trecho do enunciado e teste a sua alternativa dentro da frase: o sentido se mantém?';
  if (g && g.r) return 'Leia o artigo abaixo e compare palavra por palavra com a sua alternativa. A pegadinha costuma estar no prazo, no quórum, em quem tem a competência ou na exceção.';
  if (g && g.l) return 'Releia o trecho da lição abaixo e procure o conceito que o enunciado descreve.';
  return 'Releia o enunciado marcando o que ele pede e elimine as alternativas que não atendem a todos os pontos.';
}

const nomeArtigo = (lei, a) => lei === 'pccv'
  ? ({ cab: 'cabeçalho da LC nº 609/2026', art1: 'art. 1º da LC nº 609/2026', art2: 'art. 2º da LC nº 609/2026', art3: 'art. 3º da LC nº 609/2026', art6A: 'art. 6º-A', art5: 'art. 5º da LC nº 609/2026', anexoIII: 'Anexo III', anexoIV: 'Anexo IV' }[a] || a.replace('§', '§ ') + (Number(a.slice(1)) < 10 ? 'º' : '') + ' do art. 4º')
  : 'art. ' + a + (/^\d+$/.test(a) && Number(a) < 10 ? 'º' : '');

function fontes(d, g, abrirPrimeira) {
  if (!g || (!g.r && !g.l)) return '';
  let h = '';
  (g.r || []).forEach(([lei, a], i) => {
    const L = d.leis[lei]; if (!L || !L.arts[a]) return;
    const link = L.url && /^\d/.test(a) ? '<p><a href="' + L.url + '#art' + a.toLowerCase() + '" target="_blank" rel="noopener">Abrir o texto oficial no Planalto</a></p>' : '';
    h += '<details' + (abrirPrimeira && i === 0 ? ' open' : '') + '><summary>📖 ' + (abrirPrimeira ? 'Leia: ' : '') + esc(L.nome) + ' — ' + esc(nomeArtigo(lei, a)) + '</summary><div class="guia-texto">' + L.arts[a].map((p) => '<p>' + esc(p) + '</p>').join('') + link + '</div></details>';
  });
  if (g.l) {
    const l = d.licoes[g.l];
    if (l) h += '<details' + (abrirPrimeira ? ' open' : '') + '><summary>📘 ' + (abrirPrimeira ? 'Leia a lição: ' : 'Lição: ') + esc(l.titulo) + '</summary><div class="guia-texto">' + (l.ideia ? '<p>' + esc(l.ideia) + '</p>' : '') +
      '<ul>' + l.topicos.map((t) => '<li><strong>' + esc(t.t) + ':</strong> ' + esc(t.d) + '</li>').join('') + '</ul></div></details>';
  }
  return h;
}

function html(e, d, erroDados) {
  const q = e.q, g = d ? d.q[chaveQuestao(q.p, q.o)] : null;
  const quizEmAndamento = e.tipo === 'quiz' && !e.revelado && e.escolha !== q.c;
  const resultadoEscondido = e.tipo === 'resultado' && !e.revelado && e.escolha !== q.c;
  const carregando = !d ? '<p class="guia-suave">' + (erroDados ? 'Não consegui carregar a fonte agora (sem internet?).' : 'Carregando a fonte…') + '</p>' : '';
  const origem = g && g.s ? '<p class="guia-suave">📝 Questão de concurso: ' + esc(g.s[0]) + (g.s[1] ? ' · <a href="' + esc(g.s[1]) + '" target="_blank" rel="noopener">PDF da prova</a>' : '') + '</p>' : '';

  if (quizEmAndamento || resultadoEscondido) {
    let h = '';
    const k = e.escolha;
    if (k === undefined || k === null) h += '<p><strong>Você deixou em branco.</strong> Antes de ver o gabarito, leia a fonte e responda mentalmente.</p>';
    else if (q.j && q.j[k] && !entregaResposta(q, k)) h += '<p><strong>Por que essa não é a resposta:</strong> ' + esc(q.j[k]) + '</p>';
    else h += '<p><strong>Essa alternativa não é a resposta.</strong> Descubra onde ela se desvia lendo a fonte.</p>';
    h += '<p>💡 <strong>Dica:</strong> ' + esc((g && g.d) || dicaPadrao(e, g)) + '</p>';
    h += d ? fontes(d, g, true) : carregando;
    h += '<div class="guia-acoes"><button type="button" class="botao botao--secundario botao--pequeno" data-guia="revelar">Ver gabarito</button>' +
      (quizEmAndamento ? '<span class="guia-suave">Depois de ler, escolha outra alternativa.</span>' : '<span class="guia-suave">Tente responder de novo antes de abrir.</span>') + '</div>';
    return h;
  }

  let h = '';
  const acertou = e.escolha === q.c;
  if (!acertou) {
    h += '<div class="guia-gabarito"><p><strong>Resposta certa:</strong> ' + esc(letra(e, q.c)) + ') ' + esc(q.o[q.c]) + '</p></div>';
  }
  if (q.e) h += '<p><strong>Por que está certa:</strong> ' + esc(q.e) + '</p>';
  const erradas = e.tipo === 'quiz' ? e.tentadas : (e.escolha !== undefined && e.escolha !== null && !acertou ? [e.escolha] : []);
  const motivos = erradas.filter((i) => q.j && q.j[i]);
  if (motivos.length) h += motivos.map((i) => '<p><strong>Por que a ' + esc(letra(e, i)) + ') não é:</strong> ' + esc(q.j[i]) + '</p>').join('');
  h += d ? fontes(d, g, false) : carregando;
  return h + origem;
}

function desenhar(painel, e) {
  let dados = painel.__dados || null;
  const pintar = (erro) => {
    if (painel.__id !== e.id) return;
    const abertos = [...painel.querySelectorAll('details')].map((x) => x.open);
    painel.innerHTML = html(e, dados, erro);
    if (painel.__sig === e.id + '|' + e.revelado) [...painel.querySelectorAll('details')].forEach((x, i) => { if (abertos[i] !== undefined) x.open = abertos[i]; });
    painel.__sig = e.id + '|' + e.revelado;
  };
  painel.__id = e.id; painel.__entrada = e;
  pintar(false);
  if (!dados) carregar().then((d) => { dados = painel.__dados = d; pintar(false); }).catch(() => pintar(true));
}

function processar(p) {
  const t = p.textContent || '';
  if (!t.startsWith(MARCA)) return;
  const e = registro.get(t.slice(MARCA.length));
  if (!e) return;
  let painel = p.__painel;
  if (painel && painel.isConnected && painel.__id === e.id) return;
  estilo();
  p.classList.add('guia-marca');
  if (!painel || !painel.isConnected) {
    painel = document.createElement('div'); painel.className = 'guia'; painel.setAttribute('aria-live', 'polite');
    painel.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-guia="revelar"]');
      if (!b) return;
      const atual = painel.__entrada;
      if (atual.tipo === 'quiz') atual.cmp.revelar();
      else { atual.revelado = true; desenhar(painel, atual); }
    });
    p.insertAdjacentElement('afterend', painel);
    p.__painel = painel;
  }
  desenhar(painel, e);
}

let pendente = false;
function varrer() { pendente = false; document.querySelectorAll('.comentario > p, .correcao p.coment').forEach(processar); }
function observar() {
  new MutationObserver(() => { if (!pendente) { pendente = true; queueMicrotask(varrer); } }).observe(document.body, { childList: true, subtree: true, characterData: true });
  varrer();
}
if (typeof document !== 'undefined') { if (document.body) observar(); else document.addEventListener('DOMContentLoaded', observar); }
