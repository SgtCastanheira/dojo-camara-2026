/*! Dojô — "Novidades": o que mudou em cada atualização + aviso quando chega versão nova.
 *  Fonte: DOJO/estudo-guiado/novidades.js. Para anunciar uma atualização, ACRESCENTE uma entrada no TOPO de VERSOES. */
(function () {
  'use strict';
  if (window.__dojoNovidades) return;

  var VERSOES = [
    {
      id: '2026-11-26-2', data: '26/11/2026', titulo: 'Correção importante no “Desfazer”', itens: [
        'Corrigido: num aparelho recém-conectado, “Desfazer a última atualização” podia apagar o progresso do aparelho e da nuvem. Agora esse botão não aparece quando apagaria tudo.',
        'Em aparelho sincronizado, antes de desfazer o Dojô mostra XP, cartões e questões de como está e de como vai ficar, e avisa que a nuvem e os outros aparelhos também mudam.',
        'Se você se arrepender logo em seguida, o mesmo lugar permite voltar atrás.'
      ]
    },
    {
      id: '2026-11-26', data: '26/11/2026', titulo: 'Treino com questões de concurso e correção que ensina', itens: [
        'Os treinos agora têm 358 questões de provas de concurso (antes eram 110). Elas aparecem marcadas com 📝.',
        'Lei de Licitações (14.133/2021): 29 questões reais de concurso, que antes não existiam no treino.',
        'Errou? O Dojô não entrega a resposta de cara: dá uma dica e abre o artigo da lei (ou a lição) para você ler e tentar de novo.',
        'O gabarito aparece quando você acerta ou toca em “Ver gabarito”. Vale no treino, no Modo prova, no Selecon e no Caderno de Erros.',
        'No Treino misto há o filtro “📝 Só de concursos”, e cada rodada normal traz pelo menos metade de questões de concurso.',
        'No Escriba, a lacuna errada fica marcada em vermelho sem mostrar a palavra: reescreva ou peça o gabarito.',
        'Correção: o link para conectar o celular agora funciona também numa aba que já estava aberta.',
        'Este botão ✨ mostra o que mudou e avisa quando chegar uma versão nova.'
      ]
    },
    {
      id: '2026-11-19', data: '19/11/2026', titulo: 'Seu progresso no PC e no celular', itens: [
        'Botão de nuvem no topo: sincroniza XP, cartões, questões, erros e notas entre os aparelhos pela sua conta do GitHub.',
        'Backup manual: baixar/importar arquivo ou copiar/colar um código.'
      ]
    },
    {
      id: '2026-11-18', data: '18/11/2026', titulo: 'Banco mais pesado', itens: [
        '452 questões novas, quase todas de nível avançado.',
        'As alternativas mudam de lugar a cada rodada.',
        'A correção explica por que a alternativa marcada não serve.'
      ]
    }
  ];
  var ATUAL = VERSOES[0].id, K_VISTA = 'dojo-novidades-vista', K_AVISADA = 'dojo-novidades-avisada';

  function ler(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function gravar(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sem armazenamento */ } }
  function naoVista() { return ler(K_VISTA) !== ATUAL; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function css() {
    if (document.getElementById('dojo-nov-css')) return;
    var st = document.createElement('style'); st.id = 'dojo-nov-css';
    st.textContent = [
      '#dojo-nov-btn{position:relative;width:44px;height:44px;flex:none;display:inline-grid;place-items:center;padding:0;border-radius:50%;border:1px solid transparent;background:transparent;color:var(--tinta,#1c1814);cursor:pointer;font-size:18px;line-height:1}',
      '#dojo-nov-btn:hover{background:var(--papel-2,#efe7d8)}',
      '#dojo-nov-btn .nov-ponto{position:absolute;right:7px;top:8px;width:10px;height:10px;border-radius:50%;background:var(--shu,#b5372a);border:2px solid var(--papel,#f6f1e7)}',
      '.nov-fundo{position:fixed;inset:0;z-index:2147482000;background:rgba(20,15,10,.55);display:flex;align-items:center;justify-content:center;padding:12px}',
      '.nov{background:var(--cartao,#fffdf8);color:var(--texto,#3a332b);border:1px solid var(--linha,#e3d9c7);border-radius:var(--r-lg,16px);width:100%;max-width:580px;max-height:90vh;overflow:auto;padding:18px 20px 20px;font:16px/1.5 var(--sans,system-ui,sans-serif);box-shadow:var(--sombra-alta,0 14px 30px -14px rgba(28,24,20,.35))}',
      '.nov h2{margin:0;font:700 21px/1.2 var(--serifa,Georgia,serif);color:var(--tinta,#1c1814)}',
      '.nov h3{margin:18px 0 4px;font-size:16px;color:var(--tinta,#1c1814)}',
      '.nov ul{margin:6px 0;padding-left:20px}.nov li{margin:6px 0}',
      '.nov-topo{display:flex;justify-content:space-between;align-items:center;gap:12px}',
      '.nov-x{background:none;border:1px solid var(--linha,#e3d9c7);color:inherit;border-radius:50%;width:40px;height:40px;font-size:18px;cursor:pointer}',
      '.nov-data{font-size:13px;color:var(--suave,#6e6457);text-transform:uppercase;letter-spacing:.06em}',
      '.nov-novo{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:99px;background:var(--shu,#b5372a);color:var(--sobre-shu,#fff8f0);font-size:12px;font-weight:700;text-transform:none;letter-spacing:0}',
      '.nov-rodape{margin-top:18px;padding-top:12px;border-top:1px solid var(--linha,#e3d9c7);display:flex;flex-wrap:wrap;gap:10px;align-items:center}',
      '.nov-rodape .botao{cursor:pointer}.nov-status{font-size:14px;color:var(--suave,#6e6457)}',
      '.nov-barra{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147481000;display:flex;align-items:center;gap:12px;width:max-content;max-width:calc(100vw - 24px);padding:12px 14px;border-radius:12px;background:var(--noite,#1d1a16);color:var(--sobre-noite,#f6f1e7);box-shadow:0 10px 30px rgba(0,0,0,.35);font:15px/1.4 var(--sans,system-ui,sans-serif)}',
      '.nov-barra button{cursor:pointer;border-radius:8px;border:0;padding:8px 12px;font:700 14px var(--sans,system-ui,sans-serif);background:var(--shu,#b5372a);color:#fff;white-space:nowrap}',
      '.nov-barra button.nov-fechar{background:transparent;color:inherit;padding:8px 6px}',
      // dois botões a mais no topo: em celular estreito, aperta o espaçamento para não rolar para o lado
      'header.topo .nav summary,header.topo .nav a{white-space:nowrap}',
      // menu completo em notebook: sobra pouco espaço (mais ainda com XP e sequência altos); encurta o nome e compacta os botões
      '@media (min-width:1181px) and (max-width:1535px){header.topo .marca__nome em{display:none}header.topo .status{gap:2px}header.topo .status #dojo-sync-btn,header.topo .status #dojo-nov-btn{width:34px;min-width:34px}header.topo .status button.icone{width:34px;min-width:34px}header.topo .nav{gap:0}header.topo .nav a,header.topo .nav summary{padding-left:8px;padding-right:8px}}',
      '@media (max-width:480px){header.topo .status{gap:0}header.topo .status button.icone,header.topo .status #dojo-sync-btn,header.topo .status #dojo-nov-btn{width:36px;min-width:36px}header.topo .status .pill{padding-left:8px;padding-right:8px;white-space:nowrap}header.topo .topo__linha{gap:6px}}',
      '@media (max-width:370px){header.topo .status button.icone,header.topo .status #dojo-sync-btn,header.topo .status #dojo-nov-btn{width:32px;min-width:32px}header.topo .pill .faixa-cor{display:none}}',
      '@media (max-width:560px){.nov-fundo{align-items:flex-end;padding:0}.nov{border-radius:16px 16px 0 0;max-height:92vh}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function botao() {
    if (document.getElementById('dojo-nov-btn')) return;
    var st = document.querySelector('header.topo .status'); if (!st) return;
    css();
    var b = document.createElement('button'); b.type = 'button'; b.className = 'icone'; b.id = 'dojo-nov-btn';
    b.innerHTML = '<span aria-hidden="true">✨</span>';
    b.addEventListener('click', abrir);
    var ref = st.querySelector('#dojo-sync-btn') || st.querySelector('button.icone');
    st.insertBefore(b, ref || null);
    marcar();
  }
  function marcar() {
    var b = document.getElementById('dojo-nov-btn'); if (!b) return;
    var p = b.querySelector('.nov-ponto'), nv = naoVista();
    if (nv && !p) { p = document.createElement('i'); p.className = 'nov-ponto'; p.setAttribute('aria-hidden', 'true'); b.appendChild(p); }
    if (!nv && p) p.remove();
    var t = nv ? 'Novidades (há atualização não lida)' : 'Novidades';
    b.setAttribute('aria-label', t); b.title = t;
  }

  var fundo = null;
  function tecla(e) { if (e.key === 'Escape') fechar(); }
  function fechar() { if (fundo) { fundo.remove(); fundo = null; document.removeEventListener('keydown', tecla); } }
  function abrir() {
    if (fundo) return;
    css(); tirarBarra('novidade');
    var vista = ler(K_VISTA);
    var h = '<div class="nov" role="dialog" aria-modal="true" aria-labelledby="nov-t"><div class="nov-topo"><h2 id="nov-t">✨ Novidades do Dojô</h2><button type="button" class="nov-x" data-nov="fechar" aria-label="Fechar">✕</button></div>';
    var achouVista = false;
    VERSOES.forEach(function (v) {
      if (v.id === vista) achouVista = true;
      var nova = !achouVista && v.id === ATUAL && vista !== ATUAL;
      h += '<h3>' + esc(v.titulo) + '</h3><div class="nov-data">' + esc(v.data) + (nova ? '<span class="nov-novo">novo</span>' : '') + '</div><ul>' + v.itens.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + '</ul>';
    });
    h += '<div class="nov-rodape"><button type="button" class="botao botao--secundario botao--pequeno" data-nov="procurar">Procurar atualização</button><span class="nov-status" role="status">Versão deste aparelho: ' + esc(VERSOES[0].data) + '</span></div></div>';
    fundo = document.createElement('div'); fundo.className = 'nov-fundo'; fundo.innerHTML = h;
    fundo.addEventListener('click', function (ev) {
      if (ev.target === fundo) return fechar();
      var a = ev.target.closest && ev.target.closest('[data-nov]');
      if (!a) return;
      if (a.getAttribute('data-nov') === 'fechar') fechar();
      if (a.getAttribute('data-nov') === 'procurar') procurar(fundo.querySelector('.nov-status'));
    });
    document.body.appendChild(fundo);
    document.addEventListener('keydown', tecla);
    gravar(K_VISTA, ATUAL); marcar();
    var x = fundo.querySelector('.nov-x'); if (x) x.focus();
  }

  // ---------------------------------------------------------------- barra de aviso
  function tirarBarra(tipo) { var b = document.querySelector('.nov-barra[data-tipo="' + tipo + '"]'); if (b) b.remove(); }
  function barra(tipo, texto, rotulo, acao) {
    if (document.querySelector('.nov-barra[data-tipo="' + tipo + '"]')) return;
    css();
    var d = document.createElement('div'); d.className = 'nov-barra'; d.setAttribute('data-tipo', tipo); d.setAttribute('role', 'status');
    d.innerHTML = '<span>' + esc(texto) + '</span><button type="button" class="nov-ir">' + esc(rotulo) + '</button><button type="button" class="nov-fechar" aria-label="Fechar aviso">✕</button>';
    d.querySelector('.nov-ir').addEventListener('click', function () { d.remove(); acao(); });
    d.querySelector('.nov-fechar').addEventListener('click', function () { d.remove(); });
    document.body.appendChild(d);
  }

  // ---------------------------------------------------------------- versão nova (service worker do Angular)
  var sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null, nonce = 0, pendentes = {};
  function pedir(acao) {
    return new Promise(function (ok, erro) {
      var c = sw && sw.controller; if (!c) return erro(new Error('sem service worker'));
      var n = Math.floor(Math.random() * 1e9) + (++nonce);
      var t = setTimeout(function () { delete pendentes[n]; erro(new Error('sem resposta')); }, 30000);
      pendentes[n] = function (m) { clearTimeout(t); if (m.error) erro(new Error(m.error)); else ok(m.result); };
      c.postMessage({ action: acao, nonce: n });
    });
  }
  function atualizar() {
    var seguir = function () { location.reload(); };
    pedir('ACTIVATE_UPDATE').then(seguir, seguir);
  }
  function chegouVersaoNova() { barra('versao', 'Chegou uma versão nova do Dojô.', 'Atualizar agora', atualizar); }
  function procurar(saida) {
    if (!sw || !sw.controller) { saida.textContent = 'Feche e abra o app para buscar a versão mais nova.'; return; }
    saida.textContent = 'Procurando…';
    pedir('CHECK_FOR_UPDATES').then(function (ha) {
      if (ha) { saida.textContent = 'Há uma versão nova.'; fechar(); chegouVersaoNova(); }
      else saida.textContent = 'Você já está na versão mais recente.';
    }, function () { saida.textContent = 'Não consegui verificar agora (sem internet?).'; });
  }
  var ultimaBusca = Date.now();
  if (sw) {
    sw.addEventListener('message', function (ev) {
      var m = ev.data || {};
      if (m.type === 'OPERATION_COMPLETED' && pendentes[m.nonce]) { pendentes[m.nonce](m); delete pendentes[m.nonce]; }
      else if (m.type === 'VERSION_READY') chegouVersaoNova();
    });
    // no celular o app fica aberto por dias: ao voltar para ele, confere se há versão nova (no máx. a cada 10 min)
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && sw.controller && Date.now() - ultimaBusca > 600000) {
        ultimaBusca = Date.now(); pedir('CHECK_FOR_UPDATES').then(function (ha) { if (ha) chegouVersaoNova(); }, function () {});
      }
    });
  }

  // ---------------------------------------------------------------- partida
  function pronto() {
    css();
    var pend = false;
    new MutationObserver(function () { if (pend) return; pend = true; requestAnimationFrame(function () { pend = false; botao(); }); }).observe(document.documentElement, { childList: true, subtree: true });
    botao();
    if (naoVista() && ler(K_AVISADA) !== ATUAL) {
      setTimeout(function () {
        if (!naoVista() || fundo) return;
        gravar(K_AVISADA, ATUAL);
        barra('novidade', '✨ O Dojô foi atualizado.', 'Ver o que mudou', abrir);
      }, 2500);
    }
  }
  window.__dojoNovidades = { abrir: abrir, versao: ATUAL };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pronto); else pronto();
})();
