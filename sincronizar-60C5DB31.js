/*! Dojô da Câmara — sincronização do progresso entre aparelhos ("Entrar com Google"/Firebase ou Gist do GitHub) + backup manual.
 *  Fonte: DOJO/sincronizacao/sincronizar.js (instalar.mjs copia para o repositório como sincronizar-<hash>.js).
 *  Roda ANTES do Angular (o index.html só carrega o main depois que a primeira sincronização termina, no máximo ~4,5 s)
 *  e não depende de nenhum componente compilado. */
(function () {
  'use strict';
  if (window.__dojoSync) return;

  // ---------------------------------------------------------------- constantes
  var CH = 'dojo-camara-v1';
  // Só o que é PROGRESSO. Ficam de fora: chave de IA, tema, vozes, velocidades, catálogo de áudio, podcast gerado.
  var CHAVES = [CH, 'dojo-selecon-notas', 'dojo-discursivas', 'dojo-plano-feitos', 'dojo-audio-posicoes', 'dojo-video-posicoes'];
  var K_CFG = 'dojo-sync-cfg', K_BASE = 'dojo-sync-base', K_META = 'dojo-sync-meta', K_UNDO = 'dojo-sync-desfazer';
  // Ao sair da conta, TUDO que começa com "dojo-" é apagado do aparelho, menos as preferências abaixo (não são dados da pessoa).
  var PREFS = ['dojo-tema', 'dojo-voz-v1', 'dojo-audio-velocidade', 'dojo-video-velocidade', 'dojo-novidades-vista', 'dojo-novidades-avisada', 'dojo-audio-catalogo'];
  // Progresso posto de lado para não se perder: dojo-guardado-<uid> (não subiu antes de sair) e dojo-guardado-semconta ("não é meu").
  var GUARDADO = 'dojo-guardado-', GUARDADO_SEM_CONTA = 'dojo-guardado-semconta';
  var ARQ = 'dojo-progresso.json';
  var DESCR = 'Dojô da Câmara – progresso (não apague)';
  var API = 'https://api.github.com';
  var ESPERA_INICIAL = 4000;
  var URL_TOKEN = 'https://github.com/settings/tokens/new?description=' + encodeURIComponent('Dojô da Câmara – sincronização') + '&scopes=gist';
  // Configuração do projeto Firebase (valores públicos; quem protege os dados são as regras do Firestore).
  // instalar.mjs troca o null pelo conteúdo de firebase-config.json. Sem configuração, o botão do Google não aparece.
  var FIREBASE = /*DOJO_FIREBASE*/null;
  var SDK = 'https://www.gstatic.com/firebasejs/13.3.0/';

  // ---------------------------------------------------------------- armazenamento
  var LS = null;
  try { LS = window.localStorage; LS.getItem('dojo-sync-teste'); } catch (e) { LS = null; }
  if (!LS) {
    window.__dojoSync = { pronto: Promise.resolve(), app: false, desativado: true, abrir: function () {} };
    return;
  }
  var protoSet = Storage.prototype.setItem, protoDel = Storage.prototype.removeItem;
  function lsGet(k) { try { return LS.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { protoSet.call(LS, k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { protoDel.call(LS, k); } catch (e) { /* nada */ } }
  function lerJSON(k) { var s = lsGet(k); if (s == null) return undefined; try { return JSON.parse(s); } catch (e) { return undefined; } }

  function ehObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  function iguais(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    var i;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (i = 0; i < a.length; i++) if (!iguais(a[i], b[i])) return false;
      return true;
    }
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (i = 0; i < ka.length; i++) {
      var k = ka[i];
      if (!Object.prototype.hasOwnProperty.call(b, k) || !iguais(a[k], b[k])) return false;
    }
    return true;
  }
  function uniao() {
    var vistos = {}, out = [];
    for (var i = 0; i < arguments.length; i++) {
      var o = arguments[i];
      if (!ehObj(o)) continue;
      Object.keys(o).forEach(function (k) { if (!vistos[k]) { vistos[k] = 1; out.push(k); } });
    }
    return out;
  }

  function lerCfg() { var c = lerJSON(K_CFG); if (!ehObj(c)) return null; if (c.tipo === 'google') return c.uid ? c : null; return c.token && c.gist ? c : null; }
  function ehGoogle(c) { return !!c && c.tipo === 'google'; }
  // identifica a cópia na nuvem (a base guardada só vale para a cópia de onde veio)
  function idNuvem(c) { return !c ? '' : ehGoogle(c) ? 'google:' + c.uid : c.gist; }
  function lerMeta() { var m = lerJSON(K_META); if (!ehObj(m)) m = {}; if (!ehObj(m.at)) m.at = {}; return m; }
  function gravarMeta(m) { lsSet(K_META, JSON.stringify(m)); }
  function lerBase() { var b = lerJSON(K_BASE); return ehObj(b) && ehObj(b.docs) ? { docs: b.docs, at: ehObj(b.at) ? b.at : {}, etag: b.etag || '', gist: b.gist || '' } : { docs: {}, at: {}, etag: '', gist: '' }; }
  // A base pertence a um Gist específico: só vale se o aparelho continuar ligado a esse mesmo Gist.
  function gravarBase(docs, at, etag, gist) { lsSet(K_BASE, JSON.stringify({ docs: docs, at: at || {}, etag: etag || '', gist: gist || idNuvem(lerCfg()) })); }
  function ehChave(k) { return CHAVES.indexOf(k) >= 0; }

  function lerLocal() {
    var docs = {};
    CHAVES.forEach(function (k) { var v = lerJSON(k); if (v !== undefined && v !== null) docs[k] = v; });
    return { docs: docs, at: lerMeta().at };
  }

  // ---------------------------------------------------------------- mesclagem em 3 vias
  // base = último estado da nuvem que este aparelho já incorporou; l = daqui; r = da nuvem.
  // Só o que mudou em CADA lado desde a base entra em conflito; o resto é simplesmente aceito.
  function numAdit(b, l, r) { b = typeof b === 'number' ? b : 0; return Math.max(0, b + (l - b) + (r - b)); }

  function chaveItem(x) { return typeof x === 'object' ? JSON.stringify(x) : typeof x + ':' + x; }
  function mesclarLista(b, l, r) {
    var sb = {}, sl = {}, sr = {}, out = [], visto = {};
    (Array.isArray(b) ? b : []).forEach(function (x) { sb[chaveItem(x)] = 1; });
    l.forEach(function (x) { sl[chaveItem(x)] = 1; });
    r.forEach(function (x) { sr[chaveItem(x)] = 1; });
    [l, r].forEach(function (arr) {
      arr.forEach(function (x) {
        var k = chaveItem(x);
        if (visto[k]) return;
        visto[k] = 1;
        if (sb[k] && (!sl[k] || !sr[k])) return; // alguém removeu
        out.push(x);
      });
    });
    return out;
  }

  function mesclarHoje(b, l, r) {
    b = ehObj(b) ? b : {}; l = ehObj(l) ? l : {}; r = ehObj(r) ? r : {};
    if (l.data !== r.data) return (l.data || '') > (r.data || '') ? l : r;
    var out = { data: l.data };
    ['cartoes', 'questoes', 'lacunas'].forEach(function (k) {
      var bb = b.data === l.data ? (b[k] || 0) : 0;
      out[k] = numAdit(bb, l[k] || 0, r[k] || 0);
    });
    return out;
  }

  function mesclarPrincipal(b, l, r, ctx) {
    b = ehObj(b) ? b : {}; l = ehObj(l) ? l : {}; r = ehObj(r) ? r : {};
    var out = {};
    uniao(l, r, b).forEach(function (k) {
      if (k === 'sequencia' || k === 'ultimoDia' || k === 'hoje') return;
      var v = mesclarValor(CH, [k], b[k], l[k], r[k], ctx);
      if (v !== undefined) out[k] = v;
    });
    var ul = l.ultimoDia || '', ur = r.ultimoDia || '';
    var lado = ul > ur ? l : ur > ul ? r : ((l.sequencia || 0) >= (r.sequencia || 0) ? l : r);
    if (lado.sequencia !== undefined) out.sequencia = lado.sequencia;
    if (lado.ultimoDia !== undefined) out.ultimoDia = lado.ultimoDia;
    if (l.hoje !== undefined || r.hoje !== undefined || b.hoje !== undefined) out.hoje = mesclarHoje(b.hoje, l.hoje, r.hoje);
    return out;
  }

  function politica(chave, p, b, l, r, ctx) {
    if (chave === CH) {
      if (p.length === 0) return { v: mesclarPrincipal(b, l, r, ctx) };
      if (p[0] === 'cartoes' && p.length === 2 && ehObj(l) && ehObj(r)) {
        // mesmo cartão revisado nos dois: vale o que volta a aparecer antes (mais prudente)
        return { v: (l.proxima || '') <= (r.proxima || '') ? l : r };
      }
      if (p[0] === 'hansei' && p.length === 1 && Array.isArray(l) && Array.isArray(r)) {
        var u = mesclarLista(b, l, r);
        u = u.map(function (x, i) { return { x: x, i: i }; }).sort(function (a, c) {
          var da = ehObj(a.x) && a.x.data || '', dc = ehObj(c.x) && c.x.data || '';
          return da < dc ? 1 : da > dc ? -1 : a.i - c.i;
        }).map(function (o) { return o.x; });
        return { v: u.slice(0, 60) };
      }
    }
    if (chave === 'dojo-discursivas' && p.length === 1 && typeof l === 'string' && typeof r === 'string') {
      // rascunho editado nos dois aparelhos: nunca perder texto — fica o mais novo em cima e o outro logo abaixo
      var novo = ctx.localMaisNovo ? l : r, velho = ctx.localMaisNovo ? r : l;
      if (novo.indexOf(velho) >= 0) return { v: novo };
      if (velho.indexOf(novo) >= 0) return { v: velho };
      return { v: novo + '\n\n— versão do outro aparelho —\n\n' + velho };
    }
    return null;
  }

  function mesclarNumero(chave, p, b, l, r, ctx) {
    if (chave === 'dojo-selecon-notas') return Math.max(l, r);
    if (chave === CH && (p[0] === 'quiz' || p[0] === 'erros' || (p.length === 1 && (p[0] === 'xp' || p[0] === 'pomodoros')))) return numAdit(b, l, r);
    return ctx.localMaisNovo ? l : r;
  }

  function mesclarValor(chave, p, b, l, r, ctx) {
    if (iguais(l, r)) return l;
    if (iguais(l, b)) return r;
    if (iguais(r, b)) return l;
    var pol = politica(chave, p, b, l, r, ctx);
    if (pol) return pol.v;
    if (ehObj(l) && ehObj(r)) {
      var bo = ehObj(b) ? b : {}, out = {};
      uniao(l, r, bo).forEach(function (k) {
        var v = mesclarValor(chave, p.concat([k]), bo[k], l[k], r[k], ctx);
        if (v !== undefined) out[k] = v;
      });
      return out;
    }
    if (Array.isArray(l) && Array.isArray(r)) return mesclarLista(b, l, r);
    if (typeof l === 'number' && typeof r === 'number') return mesclarNumero(chave, p, b, l, r, ctx);
    if (typeof l === 'boolean' && typeof r === 'boolean') return l || r;
    if (l === undefined) return r; // um lado apagou e o outro mudou: fica a mudança
    if (r === undefined) return l;
    return ctx.localMaisNovo ? l : r;
  }

  function mesclarDocs(base, local, remoto) {
    var out = { docs: {}, at: {} };
    CHAVES.forEach(function (k) {
      var b = base.docs[k], l = local.docs[k], r = remoto ? remoto.docs[k] : undefined;
      var atL = (local.at && local.at[k]) || 0, atR = (remoto && remoto.at && remoto.at[k]) || 0;
      var v = mesclarValor(k, [], b, l, r, { localMaisNovo: atL >= atR });
      if (v !== undefined) out.docs[k] = v;
      out.at[k] = Math.max(atL, atR);
    });
    return out;
  }

  // ---------------------------------------------------------------- rede (API do GitHub)
  function ErroSync(codigo, msg) { var e = new Error(msg || codigo); e.codigo = codigo; return e; }

  async function http(metodo, caminho, token, corpo, tempo, extra) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var t = ctl && tempo ? setTimeout(function () { ctl.abort(); }, tempo) : null;
    try {
      var h = { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json' };
      if (corpo) h['Content-Type'] = 'application/json';
      if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
      var r;
      try {
        r = await fetch(caminho.indexOf('http') === 0 ? caminho : API + caminho, { method: metodo, headers: h, body: corpo ? JSON.stringify(corpo) : undefined, cache: 'no-store', signal: ctl ? ctl.signal : undefined });
      } catch (e) { throw ErroSync('rede', 'Sem conexão'); }
      if (r.status === 304) return { status: 304, etag: r.headers.get('ETag') };
      var dados = null;
      try { dados = await r.json(); } catch (e) { /* sem corpo */ }
      if (r.status === 401) throw ErroSync('token');
      if (r.status === 403 || r.status === 429) throw ErroSync(r.status === 429 || r.headers.get('X-RateLimit-Remaining') === '0' ? 'limite' : 'permissao');
      if (r.status === 404) throw ErroSync('naoachado');
      if (!r.ok) throw ErroSync('http', 'Erro ' + r.status);
      return { status: r.status, dados: dados, etag: r.headers.get('ETag') };
    } catch (e) {
      if (e && e.codigo) throw e;
      throw ErroSync('rede', 'Sem conexão');
    } finally { if (t) clearTimeout(t); }
  }

  // Lê o arquivo de progresso do Gist. Com etag e sem mudança na nuvem, devolve { naoMudou: true }.
  async function lerGist(cfg, tempo, etag) {
    var r = await http('GET', '/gists/' + encodeURIComponent(cfg.gist), cfg.token, null, tempo, etag ? { 'If-None-Match': etag } : null);
    if (r.status === 304) return { naoMudou: true, etag: etag };
    var f = r.dados && r.dados.files && r.dados.files[ARQ];
    if (!f) return { payload: null, etag: r.etag };
    var txt = f.content;
    if (f.truncated || typeof txt !== 'string') {
      var rr;
      try { rr = await fetch(f.raw_url, { cache: 'no-store' }); } catch (e) { throw ErroSync('rede'); }
      if (!rr.ok) throw ErroSync('http', 'Erro ' + rr.status);
      txt = await rr.text();
    }
    if (!txt || !txt.trim() || txt.trim() === '{}') return { payload: null, etag: r.etag };
    var p;
    try { p = JSON.parse(txt); } catch (e) { throw ErroSync('dados'); }
    if (!ehObj(p) || p.app !== 'dojo-camara' || !ehObj(p.docs)) throw ErroSync('dados');
    return { payload: p, etag: r.etag };
  }
  async function baixar(cfg, tempo) {
    var base = lerBase();
    if (base.gist && base.gist !== idNuvem(cfg)) base = { docs: {}, at: {}, etag: '', gist: '' };
    if (ehGoogle(cfg)) {
      var g = await comPrazo(lerDoc(cfg.uid), tempo);
      return base.etag && g.etag === base.etag ? { igualBase: true, etag: base.etag } : g;
    }
    var r = await lerGist(cfg, tempo, base.etag);
    return r.naoMudou ? { igualBase: true, etag: base.etag } : r;
  }

  // lido = etag/versão que foi mesclada: no Google, só grava se a nuvem ainda estiver nela (senão mescla de novo)
  async function enviar(cfg, payload, lido) {
    if (ehGoogle(cfg)) return comPrazo(gravarDoc(cfg.uid, payload, lido), 20000);
    var files = {}; files[ARQ] = { content: JSON.stringify(payload) };
    var r = await http('PATCH', '/gists/' + encodeURIComponent(cfg.gist), cfg.token, { files: files }, 20000);
    return { etag: r.etag };
  }

  async function acharGist(token) {
    for (var pg = 1; pg <= 5; pg++) {
      var r = await http('GET', '/gists?per_page=100&page=' + pg, token, null, 15000);
      var lista = Array.isArray(r.dados) ? r.dados : [];
      for (var i = 0; i < lista.length; i++) {
        if (lista[i].description === DESCR && lista[i].files && lista[i].files[ARQ]) return lista[i].id;
      }
      if (lista.length < 100) break;
    }
    return null;
  }
  async function criarGist(token) {
    var files = {}; files[ARQ] = { content: '{}' };
    try {
      var r = await http('POST', '/gists', token, { description: DESCR, public: false, files: files }, 20000);
      return r.dados.id;
    } catch (e) { if (e.codigo === 'naoachado') throw ErroSync('permissao'); throw e; }
  }

  // ---------------------------------------------------------------- "Entrar com Google" (Firebase Auth + Firestore Lite)
  var fbPromessa = null, fbPronto = null;
  function erroFirebase(e) {
    if (e && e.codigo) return e;
    var c = String((e && e.code) || ''), m = String((e && e.message) || '');
    var mapa = {
      'auth/popup-blocked': 'popup', 'auth/popup-closed-by-user': 'fechou', 'auth/cancelled-popup-request': 'fechou', 'auth/user-cancelled': 'fechou',
      'auth/unauthorized-domain': 'dominio', 'auth/operation-not-allowed': 'provedor', 'auth/network-request-failed': 'rede',
      'auth/invalid-api-key': 'config', 'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'config', 'auth/configuration-not-found': 'provedor',
      'auth/user-token-expired': 'entrar', 'unauthenticated': 'entrar', 'permission-denied': 'regras', 'unavailable': 'rede', 'resource-exhausted': 'limite'
    };
    if (c === 'not-found' || /database .{0,40}does not exist/i.test(m)) return ErroSync('sembanco');
    if (/api-key-not-valid/.test(c)) return ErroSync('config');
    return ErroSync(mapa[c] || 'http', c || m || 'erro');
  }
  function carregarFirebase() {
    if (!FIREBASE) return Promise.reject(ErroSync('config'));
    if (!fbPromessa) {
      fbPromessa = Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore-lite.js')])
        .then(function (m) {
          var app = m[0].initializeApp(FIREBASE, 'dojo-sync');
          fbPronto = { A: m[1], F: m[2], auth: m[1].getAuth(app), db: m[2].getFirestore(app) };
          return fbPronto;
        })
        .catch(function (e) { fbPromessa = null; throw (e && e.code ? erroFirebase(e) : ErroSync('rede')); });
    }
    return fbPromessa;
  }
  function comPrazo(p, ms) {
    if (!ms) return p;
    return new Promise(function (ok, falha) {
      var t = setTimeout(function () { falha(ErroSync('rede')); }, ms);
      p.then(function (v) { clearTimeout(t); ok(v); }, function (e) { clearTimeout(t); falha(e); });
    });
  }
  async function contaAtual(uid) {
    var fb = await carregarFirebase();
    await fb.auth.authStateReady();
    if (!fb.auth.currentUser || fb.auth.currentUser.uid !== uid) throw ErroSync('entrar');
    return fb;
  }
  function conferirPayload(txt) {
    var p;
    try { p = JSON.parse(txt); } catch (e) { throw ErroSync('dados'); }
    if (!ehObj(p) || p.app !== 'dojo-camara' || !ehObj(p.docs)) throw ErroSync('dados');
    return p;
  }
  // cada conta tem um único documento: progresso/{uid} = { app, v, rev, ts, json }
  async function lerDoc(uid) {
    try {
      var fb = await contaAtual(uid);
      var snap = await fb.F.getDoc(fb.F.doc(fb.db, 'progresso', uid));
      if (!snap.exists()) return { payload: null, etag: '0' };
      var d = snap.data();
      return { payload: conferirPayload(d.json), etag: String(d.rev || 0) };
    } catch (e) { throw erroFirebase(e); }
  }
  async function gravarDoc(uid, payload, lido) {
    try {
      var fb = await contaAtual(uid), ref = fb.F.doc(fb.db, 'progresso', uid), json = JSON.stringify(payload);
      if (json.length >= 900000) throw ErroSync('grande');
      var rev = await fb.F.runTransaction(fb.db, async function (t) {
        var s = await t.get(ref), atual = s.exists() ? (s.data().rev || 0) : 0;
        if (String(atual) !== String(lido || '0')) throw ErroSync('conflito');
        t.set(ref, { app: 'dojo-camara', v: 1, rev: atual + 1, ts: Date.now(), json: json });
        return atual + 1;
      });
      return { etag: String(rev) };
    } catch (e) { throw erroFirebase(e); }
  }

  // "a" está todo contido em "b"? (b tem tudo o que a tem, ou mais) — evita somar duas vezes a mesma história
  function contido(a, b) {
    var pa = (a && a[CH]) || {}, pb = (b && b[CH]) || {};
    var menor = function (x, y) { return (x || 0) <= (y || 0); };
    var chaves = function (x, y) { return Object.keys(x || {}).every(function (k) { return (y || {})[k] !== undefined; }); };
    if (!menor(pa.xp, pb.xp) || !menor(pa.pomodoros, pb.pomodoros)) return false;
    if (!Object.keys(pa.quiz || {}).every(function (k) { var x = pa.quiz[k], y = (pb.quiz || {})[k]; return y && menor(x.total, y.total) && menor(x.acertos, y.acertos); })) return false;
    if (!chaves(pa.cartoes, pb.cartoes) || !chaves(pa.licoes, pb.licoes)) return false;
    var tem = {}; (pb.hansei || []).forEach(function (h) { tem[chaveItem(h)] = 1; });
    if (!(pa.hansei || []).every(function (h) { return tem[chaveItem(h)]; })) return false;
    var na = a['dojo-selecon-notas'] || {}, nb = b['dojo-selecon-notas'] || {};
    if (!Object.keys(na).every(function (k) { return nb[k] !== undefined && na[k] <= nb[k]; })) return false;
    var da = a['dojo-discursivas'] || {}, db_ = b['dojo-discursivas'] || {};
    if (!Object.keys(da).every(function (k) { return !String(da[k]).trim() || String(db_[k] || '').indexOf(da[k]) >= 0; })) return false;
    var pl = b['dojo-plano-feitos'] || [];
    return (a['dojo-plano-feitos'] || []).every(function (x) { return pl.indexOf(x) >= 0; });
  }
  // O que fazer ao entrar numa conta: 'mesmo' | 'enviar' | 'trazer' | 'ancestral' | 'daqui-maior' | 'perguntar'
  // local e remoto são os DOCUMENTOS (docs) de cada lado; remoto = null quando a conta ainda não tem cópia
  function decidirEntrada(local, remoto, base, id) {
    if (remoto && !ehObj(remoto[CH]) && ehObj(remoto.docs)) throw new Error('decidirEntrada espera os documentos, não o pacote');
    if (base.gist === id && Object.keys(base.docs).length) return 'mesmo';
    if (!remoto) return 'enviar';
    if (!temAlgo(local)) return 'trazer';
    if (contido(local, remoto)) return 'trazer';           // o daqui é uma cópia antiga: nada se perde
    if (contido(remoto, local)) return 'daqui-maior';      // o daqui já tem tudo da nuvem e mais
    if (temAlgo(base.docs) && contido(base.docs, remoto) && contido(base.docs, local)) return 'ancestral'; // vinham sincronizados (ex.: GitHub)
    return 'perguntar';
  }
  async function ligarGoogle(usuario, decisao, remoto) {
    var id = 'google:' + usuario.uid, local = lerLocal(), base = lerBase();
    lsSet(K_CFG, JSON.stringify({ tipo: 'google', uid: usuario.uid, email: usuario.email || '', dev: novoId(), desde: Date.now() }));
    if (decisao === 'trazer' || decisao === 'nuvem') gravarBase(local.docs, local.at, '', id);        // base = daqui -> resultado = nuvem
    else if (decisao === 'daqui-maior') gravarBase(remoto.docs, remoto.at, '', id);                    // base = nuvem -> resultado = daqui
    else if (decisao === 'ancestral' || decisao === 'mesmo') gravarBase(base.docs, base.at, '', id);   // 3 vias com o ancestral comum
    else lsDel(K_BASE);                                                                                // enviar / somar (sem base = soma)
    while (emCurso) await emCurso;
    var r = await sincronizar();
    if (r && r.erro) throw r.erro;
    return { recarrega: !!(r && r.mudouLocal) };
  }

  // ---------------------------------------------------------------- estado, agendamento, aplicação local
  var S = { pronto: null, app: false };
  var resolverPronto = function () {};
  S.pronto = new Promise(function (res) { resolverPronto = res; });
  var congelado = false, timer = null, primeiroAgendamento = 0, emCurso = null, repetir = false, tentativas = 0;
  var ultimaTentativa = 0, estado = { tipo: 'desligado' }, recarregarAoVoltar = false, ultimoCodigo = '';
  var trancado = false, saindo = false, excluindo = false, entrando = false, reiniciando = false, avisouApagado = false;

  function msgErro(e) {
    var google = ehGoogle(lerCfg()) || !!(e && e.google);
    switch (e && e.codigo) {
      case 'entrar': return 'Sua entrada com o Google expirou neste aparelho. Toque em “Entrar de novo com Google”.';
      case 'popup': return 'O navegador bloqueou a janela do Google. Permita janelas pop-up para este site e toque de novo.';
      case 'fechou': return 'A janela do Google foi fechada antes de terminar. Toque de novo para entrar.';
      case 'dominio': return 'Falta liberar este endereço no Firebase: Authentication > Settings > Authorized domains > adicionar ' + location.hostname + '.';
      case 'provedor': return 'O login com Google não está ativado no Firebase: Authentication > Sign-in method > Google > Enable.';
      case 'regras': return 'O Firestore recusou o acesso. Confira se as regras de segurança do Dojô foram publicadas.';
      case 'sembanco': return 'O banco Firestore ainda não foi criado no projeto Firebase.';
      case 'config': return 'A configuração do Firebase está incompleta ou inválida.';
      case 'grande': return 'O progresso ficou grande demais para a nuvem. Faça um backup em arquivo e avise o suporte.';
      case 'token': return 'A chave do GitHub não foi aceita (expirou ou foi apagada). Gere outra e cole de novo.';
      case 'permissao': return 'A chave não tem a permissão "gist". Gere outra marcando só essa opção.';
      case 'limite': return (google ? 'O Google' : 'O GitHub') + ' limitou as consultas por agora. Tente de novo mais tarde.';
      case 'naoachado': return 'A cópia na nuvem não foi encontrada (o Gist foi apagado?).';
      case 'rede': return e && e.login ? 'Sem conexão com o Google. Confira a internet e tente de novo.' : 'Sem conexão. Vai sincronizar quando a internet voltar.';
      case 'dados': return 'A cópia na nuvem está ilegível. Nada foi sobrescrito.';
      case 'apagado': return 'A cópia desta conta não está mais na nuvem (os dados foram excluídos em outro aparelho?). Nada foi enviado.';
      case 'conflito': return 'Outro aparelho gravou ao mesmo tempo. Tente de novo.';
      default: return 'Não deu para sincronizar agora (' + ((e && e.message) || 'erro') + ').';
    }
  }

  function agendar() {
    if (!lerCfg()) return;
    var agora = Date.now();
    if (!primeiroAgendamento) primeiroAgendamento = agora;
    clearTimeout(timer);
    var espera = Math.min(20000, Math.max(1000, primeiroAgendamento + 90000 - agora));
    timer = setTimeout(function () { primeiroAgendamento = 0; sincronizar(); }, espera);
  }

  // Intercepta só as gravações das chaves de progresso (para saber quando sincronizar e para "congelar" na hora de recarregar).
  Storage.prototype.setItem = function (k, v) {
    // aparelho sendo limpo/trocando de conta: o app, que ainda tem os dados antigos na memória, não pode gravá-los de volta
    if (this === LS && trancado && String(k).indexOf('dojo-') === 0 && PREFS.indexOf(String(k)) < 0) return;
    if (this === LS && ehChave(k)) {
      if (congelado) return;
      var antes = null;
      try { antes = LS.getItem(k); } catch (e) { /* nada */ }
      protoSet.call(this, k, v);
      if (antes !== String(v) && lerCfg()) { // sem sincronização ligada não grava nada extra
        var m = lerMeta(); m.at[k] = Date.now(); gravarMeta(m);
        agendar();
      }
      return;
    }
    return protoSet.apply(this, arguments);
  };

  function guardarDesfazer(docs, motivo) {
    lsSet(K_UNDO, JSON.stringify({ ts: Date.now(), motivo: motivo, docs: docs }));
  }
  function aplicarDocs(docs, at, forcar) {
    var m = lerMeta();
    CHAVES.forEach(function (k) {
      if (docs[k] !== undefined) lsSet(k, JSON.stringify(docs[k])); else lsDel(k);
      if (at && at[k]) m.at[k] = at[k];
    });
    gravarMeta(m);
    if (S.app || forcar) congelado = true; // o Angular já carregou o estado antigo: não deixa ele sobrescrever antes do reload
  }

  function podeRecarregar() {
    var a = [];
    try { a = JSON.parse(sessionStorage.getItem('dojo-sync-rec') || '[]'); } catch (e) { a = []; }
    var agora = Date.now();
    a = a.filter(function (t) { return agora - t < 60000; });
    if (a.length >= 2) return false;
    a.push(agora);
    try { sessionStorage.setItem('dojo-sync-rec', JSON.stringify(a)); } catch (e) { /* nada */ }
    return true;
  }
  function recarregar(texto) {
    if (saindo || entrando || reiniciando) return; // quem está entrando ou saindo decide a recarga no fim
    if (document.visibilityState === 'hidden') { recarregarAoVoltar = true; return; }
    // limite contra laço de recargas: o app continua "congelado" (senão a tela antiga gravaria por cima do que veio) e tenta de novo depois
    if (!podeRecarregar()) { aviso('Há progresso novo de outro aparelho. Vou atualizar em 1 minuto (ou recarregue a página agora).'); setTimeout(function () { recarregar(texto); }, 61000); return; }
    sobreposicao(texto || 'Atualizando seu progresso…');
    setTimeout(function () { location.replace(location.pathname + location.search); }, 250); // URL limpa: não reaparece a âncora do link
  }

  // recarga obrigatória (entrar, sair, trocar de conta): sem limite e sem adiar
  function reiniciarApp(texto, inicio) {
    if (reiniciando) return;
    reiniciando = true; congelado = true;
    sobreposicao(texto);
    setTimeout(function () { location.replace(inicio ? new URL('.', document.baseURI).href : location.pathname + location.search); }, 250);
  }

  function defEstado(tipo, msg) {
    estado = { tipo: tipo, msg: msg || '', ts: Date.now() };
    atualizarBotao();
    atualizarPorta();
    if (painelAberto) renderPainel();
  }

  function sincronizar(opts) {
    opts = opts || {};
    var cfg = lerCfg();
    if (!cfg || excluindo) { if (opts.inicial) resolverPronto(); return Promise.resolve({ tipo: 'desligado' }); }
    if (emCurso) { repetir = true; if (opts.inicial) resolverPronto(); return emCurso; }
    ultimaTentativa = Date.now();
    if (opts.inicial) setTimeout(resolverPronto, ESPERA_INICIAL); // o app não espera mais que isso; a resposta tardia ainda é aplicada
    var fim = function (r) { emCurso = null; if (repetir) { repetir = false; setTimeout(function () { sincronizar(); }, 50); } return r; };
    var rodar = function () { return executar(cfg, opts); };
    var p = (navigator.locks && navigator.locks.request) ? navigator.locks.request('dojo-sync', rodar) : rodar();
    emCurso = p.then(fim, fim);
    return emCurso;
  }

  async function executar(cfg, opts) {
    cfg = lerCfg() || cfg; // outra aba pode ter mudado
    defEstado('sincronizando');
    var id = idNuvem(cfg);
    // se a conta mudar no meio (saiu, trocou, aqui ou em outra aba), esta rodada não pode gravar mais nada
    var aindaVale = function () { return idNuvem(lerCfg()) === id; };
    var cancelar = function () { if (opts.inicial) resolverPronto(); return { tipo: 'cancelado' }; };
    var b, remoto = null, etag = '';
    try {
      b = await baixar(cfg, opts.inicial ? 20000 : 15000);
    } catch (e) {
      if (!aindaVale()) return cancelar();
      if (opts.inicial) resolverPronto();
      return falhou(e);
    }
    if (!aindaVale()) return cancelar();
    var base = lerBase(), local = lerLocal();
    if (base.gist && base.gist !== id) base = { docs: {}, at: {}, etag: '', gist: '' }; // base de outra cópia não serve
    // já tinha sincronizado e a cópia sumiu: alguém a excluiu. Não reenviar por conta própria.
    if (ehGoogle(cfg) && !b.igualBase && !b.payload && base.gist === id && temAlgo(base.docs)) {
      if (opts.inicial) resolverPronto();
      return falhou(ErroSync('apagado'));
    }
    if (b.igualBase) { remoto = { docs: base.docs, at: base.at }; etag = base.etag; }
    else if (b.payload) { remoto = { docs: b.payload.docs, at: ehObj(b.payload.at) ? b.payload.at : {} }; etag = b.etag || ''; }
    else { etag = b.etag || ''; base = { docs: {}, at: {}, etag: '' }; } // nuvem vazia: nada a apagar por "diferença"
    var fundido = mesclarDocs(base, local, remoto);
    var mudouLocal = !iguais(fundido.docs, local.docs);
    var mudouRemoto = !remoto || !iguais(fundido.docs, remoto.docs);
    var appNaAplicacao = S.app;
    // sem "desfazer" quando não havia nada aqui: desfazer deixaria o aparelho vazio e isso apagaria a nuvem
    if (mudouLocal) { if (temAlgo(local.docs)) guardarDesfazer(local.docs, 'sincronização'); aplicarDocs(fundido.docs, fundido.at); }
    if (opts.inicial) resolverPronto();
    try {
      if (mudouRemoto) {
        var payload = { app: 'dojo-camara', v: 1, ts: Date.now(), dev: cfg.dev, docs: fundido.docs, at: fundido.at };
        var env = await enviar(cfg, payload, remoto ? etag : '0');
        if (!aindaVale()) return cancelar();
        gravarBase(fundido.docs, fundido.at, env.etag, id);
      } else {
        gravarBase(fundido.docs, fundido.at, etag, id);
      }
    } catch (e) {
      if (!aindaVale()) return cancelar();
      // o que veio da nuvem já está incorporado; o que é daqui sobe na próxima
      gravarBase(remoto ? remoto.docs : {}, remoto ? remoto.at : {}, remoto ? etag : '', id);
      if (mudouLocal && appNaAplicacao) recarregar();
      if (e && e.codigo === 'conflito') { repetir = true; return { tipo: 'conflito', mudouLocal: mudouLocal }; } // outro aparelho gravou no meio
      return falhou(e);
    }
    tentativas = 0; ultimoCodigo = '';
    var m = lerMeta(); m.ultimoSync = Date.now(); gravarMeta(m);
    defEstado('ok');
    if (mudouLocal && appNaAplicacao) recarregar();
    return { tipo: 'ok', mudouLocal: mudouLocal };
  }

  function falhou(e) {
    var rede = e && e.codigo === 'rede';
    ultimoCodigo = (e && e.codigo) || '';
    defEstado(rede ? 'offline' : 'erro', msgErro(e));
    if (rede || (e && e.codigo === 'http')) {
      tentativas++;
      setTimeout(function () { if (navigator.onLine !== false) sincronizar(); }, Math.min(300000, 15000 * Math.pow(2, Math.min(tentativas, 5))));
    }
    if (e && e.codigo === 'apagado' && !avisouApagado) { avisouApagado = true; aviso(msgErro(e) + ' Toque no botão da nuvem.'); }
    return { tipo: 'erro', erro: e };
  }

  // ---------------------------------------------------------------- ligar / desligar / backup
  function novoId() { return Math.random().toString(36).slice(2, 10); }
  function limparToken(t) { return String(t || '').replace(/\s+/g, '').replace(/^Bearer/i, ''); }

  // Já com a chave e o Gist definidos (ver inspecionar). "mesmo" = religando ao mesmo Gist: mantém a base (não soma de novo).
  async function ligar(token, gist, modo, mesmo) {
    token = limparToken(token);
    var id = gist || await criarGist(token);
    var antigo = lerCfg();
    lsSet(K_CFG, JSON.stringify({ token: token, gist: id, dev: (mesmo && antigo && antigo.dev) || novoId(), desde: Date.now() }));
    if (!mesmo) lsDel(K_BASE);
    if (modo === 'nuvem' && !mesmo) {
      var b = await baixar(lerCfg(), 20000);
      if (b.payload) {
        guardarDesfazer(lerLocal().docs, 'ligar usando só a nuvem');
        aplicarDocs(b.payload.docs, b.payload.at, true);
        gravarBase(b.payload.docs, ehObj(b.payload.at) ? b.payload.at : {}, b.etag || '', id);
        var m = lerMeta(); m.ultimoSync = Date.now(); gravarMeta(m);
        defEstado('ok');
        recarregar('Trazendo seu progresso da nuvem…');
        return { id: id, recarrega: true };
      }
    }
    var r = await sincronizar();
    if (r && r.erro) throw r.erro;
    return { id: id, recarrega: !!(r && r.mudouLocal) };
  }

  // Confere a chave, descobre de qual conta é e se já existe cópia na nuvem — antes de ligar qualquer coisa.
  async function inspecionar(o) {
    var token = limparToken(o.t);
    if (!/^[A-Za-z0-9_]{20,}$/.test(token)) throw ErroSync('token');
    var u = await http('GET', '/user', token, null, 15000);
    var id = o.g || await acharGist(token) || '';
    var remoto = null;
    if (id) { var r = await lerGist({ token: token, gist: id }, 20000, ''); remoto = r.payload || null; }
    var atual = lerCfg(), bs = lerBase();
    return { token: token, login: (u.dados && u.dados.login) || '', id: id, remoto: remoto, mesmo: !!(id && ((atual && atual.gist === id) || (bs.gist === id && Object.keys(bs.docs).length))) };
  }

  function desligar() { // só GitHub; com Google, ver sairDaConta
    lsDel(K_CFG); // a base e o histórico ficam: se religar à mesma cópia, nada é somado duas vezes
    clearTimeout(timer);
    defEstado('desligado');
  }

  function resumo(docs) {
    var p = (docs && docs[CH]) || {};
    var q = 0; Object.keys(p.quiz || {}).forEach(function (k) { q += (p.quiz[k] && p.quiz[k].total) || 0; });
    return { xp: p.xp || 0, seq: p.sequencia || 0, cartoes: Object.keys(p.cartoes || {}).length, questoes: q, erros: Object.keys(p.erros || {}).length, licoes: Object.keys(p.licoes || {}).length };
  }
  function temProgresso(docs) { var r = resumo(docs); return r.xp > 0 || r.cartoes > 0 || r.questoes > 0 || r.licoes > 0; }
  // há QUALQUER coisa feita pela pessoa? (inclui rascunho de discursiva, nota de prova, plano e reflexões sem XP)
  function temAlgo(docs) {
    if (!docs) return false;
    if (temProgresso(docs)) return true;
    var p = docs[CH] || {}, d = docs['dojo-discursivas'] || {};
    return !!(p.pomodoros > 0 || (p.hansei || []).length || Object.keys(p.erros || {}).length ||
      Object.keys(d).some(function (k) { return String(d[k] || '').trim(); }) ||
      Object.keys(docs['dojo-selecon-notas'] || {}).length || (docs['dojo-plano-feitos'] || []).length);
  }

  function bytesB64(u8) {
    var s = '', n = u8.length;
    for (var i = 0; i < n; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64Bytes(b) {
    b = b.replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '=';
    var s = atob(b), u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  async function viaStream(Ctor, formato, bytes) {
    var st = new Ctor(formato), w = st.writable.getWriter();
    w.write(bytes); w.close();
    return new Uint8Array(await new Response(st.readable).arrayBuffer());
  }
  function objetoBackup() { var l = lerLocal(); return { app: 'dojo-camara', v: 1, ts: Date.now(), docs: l.docs, at: l.at }; }
  async function codificar(obj) {
    var bytes = new TextEncoder().encode(JSON.stringify(obj));
    if (typeof CompressionStream !== 'undefined') {
      try { return 'DOJO1.' + bytesB64(await viaStream(CompressionStream, 'gzip', bytes)); } catch (e) { /* cai no texto simples */ }
    }
    return 'DOJO0.' + bytesB64(bytes);
  }
  async function decodificar(txt) {
    txt = String(txt || '').trim();
    var obj;
    if (txt.charAt(0) === '{') obj = JSON.parse(txt);
    else {
      txt = txt.replace(/\s+/g, '');
      var pre = txt.slice(0, 6), corpo = txt.slice(6), bytes;
      if (pre === 'DOJO1.') {
        if (typeof DecompressionStream === 'undefined') throw ErroSync('codigo', 'Este navegador não consegue abrir esse código.');
        bytes = await viaStream(DecompressionStream, 'gzip', b64Bytes(corpo));
      } else if (pre === 'DOJO0.') bytes = b64Bytes(corpo);
      else throw ErroSync('codigo', 'Código não reconhecido.');
      obj = JSON.parse(new TextDecoder().decode(bytes));
    }
    if (!ehObj(obj) || obj.app !== 'dojo-camara' || !ehObj(obj.docs)) throw ErroSync('codigo', 'Esse arquivo não é um backup do Dojô.');
    var docs = {};
    CHAVES.forEach(function (k) { if (obj.docs[k] !== undefined && obj.docs[k] !== null) docs[k] = obj.docs[k]; });
    return { docs: docs, at: ehObj(obj.at) ? obj.at : {}, ts: obj.ts || 0 };
  }

  function importar(backup, modo) {
    var local = lerLocal();
    guardarDesfazer(local.docs, modo === 'somar' ? 'importação somada' : 'importação substituindo');
    var novo;
    if (modo === 'somar') novo = mesclarDocs({ docs: {}, at: {} }, local, { docs: backup.docs, at: backup.at });
    else { var at = {}, agora = Date.now(); CHAVES.forEach(function (k) { at[k] = agora; }); novo = { docs: backup.docs, at: at }; }
    aplicarDocs(novo.docs, novo.at);
    S.app = true; congelado = true; // sempre recarrega depois de importar
    recarregar('Aplicando o backup…');
  }

  // este aparelho está (ou esteve) ligado a uma nuvem? então o que mudar aqui também muda lá
  function temNuvem() { return !!(lerCfg() || lerBase().gist); }
  function desfazerDisponivel() {
    var u = lerJSON(K_UNDO);
    if (!ehObj(u) || !ehObj(u.docs)) return null;
    // voltar para o VAZIO num aparelho com nuvem apagaria a nuvem. A versão antiga guardava esse "desfazer" em aparelho recém-conectado.
    if (temNuvem() && !temAlgo(u.docs)) return null;
    return u;
  }
  function perguntaDesfazer(u) {
    var linha = function (d) { var r = resumo(d); return num(r.xp) + ' XP, ' + num(r.cartoes) + ' cartões, ' + num(r.questoes) + ' questões'; };
    return 'Voltar o progresso para como estava antes?\n\nAgora: ' + linha(lerLocal().docs) + '\nVai ficar: ' + linha(u.docs) +
      (temNuvem() ? '\n\nATENÇÃO: isso também muda a cópia na nuvem e os seus outros aparelhos. O que entrou desde então sai de lá também.' : '') +
      '\n\nSe mudar de ideia logo depois, dá para voltar atrás por este mesmo lugar.';
  }

  function desfazer() {
    var u = desfazerDisponivel();
    if (!u) return false;
    var agora = Date.now(), at = {}, antes = lerLocal().docs;
    CHAVES.forEach(function (k) { at[k] = agora; });
    aplicarDocs(u.docs, at);
    guardarDesfazer(antes, 'desfazer'); // o que havia agora fica guardado: dá para voltar atrás
    S.app = true; congelado = true;
    recarregar('Desfazendo a última atualização…');
    return true;
  }

  function linkConexao() {
    var c = lerCfg(); if (!c) return '';
    var o = bytesB64(new TextEncoder().encode(JSON.stringify({ t: c.token, g: c.gist })));
    return new URL('.', document.baseURI).href + '#sync=' + o;
  }
  function lerConexao(txt) {
    txt = String(txt || '').trim();
    var i = txt.indexOf('sync='); if (i >= 0) txt = txt.slice(i + 5);
    txt = txt.replace(/\s+/g, '');
    if (/^(ghp_|github_pat_|gho_|ghu_|ghs_)[A-Za-z0-9_]{16,}$/.test(txt)) return { t: txt, g: '' };
    try {
      var o = JSON.parse(new TextDecoder().decode(b64Bytes(txt)));
      if (o && typeof o.t === 'string' && o.t) return { t: o.t, g: typeof o.g === 'string' ? o.g : '' };
    } catch (e) { /* tenta como chave pura */ }
    if (/^[A-Za-z0-9_]{30,}$/.test(txt)) return { t: txt, g: '' };
    return null;
  }

  // ---------------------------------------------------------------- a conta e a proteção dos dados no aparelho
  // de quem são os dados que estão neste aparelho (uid do Google), se forem de alguém
  function donoDoAparelho() {
    var c = lerCfg(); if (ehGoogle(c)) return c.uid;
    var g = lerBase().gist; return g.indexOf('google:') === 0 ? g.slice(7) : '';
  }
  function tudoNaNuvem(uid) { var b = lerBase(); return b.gist === 'google:' + uid && iguais(lerLocal().docs, b.docs); }
  // o que ainda não subiu fica guardado com o dono e sobe quando essa mesma conta entrar de novo aqui
  function guardarDaConta(uid) {
    var l = lerLocal();
    return lsSet(GUARDADO + uid, JSON.stringify({ ts: Date.now(), docs: l.docs, at: l.at, base: lerBase() }));
  }
  function guardarSemConta(docs) {
    var antes = lerJSON(GUARDADO_SEM_CONTA), junto = { docs: docs, at: lerMeta().at };
    if (ehObj(antes) && ehObj(antes.docs)) junto = mesclarDocs({ docs: {}, at: {} }, junto, { docs: antes.docs, at: antes.at });
    return lsSet(GUARDADO_SEM_CONTA, JSON.stringify({ ts: Date.now(), docs: junto.docs, at: junto.at }));
  }
  // apaga deste aparelho os dados da pessoa (e tranca as gravações até a recarga)
  function esvaziar() {
    trancado = true; congelado = true; clearTimeout(timer); repetir = false;
    var chaves = [], i;
    for (i = 0; i < LS.length; i++) chaves.push(LS.key(i));
    // a configuração sai primeiro: é o que avisa as outras abas abertas para recarregarem
    chaves.sort(function (a, b) { return (b === K_CFG) - (a === K_CFG); });
    chaves.forEach(function (k) {
      if (k.indexOf('dojo-') !== 0 || PREFS.indexOf(k) >= 0 || k.indexOf(GUARDADO) === 0) return;
      lsDel(k);
    });
  }
  async function encerrarSessao() {
    try { var fb = await comPrazo(carregarFirebase(), 4000); await comPrazo(fb.A.signOut(fb.auth), 4000); }
    catch (e) { try { indexedDB.deleteDatabase('firebaseLocalStorageDb'); } catch (x) { /* nada */ } } // é onde o login do Firebase fica guardado
  }
  function deixarRecado(txt) { try { sessionStorage.setItem('dojo-sync-recado', txt); } catch (e) { /* nada */ } }
  function pegarRecado() {
    try { var t = sessionStorage.getItem('dojo-sync-recado') || ''; sessionStorage.removeItem('dojo-sync-recado'); return t; } catch (e) { return ''; }
  }
  var SAIA_DO_GOOGLE = 'Se este computador não é seu, saia também da sua conta Google no navegador.';

  async function sairDaConta() {
    var cfg = lerCfg(); if (!ehGoogle(cfg) || saindo) return;
    var apagada = ultimoCodigo === 'apagado';
    if (!confirm(apagada
      ? 'Sair e apagar o progresso deste aparelho? A nuvem já não tem a cópia desta conta, então não dá para recuperar.'
      : 'Sair da conta ' + (cfg.email || '') + '?\n\nO seu progresso fica guardado na nuvem e é removido deste aparelho. A chave de IA e os podcasts gerados ficam só no aparelho e serão apagados.\n\n' + SAIA_DO_GOOGLE)) return;
    saindo = true; acaoEmCurso = 'sair'; msg('Enviando o que falta antes de sair…', 'ok');
    if (!apagada) {
      try {
        for (var i = 0; i < 3; i++) {
          while (emCurso) await emCurso;
          var r = await sincronizar();
          if (!r || r.tipo !== 'conflito') break;
        }
      } catch (e) { /* trata abaixo: o que não subiu fica guardado */ }
    }
    while (emCurso) await emCurso;
    if (!apagada && !tudoNaNuvem(cfg.uid) && temAlgo(lerLocal().docs)) {
      var segue = confirm('Não consegui enviar tudo para a nuvem (sem conexão?).\n\nSe sair agora, o que falta fica guardado neste aparelho e só sobe quando você entrar de novo aqui com este mesmo e-mail. Sair mesmo assim?');
      if (!segue || !guardarDaConta(cfg.uid)) {
        saindo = false; acaoEmCurso = '';
        if (congelado) return reiniciarApp('Atualizando seu progresso…');
        return msg(segue ? 'Não há espaço para guardar o que falta, então não saí. Faça um backup em arquivo.' : 'Você continua conectado.', segue ? 'erro' : 'ok');
      }
    }
    sobreposicao('Saindo…');
    esvaziar();
    deixarRecado('Você saiu e os seus dados foram removidos deste aparelho. ' + SAIA_DO_GOOGLE);
    await encerrarSessao();
    reiniciarApp('Saindo…', true);
  }

  async function excluirDados() {
    var cfg = lerCfg(); if (!ehGoogle(cfg) || saindo) return;
    if (!confirm('Excluir os seus dados da conta ' + (cfg.email || '') + '?\n\nIsso apaga PARA SEMPRE o seu progresso da nuvem e deste aparelho. Não dá para desfazer. Se usa o app em outro aparelho, saia da conta nele também.')) return;
    saindo = true; excluindo = true; acaoEmCurso = 'excluir'; clearTimeout(timer); repetir = false;
    msg('Excluindo…', 'ok');
    var fb;
    try {
      while (emCurso) await emCurso;
      fb = await contaAtual(cfg.uid);
      await comPrazo(fb.F.deleteDoc(fb.F.doc(fb.db, 'progresso', cfg.uid)), 15000);
    } catch (e) {
      saindo = false; excluindo = false; acaoEmCurso = '';
      var ef = erroFirebase(e); ef.google = true;
      return msg('Não consegui confirmar a exclusão, e nada foi apagado deste aparelho. ' + (ef.codigo === 'rede' ? 'Confira a internet e tente de novo.' : msgErro(ef)), 'erro');
    }
    var apagouLogin = true;
    try { await comPrazo(fb.A.deleteUser(fb.auth.currentUser), 8000); } catch (e) { apagouLogin = false; }
    sobreposicao('Excluindo…');
    esvaziar(); lsDel(GUARDADO + cfg.uid);
    deixarRecado('O seu progresso foi excluído da nuvem e deste aparelho.' + (apagouLogin ? ' O seu registro de login também foi apagado.' : ' O registro de login (nome e e-mail) continua no Firebase: para apagá-lo, peça a quem administra o app.'));
    await encerrarSessao();
    reiniciarApp('Excluindo…', true);
  }

  async function reenviar() {
    lsDel(K_BASE); ultimoCodigo = ''; avisouApagado = false;
    var r = await sincronizar();
    msg(r && r.erro ? msgErro(r.erro) : 'Enviei o progresso deste aparelho para a nuvem.', r && r.erro ? 'erro' : 'ok');
  }

  // ---------------------------------------------------------------- interface
  var painelAberto = false, raiz = null, acaoEmCurso = '', msgPainel = '', msgPainelTipo = '', importacao = null, mostrarColar = false, erroSdk = false, detalheAberto = false;
  var porta = null, portaHtml = '', portaMsg = '', portaRecado = '', portaDemorou = false, portaTimer = null, falhasLogin = 0, janelasFechadas = 0, vezGoogle = 0;
  var ESPERA_JANELA = 25000;
  var PRIVACIDADE = 'Ficam guardados no Firebase (do Google): o nome e o e-mail da sua conta Google e o seu progresso de estudo, inclusive os rascunhos da discursiva. O app não vê a sua senha. Quem usa o app só acessa os próprios dados; quem administra o app tem acesso técnico ao banco.';

  function semLoginNestaAba() { try { return sessionStorage.getItem('dojo-sem-login') === '1'; } catch (e) { return false; } }
  // a tela de entrada aparece para quem ainda não entrou com o Google, ou quando a entrada expirou
  function precisaPorta() {
    if (!FIREBASE || semLoginNestaAba()) return false;
    var c = lerCfg();
    return ehGoogle(c) ? ultimoCodigo === 'entrar' : true;
  }
  // "continuar sem entrar" só aparece quando o login não está funcionando, para ninguém ficar trancado do lado de fora
  function podePular() { return navigator.onLine === false || erroSdk || portaDemorou || falhasLogin > 0 || janelasFechadas > 1; }

  function botaoGoogle(atributo, rotulo) {
    var ocupado = !!acaoEmCurso;
    var texto = acaoEmCurso === 'google' ? 'Abrindo o Google…' : fbPronto ? rotulo : erroSdk ? rotulo + ' (sem conexão)' : 'Carregando…';
    return '<button type="button" class="botao botao--primario dsync-google" ' + atributo + (fbPronto && !ocupado ? '' : ' disabled') + '><span class="dsync-g" aria-hidden="true">G</span> ' + texto + '</button>';
  }

  function htmlPorta() {
    var c = lerCfg(), expirou = ehGoogle(c);
    var h = '<img src="favicon.svg" alt="" width="60" height="60"><h1 id="dporta-t">Dojô da Câmara</h1>';
    if (portaRecado) h += '<div class="dsync-msg" data-tipo="ok" role="status">' + esc(portaRecado) + '</div>';
    if (expirou) h += '<p>A sua entrada expirou neste aparelho. Entre de novo com <b>' + esc(c.email || 'a mesma conta') + '</b>.</p>';
    else {
      h += '<p>Entre com o seu <b>Gmail</b> para guardar o seu estudo. No celular e no computador, use o <b>mesmo e-mail</b>: o que você faz em um aparece no outro.</p>';
      if (c) h += '<p class="dporta-nota">Este aparelho usava a chave do GitHub. Ao entrar com o Google, o progresso daqui vai junto.</p>';
    }
    h += '<div class="dporta-acao">' + botaoGoogle('data-p="google"', expirou ? 'Entrar de novo com Google' : 'Entrar com Google') + '</div>';
    if (portaMsg) h += '<div class="dsync-msg" data-tipo="erro" role="alert">' + esc(portaMsg) + '</div>';
    if (erroSdk && !fbPronto) h += '<div class="dporta-acao"><button type="button" class="botao botao--secundario" data-p="recarregar">Tentar de novo</button></div>';
    if (portaDemorou && acaoEmCurso === 'google') h += '<p class="dporta-nota">A janela do Google não apareceu ou travou? Abra o Dojô pelo navegador (Chrome ou Safari) e entre por lá.</p>';
    if (podePular()) h += '<button type="button" class="dporta-pular" data-p="pular">Continuar sem entrar por agora</button><p class="dporta-nota">Sem entrar, o que você estudar fica só neste aparelho.</p>';
    h += '<p class="dporta-priv"><b>Seus dados.</b> ' + PRIVACIDADE + ' Em computador de outra pessoa, use “Sair da conta” (botão da nuvem) ao terminar.</p>';
    return h;
  }

  function travarApp(sim) { var a = document.querySelector('app-root'); if (a) a.inert = sim; }
  function fecharPorta() {
    if (!porta) return;
    porta.remove(); porta = null; portaHtml = ''; portaRecado = ''; portaMsg = '';
    clearTimeout(portaTimer); travarApp(false);
  }
  function atualizarPorta() {
    if (!FIREBASE || !document.body) return;
    var precisa = precisaPorta();
    if (!precisa) { if (entrando && porta) return; return fecharPorta(); } // durante o login ela só sai quando tudo der certo
    if (!porta) {
      css();
      porta = document.createElement('div'); porta.className = 'dporta';
      porta.innerHTML = '<main class="dporta-cx" role="dialog" aria-modal="true" aria-labelledby="dporta-t"></main>';
      porta.addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('[data-p]'); if (!b) return;
        var qual = b.getAttribute('data-p');
        if (qual === 'google') tocarGoogle('porta');
        else if (qual === 'recarregar') location.reload();
        else if (qual === 'pular') { try { sessionStorage.setItem('dojo-sem-login', '1'); } catch (e) { /* nada */ } entrando = false; acaoEmCurso = ''; fecharPorta(); }
      });
      document.body.appendChild(porta);
      travarApp(true);
      portaDemorou = false;
      portaTimer = setTimeout(function () { if (!fbPronto) { portaDemorou = true; atualizarPorta(); } }, 8000);
      prepararGoogle();
    }
    var h = htmlPorta();
    if (h !== portaHtml) { portaHtml = h; porta.firstChild.innerHTML = h; }
  }

  function tentativaFalhou(e) { if (e && e.codigo === 'fechou') janelasFechadas++; else falhasLogin++; }
  // Chamado DIRETO no toque da pessoa: qualquer espera antes de signInWithPopup faz o navegador bloquear a janela.
  function tocarGoogle(onde) {
    if (!fbPronto || entrando) return;
    var provedor = new fbPronto.A.GoogleAuthProvider();
    provedor.setCustomParameters({ prompt: 'select_account' });
    var janela = fbPronto.A.signInWithPopup(fbPronto.auth, provedor);
    entrando = true; acaoEmCurso = 'google'; msgPainel = ''; portaMsg = ''; portaRecado = '';
    atualizarPorta(); if (painelAberto) renderPainel();
    // a janela do Google pode ficar muda (ex.: app instalado no iPhone): depois de um tempo, libera uma saída
    var vez = ++vezGoogle;
    setTimeout(function () { if (vez === vezGoogle && acaoEmCurso === 'google') { portaDemorou = true; atualizarPorta(); } }, ESPERA_JANELA);
    var falha = function (e) {
      entrando = false; acaoEmCurso = '';
      var ef = erroFirebase(e); ef.google = true; ef.login = true;
      tentativaFalhou(ef);
      if (onde === 'painel') msg(msgErro(ef), 'erro'); else portaMsg = msgErro(ef);
      atualizarPorta();
      if (congelado) reiniciarApp('Atualizando seu progresso…');
    };
    janela.then(function (res) { acaoEmCurso = ''; return depoisDoGoogle(res.user, onde).catch(falha); }, falha);
  }

  async function depoisDoGoogle(usuario, onde) {
    var atual = lerCfg();
    if (ehGoogle(atual) && atual.uid === usuario.uid) { // a entrada tinha expirado: mesma conta, é só voltar a sincronizar
      ultimoCodigo = '';
      while (emCurso) await emCurso;
      var rv = await sincronizar();
      entrando = false;
      if (congelado) return reiniciarApp('Atualizando seu progresso…');
      var erro = rv && rv.erro ? msgErro(rv.erro) : '';
      if (onde === 'painel') msg(erro || 'Pronto, você entrou de novo.', erro ? 'erro' : 'ok');
      else portaMsg = erro;
      return atualizarPorta();
    }
    if (painelAberto) fecharPainel();
    while (emCurso) await emCurso;
    var dono = donoDoAparelho(), troca = !!dono && dono !== usuario.uid;
    if (troca) { // outra pessoa neste aparelho: nada da anterior pode aparecer nem subir para a conta desta
      if (!tudoNaNuvem(dono) && temAlgo(lerLocal().docs) && !guardarDaConta(dono)) throw ErroSync('http', 'sem espaço no aparelho para guardar o progresso da outra conta');
      esvaziar();
    }
    return perguntarGoogle(usuario, { reiniciar: troca, troca: troca });
  }


  // o SDK precisa estar carregado ANTES do toque: a janela do Google só abre se for chamada direto no clique
  function prepararGoogle() {
    if (!FIREBASE || fbPronto) return;
    erroSdk = false;
    var avisar = function () { if (painelAberto) renderPainel(); atualizarPorta(); };
    carregarFirebase().then(avisar, function () { erroSdk = true; avisar(); });
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(n) { return Number(n).toLocaleString('pt-BR'); }
  function quando(ts) {
    if (!ts) return 'nunca';
    var s = Math.round((Date.now() - ts) / 1000);
    if (s < 45) return 'agora há pouco';
    if (s < 3600) return 'há ' + Math.round(s / 60) + ' min';
    if (s < 86400) return 'há ' + Math.round(s / 3600) + ' h';
    return 'há ' + Math.round(s / 86400) + ' dia(s)';
  }

  function css() {
    if (document.getElementById('dojo-sync-css')) return;
    var st = document.createElement('style'); st.id = 'dojo-sync-css';
    st.textContent = [
      '#dojo-sync-btn{position:relative;width:44px;height:44px;flex:none;display:inline-grid;place-items:center;padding:0;border-radius:50%;border:1px solid transparent;background:transparent;color:var(--tinta,#1c1814);cursor:pointer;font-size:18px;line-height:1}',
      '#dojo-sync-btn:hover{background:var(--papel-2,#efe7d8)}',
      '#dojo-sync-btn .dsync-ponto{position:absolute;right:7px;bottom:7px;width:10px;height:10px;border-radius:50%;border:2px solid var(--papel,#f6f1e7);background:#9a9186}',
      '#dojo-sync-btn[data-estado=ok] .dsync-ponto{background:#2f7a4a}',
      '#dojo-sync-btn[data-estado=sincronizando] .dsync-ponto{background:#d99a1d}',
      '#dojo-sync-btn[data-estado=offline] .dsync-ponto{background:#d99a1d}',
      '#dojo-sync-btn[data-estado=erro] .dsync-ponto{background:#b3261e}',
      '.dsync-fundo{position:fixed;inset:0;z-index:2147483000;background:rgba(20,15,10,.55);display:flex;align-items:center;justify-content:center;padding:12px}',
      '.dsync{background:var(--cartao,#fffdf8);color:var(--texto,#3a332b);border:1px solid var(--linha,#e3d9c7);border-radius:var(--r-lg,16px);box-shadow:var(--sombra-alta,0 14px 30px -14px rgba(28,24,20,.35));width:100%;max-width:580px;max-height:92vh;overflow:auto;padding:18px 18px 22px;font:16px/1.5 var(--sans,system-ui,sans-serif)}',
      '.dsync h2{font:700 21px/1.2 var(--serifa,Georgia,serif);color:var(--tinta,#1c1814);margin:0}',
      '.dsync h3{font:700 16px/1.3 var(--sans,system-ui,sans-serif);color:var(--tinta,#1c1814);margin:20px 0 6px}',
      '.dsync p,.dsync li{margin:6px 0}.dsync ol{padding-left:20px;margin:8px 0}',
      '.dsync a{color:var(--shu,#b5372a)}',
      '.dsync-topo{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px}',
      '.dsync-x{background:none;border:1px solid var(--linha,#e3d9c7);color:inherit;border-radius:50%;width:40px;height:40px;font-size:18px;cursor:pointer}',
      '.dsync-estado{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:var(--r-md,10px);background:var(--papel-2,#efe7d8)}',
      '.dsync-estado i{width:10px;height:10px;border-radius:50%;background:#9a9186;flex:none}',
      '.dsync-estado[data-estado=ok] i{background:#2f7a4a}.dsync-estado[data-estado=sincronizando] i,.dsync-estado[data-estado=offline] i{background:#d99a1d}.dsync-estado[data-estado=erro] i{background:#b3261e}',
      '.dsync-linha{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}',
      '.dsync input[type=password],.dsync input[type=text],.dsync textarea{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--linha-forte,#cfc2ab);border-radius:var(--r-md,10px);background:var(--papel,#f6f1e7);color:inherit;font:inherit}',
      '.dsync textarea{min-height:90px;font:13px/1.4 ui-monospace,monospace}',
      '.dsync .botao{cursor:pointer;white-space:normal;max-width:100%;text-align:center}.dsync .botao[disabled]{opacity:.55;cursor:default}',
      '.dsync-msg{margin:10px 0;padding:10px 12px;border-radius:var(--r-md,10px);font-size:15px}',
      '.dsync-msg[data-tipo=ok]{background:var(--verde-fundo,#e5f1e7);color:var(--verde,#2f7a4a)}',
      '.dsync-msg[data-tipo=erro]{background:var(--erro-fundo,#f9e3df);color:var(--erro,#b3261e)}',
      '.dsync small,.dsync .suave{color:var(--suave,#6e6457);font-size:14px}',
      '.dsync-comp{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:10px 0}',
      '.dsync-comp div{border:1px solid var(--linha,#e3d9c7);border-radius:var(--r-md,10px);padding:10px}',
      '.dsync-comp b{display:block;margin-bottom:4px}',
      '.dsync-google{display:inline-flex;align-items:center;gap:10px;font-size:1.05rem}',
      '.dsync-g{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:50%;background:#fff;color:#1a73e8;font:700 16px/1 Arial,sans-serif}',
      '.dsync-outra{margin:14px 0 4px;border-top:1px solid var(--linha,#e3d9c7);padding-top:10px}.dsync-outra summary{cursor:pointer;font-weight:700;color:var(--suave,#6e6457)}',
      '.dporta{position:fixed;inset:0;z-index:2147482000;overflow:auto;display:flex;padding:20px 16px;box-sizing:border-box;background:var(--papel,#f6f1e7);color:var(--texto,#3a332b);font:16px/1.55 var(--sans,system-ui,sans-serif)}',
      '.dporta-cx{display:block;margin:auto;width:100%;max-width:430px;box-sizing:border-box;background:var(--cartao,#fffdf8);border:1px solid var(--linha,#e3d9c7);border-radius:20px;box-shadow:var(--sombra-alta,0 14px 30px -14px rgba(28,24,20,.35));padding:28px 22px 18px;text-align:center}',
      '.dporta h1{font:700 27px/1.2 var(--serifa,Georgia,serif);color:var(--tinta,#1c1814);margin:12px 0 8px}',
      '.dporta p{margin:8px 0}.dporta .botao{cursor:pointer;white-space:normal;max-width:100%;justify-content:center;text-align:center}.dporta .botao[disabled]{opacity:.55;cursor:default}',
      '.dporta-acao{margin:16px 0 8px}.dporta .dsync-google{width:100%}.dporta .dsync-msg{text-align:left}',
      '.dporta-pular{background:none;border:0;color:var(--tinta,#1c1814);text-decoration:underline;cursor:pointer;font:600 15px var(--sans,system-ui,sans-serif);padding:10px;margin-top:4px}',
      '.dporta-nota{color:var(--suave,#6e6457);font-size:14px}',
      '.dporta .dporta-priv{text-align:left;font-size:13.5px;color:var(--suave,#6e6457);border-top:1px solid var(--linha,#e3d9c7);margin-top:18px;padding-top:12px}',
      '.dsync-sobre{position:fixed;inset:0;z-index:2147483100;background:var(--papel,#f6f1e7);color:var(--tinta,#1c1814);display:flex;align-items:center;justify-content:center;font:600 20px var(--serifa,Georgia,serif)}',
      '.dsync-aviso{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:2147483200;background:var(--noite,#1d1a16);color:var(--sobre-noite,#f6f1e7);padding:12px 16px;border-radius:12px;max-width:min(92vw,520px);box-shadow:0 8px 24px rgba(0,0,0,.35);font:15px/1.4 var(--sans,system-ui,sans-serif)}',
      '@media (max-width:560px){.dsync-fundo{align-items:flex-end;padding:0}.dsync{max-height:94vh;border-radius:16px 16px 0 0}.dsync-comp{grid-template-columns:1fr}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function sobreposicao(txt) {
    css();
    var d = document.createElement('div'); d.className = 'dsync-sobre'; d.setAttribute('role', 'status'); d.textContent = txt;
    document.body.appendChild(d);
  }
  function aviso(txt) {
    css();
    var d = document.createElement('div'); d.className = 'dsync-aviso'; d.setAttribute('role', 'status'); d.textContent = txt;
    document.body.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 6000);
  }

  function inserirBotao() {
    if (document.getElementById('dojo-sync-btn')) return;
    var st = document.querySelector('header.topo .status');
    if (!st) return;
    css();
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'icone'; b.id = 'dojo-sync-btn';
    b.innerHTML = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg><i class="dsync-ponto" aria-hidden="true"></i>';
    b.addEventListener('click', abrirPainel);
    var ref = st.querySelector('button.icone');
    st.insertBefore(b, ref || null);
    atualizarBotao();
  }
  function atualizarBotao() {
    var b = document.getElementById('dojo-sync-btn'); if (!b) return;
    var t = estado.tipo;
    b.setAttribute('data-estado', t);
    var txt = t === 'ok' ? 'Progresso sincronizado' : t === 'sincronizando' ? 'Sincronizando…' : t === 'offline' ? 'Sem conexão: sincroniza quando voltar' : t === 'erro' ? 'Erro na sincronização' : 'Sincronizar progresso entre aparelhos';
    b.setAttribute('aria-label', txt); b.title = txt;
  }

  function abrirPainel() {
    if (painelAberto) return;
    css();
    painelAberto = true; msgPainel = ''; importacao = null; mostrarColar = false;
    raiz = document.createElement('div'); raiz.className = 'dsync-fundo';
    raiz.addEventListener('click', function (ev) {
      if (ev.target === raiz) return fecharPainel();
      var a = ev.target.closest && ev.target.closest('[data-acao]');
      if (a && raiz.contains(a)) acao(a.getAttribute('data-acao'), a);
    });
    document.body.appendChild(raiz);
    document.addEventListener('keydown', tecla);
    detalheAberto = false;
    renderPainel();
    prepararGoogle();
    var f = raiz.querySelector('input,button.botao'); if (f && f.focus) f.focus();
  }
  function tecla(ev) { if (ev.key === 'Escape') fecharPainel(); }
  function fecharPainel() {
    painelAberto = false;
    document.removeEventListener('keydown', tecla);
    if (raiz && raiz.parentNode) raiz.parentNode.removeChild(raiz);
    raiz = null;
  }
  function dlg(html) {
    return '<div class="dsync" role="dialog" aria-modal="true" aria-labelledby="dsync-t">' + html + '</div>';
  }
  function topo(titulo) {
    return '<div class="dsync-topo"><h2 id="dsync-t">' + titulo + '</h2><button type="button" class="dsync-x" data-acao="fechar" aria-label="Fechar">✕</button></div>';
  }
  function bloco(res) {
    return '<b>' + num(res.xp) + ' XP</b>' + num(res.cartoes) + ' cartões<br>' + num(res.questoes) + ' questões respondidas<br>' + num(res.erros) + ' no caderno de erros<br>sequência: ' + num(res.seq) + ' dia(s)';
  }

  function renderPainel() {
    if (!raiz) return;
    var cfg = lerCfg(), h = '';
    var dl0 = raiz.querySelector('.dsync'), rolagem = dl0 ? dl0.scrollTop : 0;
    var foco = raiz.querySelector('input:focus,textarea:focus'), idFoco = foco && foco.id, valFoco = foco && foco.value;
    var tokenDigitado = (raiz.querySelector('#dsync-token') || {}).value || '', colado = (raiz.querySelector('#dsync-colado') || {}).value || '', cod = (raiz.querySelector('#dsync-codigo') || {}).value || '';
    var ocupado = acaoEmCurso ? ' disabled' : '';
    h += topo(ehGoogle(cfg) ? 'Sua conta' : 'Sincronizar progresso');
    if (importacao) {
      var ag = resumo(lerLocal().docs);
      h += '<p>Esse backup foi gerado ' + (importacao.ts ? 'em ' + new Date(importacao.ts).toLocaleString('pt-BR') : 'em data desconhecida') + '. Compare antes de aplicar:</p>' +
        '<div class="dsync-comp"><div><b>Neste aparelho</b>' + bloco(ag) + '</div><div><b>No backup</b>' + bloco(resumo(importacao.docs)) + '</div></div>' +
        '<div class="dsync-linha"><button type="button" class="botao botao--primario" data-acao="imp-subst">Substituir o que há aqui pelo backup</button>' +
        '<button type="button" class="botao botao--secundario" data-acao="imp-somar">Somar ao que há aqui</button>' +
        '<button type="button" class="botao botao--secundario" data-acao="imp-cancelar">Cancelar</button></div>' +
        '<p class="suave">“Substituir” é o certo quando o backup é mais novo que este aparelho. “Somar” junta os dois históricos (XP e contadores são somados): use só se cada um tem estudos diferentes. Dá para desfazer logo depois.</p>';
      raiz.innerHTML = dlg(h); return;
    }
    // estado da nuvem
    var github = '';
    if (!cfg) {
      var intro = '<p>Hoje o progresso (XP, sequência, cartões, questões, erros, notas das provas, rascunhos da discursiva) fica só <b>neste aparelho</b>. Ligue a sincronização para o PC e o celular usarem o mesmo.</p>';
      github = '<h3>1. Crie uma chave no GitHub (uma vez só)</h3>' +
        '<ol><li><a href="' + URL_TOKEN + '" target="_blank" rel="noopener">Abrir a página de criar chave</a> (entre na sua conta, se pedir).</li>' +
        '<li>Em <b>Expiration</b>, escolha <b>No expiration</b>. A permissão <b>gist</b> já vem marcada; não marque mais nada.</li>' +
        '<li>Clique em <b>Generate token</b> e copie o código que começa com <code>ghp_</code>.</li></ol>' +
        '<h3>2. Cole a chave aqui</h3>' +
        '<input type="password" id="dsync-token" placeholder="ghp_…" autocomplete="off" autocapitalize="off" spellcheck="false">' +
        '<div class="dsync-linha"><button type="button" class="botao botao--primario" data-acao="ligar"' + ocupado + '>' + (acaoEmCurso === 'ligar' ? 'Ligando…' : 'Ligar a sincronização') + '</button></div>' +
        '<p class="suave">A chave só guarda uma cópia <b>secreta</b> do progresso num Gist da sua conta e fica salva apenas neste aparelho. Se os dois lados já tiverem progresso, eu pergunto o que fazer antes de juntar.</p>' +
        '<h3>Já ligou em outro aparelho?</h3>' +
        '<p>Cole aqui o link ou o código que o outro aparelho gerou em “Copiar link para outro aparelho”.</p>' +
        '<input type="text" id="dsync-colado" placeholder="Link ou código" autocomplete="off" spellcheck="false">' +
        '<div class="dsync-linha"><button type="button" class="botao botao--secundario" data-acao="conectar"' + ocupado + '>Conectar este aparelho</button></div>';
      if (!FIREBASE) h += intro + github;
      else h += '<p>Entre com o seu Gmail para guardar o progresso e usar o <b>mesmo e-mail</b> no PC e no celular. No app instalado no celular, se a janela do Google não abrir, entre pelo navegador.</p>' +
        '<div class="dsync-linha">' + botaoGoogle('data-acao="google"', 'Entrar com Google') + '</div>' +
        (erroSdk && !fbPronto ? '<div class="dsync-linha"><button type="button" class="botao botao--secundario" data-acao="tentar-sdk">Tentar de novo</button></div>' : '') +
        '<p class="suave">' + PRIVACIDADE + '</p>';
    } else {
      var tipo = estado.tipo === 'desligado' ? (lerMeta().ultimoSync ? 'ok' : 'sincronizando') : estado.tipo;
      var texto = tipo === 'ok' ? 'Sincronizado ' + quando(lerMeta().ultimoSync) : tipo === 'sincronizando' ? 'Sincronizando…' : (estado.msg || 'Aguardando');
      h += '<div class="dsync-estado" data-estado="' + tipo + '" role="status"><i></i><span>' + esc(texto) + '</span></div>';
      if (ehGoogle(cfg)) {
        h += '<p>Conectado como <b>' + esc(cfg.email || 'conta Google') + '</b>.</p>';
        if (ultimoCodigo === 'entrar') h += '<div class="dsync-linha">' + botaoGoogle('data-acao="google"', 'Entrar de novo com Google') + '</div>';
        if (ultimoCodigo === 'apagado') h += '<div class="dsync-linha"><button type="button" class="botao botao--secundario" data-acao="reenviar"' + ocupado + '>Enviar de novo o progresso deste aparelho</button></div>';
        h += '<p class="suave">Sincroniza sozinho ao abrir o app, depois de alguns segundos de estudo e ao sair. No outro aparelho, é só entrar com este mesmo e-mail.</p>' +
          '<div class="dsync-linha"><button type="button" class="botao botao--primario" data-acao="agora"' + ocupado + '>Sincronizar agora</button>' +
          '<button type="button" class="botao botao--secundario" data-acao="sair"' + ocupado + '>Sair da conta</button></div>' +
          '<details class="dsync-outra"' + (detalheAberto ? ' open' : '') + '><summary>Privacidade e exclusão dos dados</summary><p class="suave">' + PRIVACIDADE + ' A chave de IA não vai para a nuvem.</p>' +
          '<div class="dsync-linha"><button type="button" class="botao botao--secundario" data-acao="excluir"' + ocupado + '>Excluir meus dados</button></div></details>';
      } else {
        if (FIREBASE) h += '<p>Agora o Dojô tem login com o Google. Entre para passar o progresso deste aparelho para a sua conta.</p><div class="dsync-linha">' + botaoGoogle('data-acao="google"', 'Entrar com Google') + '</div>';
        h += '<p class="suave">Sincroniza sozinho ao abrir o app, depois de alguns segundos de estudo e ao sair. Se você estudar nos dois aparelhos antes de sincronizar, o app junta tudo sem perder nada.</p>' +
          '<div class="dsync-linha"><button type="button" class="botao botao--primario" data-acao="agora"' + ocupado + '>Sincronizar agora</button>' +
          '<button type="button" class="botao botao--secundario" data-acao="link">Copiar link para outro aparelho</button>' +
          '<button type="button" class="botao botao--secundario" data-acao="desligar">Desligar neste aparelho</button></div>' +
          '<p class="suave">O link contém a chave do GitHub: mande só para você mesmo (ex.: WhatsApp “Você”) e apague a mensagem depois.</p>';
      }
    }
    if (msgPainel) h += '<div class="dsync-msg" data-tipo="' + msgPainelTipo + '" role="status">' + esc(msgPainel) + '</div>';
    // backup manual
    h += '<h3>Backup manual</h3><p>Para guardar uma cópia ou levar o progresso sem internet.</p>' +
      '<div class="dsync-linha"><button type="button" class="botao botao--secundario" data-acao="baixar">Baixar arquivo</button>' +
      '<button type="button" class="botao botao--secundario" data-acao="copiar-codigo">Copiar código</button>' +
      '<button type="button" class="botao botao--secundario" data-acao="abrir-arquivo">Importar arquivo</button>' +
      '<button type="button" class="botao botao--secundario" data-acao="colar-codigo">Colar código</button></div>' +
      '<input type="file" id="dsync-arq" accept=".json,application/json,text/plain" hidden>';
    if (mostrarColar) h += '<textarea id="dsync-codigo" placeholder="Cole aqui o código (começa com DOJO1. ou DOJO0.)" spellcheck="false"></textarea><div class="dsync-linha"><button type="button" class="botao botao--primario" data-acao="importar-codigo">Importar</button></div>';
    var u = desfazerDisponivel();
    if (u) h += '<h3>Arrependeu?</h3><div class="dsync-linha"><button type="button" class="botao botao--secundario" data-acao="desfazer">' + (u.motivo === 'desfazer' ? 'Voltar atrás no desfazer (' : 'Desfazer a última atualização (' + esc(u.motivo || '') + ', ') + quando(u.ts) + ')</button></div>';
    raiz.innerHTML = dlg(h);
    var arq = raiz.querySelector('#dsync-arq');
    if (arq) arq.addEventListener('change', function () { if (arq.files && arq.files[0]) lerArquivo(arq.files[0]); });
    var t2 = raiz.querySelector('#dsync-token'); if (t2) t2.value = tokenDigitado;
    var c2 = raiz.querySelector('#dsync-colado'); if (c2) c2.value = colado;
    var k2 = raiz.querySelector('#dsync-codigo'); if (k2) k2.value = cod;
    var det = raiz.querySelector('.dsync-outra'); if (det) det.addEventListener('toggle', function () { detalheAberto = det.open; });
    var dl1 = raiz.querySelector('.dsync'); if (dl1) dl1.scrollTop = rolagem;
    if (idFoco) { var e = raiz.querySelector('#' + idFoco); if (e) { e.focus(); try { e.setSelectionRange(valFoco.length, valFoco.length); } catch (x) { /* nada */ } } }
  }

  function msg(texto, tipo) { msgPainel = texto; msgPainelTipo = tipo || 'ok'; renderPainel(); }

  async function copiar(txt) {
    try { await navigator.clipboard.writeText(txt); return true; } catch (e) { /* tenta o método antigo */ }
    try {
      var t = document.createElement('textarea'); t.value = txt; t.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
      document.body.appendChild(t); t.select(); var ok = document.execCommand('copy'); document.body.removeChild(t); return ok;
    } catch (e) { return false; }
  }
  async function lerArquivo(f) {
    try { importacao = await decodificar(await f.text()); renderPainel(); }
    catch (e) { msg(e.codigo === 'codigo' ? e.message : 'Não consegui ler esse arquivo.', 'erro'); }
  }

  async function acao(nome) {
    try {
      if (nome === 'fechar') return fecharPainel();
      if (nome === 'tentar-sdk') return location.reload(); // o navegador guarda a falha do import até recarregar
      if (nome === 'google') return tocarGoogle('painel'); // sem espera antes: a janela do Google precisa abrir no toque
      if (nome === 'sair') return await sairDaConta();
      if (nome === 'excluir') return await excluirDados();
      if (nome === 'reenviar') return await reenviar();
      if (nome === 'ligar') {
        var tk = (raiz.querySelector('#dsync-token') || {}).value || '';
        if (!tk.trim()) return msg('Cole a chave do GitHub primeiro.', 'erro');
        var oo = lerConexao(tk);
        if (!oo) return msg('Essa chave não parece válida. Ela começa com ghp_ e não tem espaços.', 'erro');
        fecharPainel(); return perguntarConexao(oo);
      }
      if (nome === 'conectar') {
        var o = lerConexao((raiz.querySelector('#dsync-colado') || {}).value);
        if (!o) return msg('Não reconheci esse link/código. Copie de novo em “Copiar link para outro aparelho”.', 'erro');
        fecharPainel(); return perguntarConexao(o);
      }
      if (nome === 'agora') { var rr = await sincronizar(); if (rr && rr.erro) msg(msgErro(rr.erro), 'erro'); else if (!(rr && rr.mudouLocal)) msg('Tudo sincronizado.', 'ok'); return; }
      if (nome === 'link') { var ok = await copiar(linkConexao()); return msg(ok ? 'Link copiado. Abra-o no celular.' : 'Não consegui copiar automaticamente.', ok ? 'ok' : 'erro'); }
      if (nome === 'desligar') { if (confirm('Desligar a sincronização neste aparelho? O progresso daqui continua guardado e o que está na nuvem não é apagado.')) { desligar(); prepararGoogle(); msg('Sincronização desligada neste aparelho.', 'ok'); } return; }
      if (nome === 'baixar') {
        var blob = new Blob([JSON.stringify(objetoBackup())], { type: 'application/json' });
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
        var d = new Date(), p2 = function (n) { return String(n).padStart(2, '0'); };
        a.download = 'dojo-progresso-' + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + '.json';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        return msg('Arquivo baixado.', 'ok');
      }
      if (nome === 'copiar-codigo') { var okc = await copiar(await codificar(objetoBackup())); return msg(okc ? 'Código copiado. Cole em “Colar código” no outro aparelho.' : 'Não consegui copiar automaticamente.', okc ? 'ok' : 'erro'); }
      if (nome === 'abrir-arquivo') { var f = raiz.querySelector('#dsync-arq'); if (f) f.click(); return; }
      if (nome === 'colar-codigo') { mostrarColar = !mostrarColar; renderPainel(); var k = raiz.querySelector('#dsync-codigo'); if (k) k.focus(); return; }
      if (nome === 'importar-codigo') {
        try { importacao = await decodificar((raiz.querySelector('#dsync-codigo') || {}).value); renderPainel(); }
        catch (e) { msg(e.codigo === 'codigo' ? e.message : 'Esse código parece estar incompleto ou corrompido.', 'erro'); }
        return;
      }
      if (nome === 'imp-cancelar') { importacao = null; return renderPainel(); }
      if (nome === 'imp-subst' || nome === 'imp-somar') { var bk = importacao; importacao = null; fecharPainel(); return importar(bk, nome === 'imp-somar' ? 'somar' : 'substituir'); }
      if (nome === 'desfazer') { var ud = desfazerDisponivel(); if (ud && confirm(perguntaDesfazer(ud))) desfazer(); return; }
    } catch (e) { acaoEmCurso = ''; msg(msgErro(e), 'erro'); }
  }

  // Confirmação ÚNICA para qualquer forma de conectar (chave colada, link ou código): mostra a conta do GitHub
  // (evita que um link de terceiros mande o seu progresso para outra conta) e pergunta o que fazer se os dois lados têm progresso.
  async function perguntarConexao(o) {
    css();
    var fundo = document.createElement('div'); fundo.className = 'dsync-fundo';
    fundo.innerHTML = dlg(topo('Conectar este aparelho') + '<p id="dsync-corpo">Verificando a chave no GitHub…</p><div id="dsync-res"></div>');
    document.body.appendChild(fundo);
    var corpo = fundo.querySelector('#dsync-corpo'), res = fundo.querySelector('#dsync-res'), insp = null, modo = 'somar';
    fundo.addEventListener('click', async function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-x],[data-acao]');
      if (ev.target === fundo || (b && (b.getAttribute('data-x') === 'nao' || b.getAttribute('data-acao') === 'fechar'))) { fundo.remove(); return; }
      if (!b || b.getAttribute('data-x') !== 'ok' || !insp) return;
      var r = fundo.querySelector('input[name=dsync-modo]:checked'); if (r) modo = r.value;
      b.disabled = true; b.textContent = 'Conectando…'; res.innerHTML = '';
      try {
        var rs = await ligar(insp.token, insp.id, modo, insp.mesmo);
        fundo.remove();
        if (!rs.recarrega) aviso('Conectado! Este aparelho já está sincronizado.');
      } catch (e) { b.disabled = false; b.textContent = 'Conectar'; res.innerHTML = '<div class="dsync-msg" data-tipo="erro">' + esc(msgErro(e)) + '</div>'; }
    });
    try { insp = await inspecionar(o); }
    catch (e) {
      corpo.outerHTML = '<div class="dsync-msg" data-tipo="erro">' + esc(msgErro(e)) + '</div><div class="dsync-linha"><button type="button" class="botao botao--secundario" data-x="nao">Fechar</button></div>';
      return;
    }
    var local = lerLocal().docs, temLocal = temProgresso(local), temRemoto = !!(insp.remoto && temProgresso(insp.remoto.docs));
    var h = '<p>Conta do GitHub: <b>' + esc(insp.login || 'desconhecida') + '</b>. Só continue se for a sua.</p>';
    if (insp.mesmo) h += '<p>Este aparelho já estava ligado a essa mesma cópia; vou só reconectar.</p>';
    else if (!insp.id) h += '<p>Ainda não existe cópia na nuvem: vou criar uma (secreta) e enviar o progresso deste aparelho.</p>';
    else if (temRemoto && temLocal) {
      h += '<p>Os dois lados já têm progresso. Compare:</p><div class="dsync-comp"><div><b>Neste aparelho</b>' + bloco(resumo(local)) + '</div><div><b>Na nuvem</b>' + bloco(resumo(insp.remoto.docs)) + '</div></div>' +
        '<label style="display:block;margin:6px 0"><input type="radio" name="dsync-modo" value="somar" checked> <b>Somar</b> os dois (cada aparelho teve estudos diferentes — é o caso de quem usou PC e celular separados até agora)</label>' +
        '<label style="display:block;margin:6px 0"><input type="radio" name="dsync-modo" value="nuvem"> <b>Usar só o da nuvem</b> e descartar o daqui (o daqui é uma cópia mais antiga do mesmo progresso). Dá para desfazer.</label>';
    } else if (temRemoto) h += '<p>Na nuvem há progresso (' + num(resumo(insp.remoto.docs).xp) + ' XP): vou trazê-lo para cá.</p>';
    else h += '<p>Vou enviar o progresso deste aparelho para a nuvem.</p>';
    h += '<div class="dsync-linha"><button type="button" class="botao botao--primario" data-x="ok">Conectar</button><button type="button" class="botao botao--secundario" data-x="nao">Agora não</button></div>';
    corpo.outerHTML = h;
  }

  // O que ficou guardado desta conta neste aparelho (saiu sem conexão) sobe agora, antes de qualquer outra coisa.
  async function subirGuardado(uid, remoto, etag) {
    var g = lerJSON(GUARDADO + uid);
    if (!ehObj(g) || !ehObj(g.docs)) return remoto;
    var base = ehObj(g.base) && g.base.gist === 'google:' + uid && ehObj(g.base.docs) ? g.base : { docs: {}, at: {} };
    var junto = remoto ? mesclarDocs(base, { docs: g.docs, at: g.at || {} }, remoto) : { docs: g.docs, at: g.at || {} };
    if (!remoto || !iguais(junto.docs, remoto.docs)) {
      await comPrazo(gravarDoc(uid, { app: 'dojo-camara', v: 1, ts: Date.now(), dev: novoId(), docs: junto.docs, at: junto.at }, etag), 20000);
    }
    lsDel(GUARDADO + uid);
    return { docs: junto.docs, at: junto.at };
  }

  function opcao(valor, marcado, titulo, explica) {
    return '<label style="display:block;margin:8px 0"><input type="radio" name="dsync-modo" value="' + valor + '"' + (marcado ? ' checked' : '') + '> <b>' + titulo + '</b> ' + explica + '</label>';
  }

  // op.reiniciar: o app na memória não corresponde mais ao aparelho (houve troca de conta): qualquer saída recarrega
  async function perguntarGoogle(usuario, op) {
    op = op || {};
    css();
    var fundo = document.createElement('div'); fundo.className = 'dsync-fundo';
    fundo.innerHTML = dlg(topo('Entrar com Google') + '<p id="dsync-corpo">Verificando o seu progresso na nuvem…</p><div id="dsync-res"></div>');
    document.body.appendChild(fundo);
    var corpo = fundo.querySelector('#dsync-corpo'), res = fundo.querySelector('#dsync-res');
    var decisao = null, remoto = null, terminou = false, conectando = false, reiniciar = !!op.reiniciar;
    var pergunta = '', guardadoDocs = null, guardadoAt = null; // pergunta: '' (juntar x nuvem) | 'dono' | 'guardado'
    var sair = function () {
      if (conectando) return;
      fundo.remove(); entrando = false;
      if (congelado) reiniciar = true; // algo foi aplicado aqui: a tela precisa recarregar para continuar salvando
      var p = !terminou && !ehGoogle(lerCfg()) ? carregarFirebase().then(function (fb) { return fb.A.signOut(fb.auth); }).catch(function () {}) : Promise.resolve();
      if (reiniciar) p.then(function () { reiniciarApp('Voltando…', true); });
      else atualizarPorta();
    };
    var falha = function (e) { e.google = true; e.login = true; return '<div class="dsync-msg" data-tipo="erro">' + esc(msgErro(e)) + '</div>'; };
    var concluir = async function (qual) {
      conectando = true;
      var cfgAntes = lsGet(K_CFG), baseAntes = lsGet(K_BASE), localAntes = lerLocal().docs;
      try {
        var r = await ligarGoogle(usuario, qual, remoto);
        conectando = false; terminou = true; fundo.remove(); entrando = false; falhasLogin = 0; janelasFechadas = 0; ultimoCodigo = '';
        if (reiniciar || r.recarrega || congelado) return reiniciarApp('Abrindo a sua conta…');
        atualizarPorta();
        aviso('Conectado como ' + (usuario.email || 'sua conta Google') + '. Este aparelho está sincronizado.');
      } catch (e) {
        conectando = false; falhasLogin++;
        // não fica "meio ligado" quando a primeira sincronização falha (e quem usava o GitHub continua com ele)
        if (cfgAntes == null) lsDel(K_CFG); else lsSet(K_CFG, cfgAntes);
        // se nada foi aplicado aqui, a base volta ao que era (senão a próxima tentativa acharia que já conhece essa nuvem).
        // se algo já foi aplicado, a base nova fica: ela registra o que veio da nuvem e evita somar de novo.
        if (iguais(lerLocal().docs, localAntes)) { if (baseAntes == null) lsDel(K_BASE); else lsSet(K_BASE, baseAntes); }
        else reiniciar = true;
        ultimoCodigo = '';
        defEstado('desligado');
        var c = fundo.querySelector('#dsync-corpo'); if (c) c.remove();
        res.innerHTML = falha(e) + '<div class="dsync-linha"><button type="button" class="botao botao--secundario" data-x="nao">Fechar</button></div>';
      }
    };
    var responder = async function (valor) {
      if (pergunta === 'guardado') {
        if (valor === 'meu') { // traz o que estava guardado para o aparelho e soma à conta
          var d = decidirEntrada(guardadoDocs, remoto ? remoto.docs : null, { docs: {}, at: {}, gist: '' }, 'google:' + usuario.uid);
          aplicarDocs(guardadoDocs, guardadoAt, true); lsDel(GUARDADO_SEM_CONTA); reiniciar = true;
          return concluir(d === 'perguntar' ? 'somar' : d);
        }
        return concluir(decisao); // continua guardado, sem entrar nesta conta
      }
      if (pergunta === 'dono') {
        if (valor === 'alheio') { // põe de lado e entra com o aparelho limpo
          if (!guardarSemConta(lerLocal().docs)) { res.innerHTML = '<div class="dsync-msg" data-tipo="erro">Não há espaço para guardar esse progresso à parte. Faça um backup em arquivo antes.</div>'; return; }
          esvaziar(); reiniciar = true;
          return concluir(remoto ? 'trazer' : 'enviar');
        }
        return concluir(valor === 'nuvem' ? 'nuvem' : decisao === 'perguntar' ? 'somar' : decisao);
      }
      return concluir(valor || decisao);
    };
    fundo.addEventListener('click', async function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-x],[data-acao]');
      if (ev.target === fundo || (b && (b.getAttribute('data-x') === 'nao' || b.getAttribute('data-acao') === 'fechar'))) return sair();
      if (!b || b.getAttribute('data-x') !== 'ok') return;
      var m = fundo.querySelector('input[name=dsync-modo]:checked');
      b.disabled = true; b.textContent = 'Conectando…';
      await responder(m ? m.value : '');
    });
    try {
      while (emCurso) await emCurso;
      var lido = await comPrazo(lerDoc(usuario.uid), 20000);
      remoto = lido.payload ? { docs: lido.payload.docs, at: ehObj(lido.payload.at) ? lido.payload.at : {} } : null;
      remoto = await subirGuardado(usuario.uid, remoto, lido.etag);
    } catch (e) {
      falhasLogin++;
      corpo.outerHTML = falha(erroFirebase(e)) + '<div class="dsync-linha"><button type="button" class="botao botao--secundario" data-x="nao">Fechar</button></div>';
      return;
    }
    var local = lerLocal().docs, base = lerBase();
    decisao = decidirEntrada(local, remoto ? remoto.docs : null, base, 'google:' + usuario.uid);
    // progresso feito sem login: antes de colocá-lo numa conta, confirmar de quem é
    var semDono = !lerCfg() && base.gist.indexOf('google:') !== 0 && temAlgo(local);
    var guardado = lerJSON(GUARDADO_SEM_CONTA);
    if (semDono && (decisao === 'enviar' || decisao === 'daqui-maior' || decisao === 'perguntar')) pergunta = 'dono';
    else if (!temAlgo(local) && ehObj(guardado) && temAlgo(guardado.docs)) { pergunta = 'guardado'; guardadoDocs = guardado.docs; guardadoAt = guardado.at || {}; }
    if (!pergunta && decisao !== 'perguntar') { conectando = true; corpo.textContent = decisao === 'trazer' ? 'Trazendo o seu progresso…' : 'Conectando…'; return concluir(decisao); }

    var daqui = pergunta === 'guardado' ? guardadoDocs : local;
    var h = '<p>Entrou como <b>' + esc(usuario.email || '') + '</b>.</p>' +
      (pergunta === 'dono' ? '<p>Este aparelho já tem progresso feito <b>sem login</b>. Ele é seu?</p>' :
        pergunta === 'guardado' ? '<p>Há um progresso guardado neste aparelho, feito <b>sem conta</b>. Ele é seu?</p>' :
          '<p>Este aparelho e a nuvem têm estudos diferentes:</p>') +
      '<div class="dsync-comp"><div><b>Neste aparelho</b>' + bloco(resumo(daqui)) + '</div><div><b>Na sua conta</b>' + (remoto && temAlgo(remoto.docs) ? bloco(resumo(remoto.docs)) : 'ainda não há nada') + '</div></div>';
    if (pergunta) {
      h += opcao('meu', pergunta === 'dono', 'É meu:', 'juntar à minha conta') +
        (pergunta === 'dono' && decisao === 'perguntar' ? opcao('nuvem', false, 'É uma cópia antiga:', 'usar só o da minha conta (dá para desfazer)') : '') +
        opcao('alheio', pergunta === 'guardado', 'Não é meu:', 'não colocar na minha conta (fica guardado à parte neste aparelho)');
    } else {
      h += opcao('somar', true, 'Juntar os dois', '(cada aparelho teve estudos diferentes: é o caso de quem usou PC e celular separados)') +
        opcao('nuvem', false, 'Usar só o da nuvem', 'e descartar o daqui. Dá para desfazer.');
    }
    h += '<div class="dsync-linha"><button type="button" class="botao botao--primario" data-x="ok">Continuar</button><button type="button" class="botao botao--secundario" data-x="nao">Cancelar</button></div>';
    corpo.outerHTML = h;
  }

  // ---------------------------------------------------------------- partida
  function jaConectado(o) { var c = lerCfg(); return !!(c && o && c.token === limparToken(o.t) && (!o.g || o.g === c.gist)); }

  function limparAncora() {
    if ((location.hash || '').indexOf('#sync=') !== 0) return;
    try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { /* nada */ }
  }
  // url: o newURL do evento hashchange. Numa aba já aberta, o roteador do Angular pode limpar a URL antes de o evento
  // chegar aqui (e recolocar a âncora logo depois), então não dá para confiar só em location.hash.
  function lerHashConexao(url) {
    var h = url ? (url.indexOf('#') >= 0 ? url.slice(url.indexOf('#')) : '') : (location.hash || '');
    if (h.indexOf('#sync=') !== 0) return null;
    var o = lerConexao(h.slice(1));
    limparAncora(); // a chave não fica na barra de endereço
    setTimeout(limparAncora, 300); setTimeout(limparAncora, 1500);
    return o;
  }

  function iniciar() {
    var conexao = lerHashConexao();
    if (lerCfg() && !conexao && navigator.onLine !== false) sincronizar({ inicial: true });
    else resolverPronto();
    function pronto() {
      css();
      inserirBotao();
      var recado = pegarRecado();
      portaRecado = recado;
      atualizarPorta();
      if (recado && !porta) aviso(recado);
      var pend = false;
      new MutationObserver(function () { if (pend) return; pend = true; requestAnimationFrame(function () { pend = false; inserirBotao(); }); })
        .observe(document.documentElement, { childList: true, subtree: true });
      if (conexao) { if (jaConectado(conexao)) aviso('Este aparelho já está conectado.'); else perguntarConexao(conexao); }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pronto); else pronto();

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') { if (lerCfg()) sincronizar(); }
      else {
        if (recarregarAoVoltar) { recarregarAoVoltar = false; recarregar(); return; }
        if (lerCfg() && Date.now() - ultimaTentativa > 45000) sincronizar();
      }
    });
    window.addEventListener('hashchange', function (ev) { var o = lerHashConexao(ev && ev.newURL); if (!o) return; if (jaConectado(o)) aviso('Este aparelho já está conectado.'); else perguntarConexao(o); }); // link aberto numa aba que já estava aberta
    window.addEventListener('online', function () { if (lerCfg()) sincronizar(); atualizarPorta(); });
    window.addEventListener('offline', atualizarPorta);
    // a conta mudou em OUTRA aba (entrou, saiu, trocou): esta ainda tem os dados antigos na memória e precisa recarregar sem gravar
    window.addEventListener('storage', function (ev) {
      if (!FIREBASE || ev.key !== K_CFG) return;
      var uid = function (t) { try { var c = JSON.parse(t); return c && c.tipo === 'google' ? c.uid : ''; } catch (e) { return ''; } };
      if (uid(ev.oldValue) === uid(ev.newValue)) return;
      trancado = true; congelado = true; clearTimeout(timer);
      reiniciarApp('A conta mudou em outra aba. Recarregando…', true);
    });
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* nada */ }
    if (lerCfg() && !emCurso) defEstado(lerMeta().ultimoSync ? 'ok' : 'sincronizando');
  }

  window.__dojoSync = S;
  S.abrir = abrirPainel;
  S.sincronizar = sincronizar;
  S.estado = function () { return estado; };
  S._t = { contido: contido, temAlgo: temAlgo, decidirEntrada: decidirEntrada, mesclarDocs: mesclarDocs, mesclarValor: mesclarValor, iguais: iguais, codificar: codificar, decodificar: decodificar, lerConexao: lerConexao, linkConexao: linkConexao, CHAVES: CHAVES };
  iniciar();
})();
