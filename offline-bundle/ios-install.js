/* GlimmerKeys — iOS Safari "Add to Home Screen" mini guide (self-contained, no app changes) */
(function () {
  'use strict';
  var KEY = 'gk_ios_install_dismissed';

  function dismissed() {
    try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; }
  }
  function remember() {
    try { localStorage.setItem(KEY, '1'); } catch (e) {}
  }

  var ua = navigator.userAgent || '';
  var preview = false;
  try { preview = new URLSearchParams(location.search).get('previewIosInstall') === '1'; } catch (e) {}

  var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Electron|Chrome|Chromium|Android/.test(ua);
  var standalone = window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);

  if (!preview && (!isIOS || !isSafari || standalone)) return;
  if (dismissed()) return;

  function show() {
    if (dismissed() || document.getElementById('gk-ios-install')) return;

    var style = document.createElement('style');
    style.id = 'gk-ios-install-style';
    style.textContent =
      '#gk-ios-install{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:2147483000;' +
      'max-width:420px;margin:0 auto;box-sizing:border-box;background:#070b16;color:#e8eefc;' +
      'border:1px solid rgba(125,255,224,.45);border-radius:18px;padding:16px 16px 14px;' +
      'box-shadow:0 12px 40px rgba(0,0,0,.55),0 0 0 1px rgba(125,255,224,.08);' +
      'font-family:Inter,system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.45;' +
      'opacity:0;transform:translateY(16px);transition:opacity .28s ease,transform .28s ease}' +
      '#gk-ios-install.gk-in{opacity:1;transform:translateY(0)}' +
      '#gk-ios-install *{box-sizing:border-box}' +
      '#gk-ios-install .gk-title{font-family:Syne,Inter,sans-serif;font-weight:700;font-size:18px;color:#fff;margin:0 36px 4px 0}' +
      '#gk-ios-install .gk-sub{margin:0 0 12px;color:#a9b4cc;font-size:13px}' +
      '#gk-ios-install ol{list-style:none;margin:0 0 14px;padding:0}' +
      '#gk-ios-install li{display:flex;align-items:flex-start;gap:10px;margin:0 0 8px}' +
      '#gk-ios-install .gk-n{flex:0 0 24px;width:24px;height:24px;border-radius:50%;background:#7dffe0;color:#070b16;' +
      'font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;margin-top:1px}' +
      '#gk-ios-install b{color:#fff;font-weight:600}' +
      '#gk-ios-install .gk-x{position:absolute;top:8px;right:8px;width:32px;height:32px;border:0;border-radius:50%;' +
      'background:transparent;color:#a9b4cc;font-size:22px;line-height:1;cursor:pointer}' +
      '#gk-ios-install .gk-x:hover{color:#7dffe0}' +
      '#gk-ios-install .gk-ok{display:block;width:100%;border:1px solid #7dffe0;border-radius:12px;background:#7dffe0;color:#070b16;' +
      'font-family:Inter,sans-serif;font-weight:700;font-size:15px;padding:10px 14px;cursor:pointer}' +
      '@media (prefers-reduced-motion:reduce){#gk-ios-install{transition:none}}';
    document.head.appendChild(style);

    var card = document.createElement('div');
    card.id = 'gk-ios-install';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Use GlimmerKeys like an app');
    card.innerHTML =
      '<button type="button" class="gk-x" aria-label="Close">&times;</button>' +
      '<p class="gk-title">Use GlimmerKeys like an app</p>' +
      '<p class="gk-sub">Install on your Home Screen for full-screen play.</p>' +
      '<ol>' +
      '<li><span class="gk-n">1</span><span>Tap the <b>Share</b> icon (square with upward arrow) in Safari</span></li>' +
      '<li><span class="gk-n">2</span><span>Scroll down and tap <b>Add to Home Screen</b></span></li>' +
      '<li><span class="gk-n">3</span><span>Tap <b>Add</b> in the top-right corner</span></li>' +
      '</ol>' +
      '<button type="button" class="gk-ok">Got it</button>';
    document.body.appendChild(card);
    requestAnimationFrame(function () { requestAnimationFrame(function () { card.classList.add('gk-in'); }); });

    function close() {
      remember();
      card.classList.remove('gk-in');
      setTimeout(function () {
        if (card.parentNode) card.parentNode.removeChild(card);
        if (style.parentNode) style.parentNode.removeChild(style);
      }, 300);
    }
    card.querySelector('.gk-x').addEventListener('click', close);
    card.querySelector('.gk-ok').addEventListener('click', close);
  }

  function start() { setTimeout(show, 1500); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
