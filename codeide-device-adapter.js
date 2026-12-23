/*
 * CodeIDE Device Adapter (capa 3) — funciona en Node, en el navegador y dentro de Capacitor (sin dependencias)
 * ---------------------------------------------------------------------------
 * Convierte "qué pantalla tiene este dispositivo ahora mismo" en decisiones concretas de diseño:
 *   classifyDevice(métricas)  → perfil: clase de ancho/alto (compact/medium/expanded/large/xlarge), factor de forma
 *                                (phone, foldable, tablet-small, tablet, desktop), orientación, postura del plegable,
 *                                densidad, tamaño mínimo de toque, tipografía, columnas, navegación, zonas seguras
 *   planLayout(perfil)        → cómo se presenta cada superficie (menú lateral, panel inferior, paleta de comandos,
 *                                paneles web, notificaciones…): cajón, hoja inferior, anclado, pantalla completa…
 *   cssVariables / cssText    → variables CSS (--ci-*) para el IDE y para los paneles de los plugins
 *   adaptWebviewHtml          → inyecta viewport, zonas seguras y objetivos táctiles en el HTML de un plugin SIN scripts
 *   createDeviceWatcher       → recalcula al girar/plegar/abrir el teclado, con histéresis para que el diseño no parpadee
 *   browserMetrics/attachBrowser → lectura real en navegador/Capacitor (visualViewport, matchMedia, env(safe-area-*))
 *   installDeviceAdapter      → mejora el MobileLayoutTranslator de la capa 1 con este perfil
 * Unidades: todas las medidas son dp = píxeles CSS.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.CodeIDEDeviceAdapter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const VERSION = '0.1.0';
  const num = (v, d, lo, hi) => { try { v = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN; } catch (_) { v = NaN; } if (!Number.isFinite(v) || v === '') return d; return Math.min(hi, Math.max(lo, v)); };
  // Copia solo los campos conocidos; un getter que lance o un valor raro nunca debe tumbar el cálculo
  const KEYS = ['width', 'height', 'dpr', 'pointer', 'hover', 'fontScale', 'keyboardHeight', 'insets', 'posture', 'foldable', 'platform', 'darkMode', 'reducedMotion'];
  const safeCopy = (raw, keys) => { const o = {}; if (raw && typeof raw === 'object') for (const k of keys) { try { o[k] = raw[k]; } catch (_) {} } return o; };
  const WIDTH = [['compact', 0], ['medium', 600], ['expanded', 840], ['large', 1200], ['xlarge', 1600]];
  const HEIGHT = [['compact', 0], ['medium', 480], ['expanded', 900]];

  // Elige la clase de un valor. Con "prev" (clase anterior) exige pasar el borde por más de `h` dp para cambiar: evita parpadeo.
  function pickClass(value, table, prev, h) {
    let idx = 0; for (let i = 0; i < table.length; i++) if (value >= table[i][1]) idx = i;
    if (prev) {
      const p = table.findIndex((t) => t[0] === prev);
      if (p >= 0 && p !== idx) { const edge = idx > p ? table[p + 1][1] : table[p][1]; if (Math.abs(value - edge) < h) idx = p; }
    }
    return table[idx][0];
  }

  function normalizeMetrics(raw) {
    const r = safeCopy(raw, KEYS);
    const ins = safeCopy(r.insets, ['top', 'right', 'bottom', 'left']);
    const posture = ['flat', 'half-opened', 'tabletop', 'book'].includes(r.posture) ? r.posture : 'flat';
    return {
      width: num(r.width, 800, 100, 10000), height: num(r.height, 600, 100, 10000), dpr: num(r.dpr, 1, 0.5, 6),
      pointer: ['coarse', 'fine', 'none'].includes(r.pointer) ? r.pointer : 'coarse', hover: r.hover === true,
      fontScale: num(r.fontScale, 1, 0.5, 3), keyboardHeight: num(r.keyboardHeight, 0, 0, 5000),
      insets: { top: num(ins.top, 0, 0, 400), right: num(ins.right, 0, 0, 400), bottom: num(ins.bottom, 0, 0, 400), left: num(ins.left, 0, 0, 400) },
      foldable: r.foldable === true || posture !== 'flat', posture, platform: typeof r.platform === 'string' ? r.platform.slice(0, 20) : 'unknown',
      darkMode: r.darkMode === true, reducedMotion: r.reducedMotion === true
    };
  }

  function classifyDevice(raw, prev) {
    const m = normalizeMetrics(raw), h = 24;
    const shortest = Math.min(m.width, m.height), longest = Math.max(m.width, m.height);
    const widthClass = pickClass(m.width, WIDTH, prev && prev.widthClass, h), heightClass = pickClass(m.height, HEIGHT, prev && prev.heightClass, h);
    const orientation = m.width >= m.height ? 'landscape' : 'portrait';
    let formFactor;
    if (m.pointer === 'fine' && m.hover && shortest >= 700) formFactor = 'desktop';
    else if (m.foldable && shortest >= 360 && (m.posture !== 'flat' || shortest >= 600)) formFactor = 'foldable';
    else if (shortest < 600) formFactor = 'phone'; else if (shortest < 840) formFactor = 'tablet-small'; else formFactor = 'tablet';
    const density = m.dpr <= 0.75 ? 'ldpi' : m.dpr <= 1 ? 'mdpi' : m.dpr <= 1.5 ? 'hdpi' : m.dpr <= 2 ? 'xhdpi' : m.dpr <= 3 ? 'xxhdpi' : 'xxxhdpi';
    const fs = Math.min(2, Math.max(1, m.fontScale));
    const touchBase = m.pointer === 'fine' ? 32 : 48;
    const minTouchTarget = Math.round(touchBase * (1 + (fs - 1) * 0.5));
    const baseFont = Math.round(16 * Math.min(2, Math.max(0.85, m.fontScale)));
    const spacing = { compact: 12, medium: 16, expanded: 20, large: 24, xlarge: 24 }[widthClass];
    const columns = { compact: 1, medium: 2, expanded: 3, large: 4, xlarge: 4 }[widthClass];
    const sideBySide = widthClass === 'expanded' || widthClass === 'large' || widthClass === 'xlarge' || (widthClass === 'medium' && (orientation === 'landscape' || m.posture === 'book'));
    const panes = widthClass === 'large' || widthClass === 'xlarge' ? 3 : sideBySide ? 2 : 1;
    const landscapePhone = formFactor === 'phone' && heightClass === 'compact';
    const navigation = landscapePhone ? 'rail' : formFactor === 'desktop' || widthClass === 'large' || widthClass === 'xlarge' ? 'drawer-permanent'
      : widthClass === 'expanded' ? 'rail-expanded' : (widthClass === 'medium' || landscapePhone) ? 'rail' : 'bottom-bar';
    return Object.freeze({
      version: VERSION, width: m.width, height: m.height, shortest, longest, usableHeight: Math.max(0, m.height - m.keyboardHeight), keyboardOpen: m.keyboardHeight > 80,
      widthClass, heightClass, orientation, formFactor, posture: m.posture, foldable: m.foldable, landscapePhone, density, dpr: m.dpr,
      pointer: m.pointer, hover: m.hover, touch: m.pointer !== 'fine' || !m.hover, minTouchTarget, baseFont, spacing, columns, panes, navigation,
      safeArea: Object.freeze({ ...m.insets }), platform: m.platform, darkMode: m.darkMode, reducedMotion: m.reducedMotion
    });
  }

  // Cómo se muestra cada superficie del IDE en este perfil
  function planLayout(p) {
    const c = p.widthClass === 'compact', md = p.widthClass === 'medium', ex = p.widthClass === 'expanded', big = p.widthClass === 'large' || p.widthClass === 'xlarge';
    const land = p.orientation === 'landscape';
    const surfaces = {
      editor: { mode: 'fill', readableWidth: big ? 'min(100%, 1100px)' : '100%' },
      primarySidebar: c ? { mode: 'drawer-modal', width: 'min(86vw, 360px)', swipeToOpen: true }
        : md && !land ? { mode: 'drawer-modal', width: '320px', swipeToOpen: true } : { mode: 'docked-left', width: ex ? '300px' : '320px', resizable: true },
      secondarySidebar: p.panes >= 3 ? { mode: 'docked-right', width: '320px', resizable: true } : c ? { mode: 'full-screen-route' } : { mode: 'drawer-modal', side: 'right', width: '320px' },
      bottomPanel: p.landscapePhone ? { mode: 'side-sheet', side: 'right', width: '45%', resizable: true }
        : c ? { mode: 'bottom-sheet', height: '55%', snapPoints: [30, 55, 90], resizable: true }
        : md && !land ? { mode: 'bottom-sheet', height: '45%', snapPoints: [30, 45, 85], resizable: true } : { mode: 'docked-bottom', height: big ? '30%' : '38%', resizable: true },
      webviewPanel: c ? { mode: 'full-screen-route', backButton: true } : { mode: 'editor-tab', split: p.panes >= 2 },
      commandPalette: c ? { mode: 'top-sheet', width: '100%', maxHeightPct: p.keyboardOpen ? 100 : 70 } : { mode: 'centered-dialog', width: '560px' },
      quickPick: c ? { mode: 'bottom-sheet', maxHeightPct: p.keyboardOpen ? 90 : 60 } : { mode: 'popover', width: '480px' },
      contextMenu: c || p.touch ? { mode: 'bottom-sheet', rowHeight: p.minTouchTarget } : { mode: 'popover' },
      notifications: c ? { mode: 'snackbar-bottom', avoidBottomBar: true, maxLines: 3 } : { mode: 'toast-corner', corner: 'bottom-right', maxLines: 5 },
      statusBar: c || p.landscapePhone ? { mode: 'compact-single-line', overflow: 'sheet' } : { mode: 'full-width' },
      activityBar: p.navigation === 'bottom-bar' ? { mode: 'bottom-bar', maxItems: 5, overflow: 'more-sheet' } : p.navigation === 'rail' ? { mode: 'rail', width: '72px' } : { mode: p.navigation, width: p.navigation === 'drawer-permanent' ? '280px' : '88px' }
    };
    return Object.freeze({ navigation: p.navigation, panes: p.panes, minTouchTarget: p.minTouchTarget, surfaces });
  }

  function cssVariables(p) {
    const px = (n) => `${n}px`;
    return {
      '--ci-touch-min': px(p.minTouchTarget), '--ci-font': px(p.baseFont), '--ci-gap': px(p.spacing), '--ci-columns': String(p.columns),
      '--ci-safe-top': `max(${px(p.safeArea.top)}, env(safe-area-inset-top, 0px))`, '--ci-safe-right': `max(${px(p.safeArea.right)}, env(safe-area-inset-right, 0px))`,
      '--ci-safe-bottom': `max(${px(p.safeArea.bottom)}, env(safe-area-inset-bottom, 0px))`, '--ci-safe-left': `max(${px(p.safeArea.left)}, env(safe-area-inset-left, 0px))`,
      '--ci-usable-height': px(p.usableHeight)
    };
  }
  const cssText = (p) => `:root{${Object.entries(cssVariables(p)).map(([k, v]) => `${k}:${v}`).join(';')}}`;

  // Adapta el HTML de un panel web de plugin: viewport, zonas seguras, toques cómodos. No inyecta scripts (respeta las CSP estrictas).
  function adaptWebviewHtml(html, p, opts) {
    html = String(html == null ? '' : html); opts = opts || {};
    if (/data-codeide-adapted/i.test(html)) return html;
    const fullBleed = opts.fullBleed !== undefined ? !!opts.fullBleed : p.widthClass !== 'large' && p.widthClass !== 'xlarge';
    const meta = /<meta[^>]+name\s*=\s*["']?viewport/i.test(html) ? '' : '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';
    const rules = [
      cssText(p),
      'html{-webkit-text-size-adjust:100%;text-size-adjust:100%}',
      ':where(img,video,canvas,svg,iframe){max-width:100%}',
      ':where(pre,table){max-width:100%;overflow-x:auto}',
      ':where(button,[role=button],select,textarea,summary,input:not([type=checkbox]):not([type=radio]):not([type=range])){min-height:var(--ci-touch-min)}',
      ':where(a,button,[role=button],input,select,summary){touch-action:manipulation;-webkit-tap-highlight-color:transparent}'
    ];
    if (fullBleed) rules.push(':where(body){padding-left:var(--ci-safe-left);padding-right:var(--ci-safe-right);padding-bottom:var(--ci-safe-bottom)}');
    if (p.reducedMotion) rules.push('*,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important}');
    const block = `${meta}<style data-codeide-adapted>${rules.join('')}</style>`;
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (t) => t + block);
    if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (t) => `${t}<head>${block}</head>`);
    return `<head>${block}</head>${html}`;
  }

  // Vigilante: recalcula cuando cambia la pantalla; avisa solo si el diseño realmente cambia
  function createDeviceWatcher({ read, onChange, debounceMs = 120, setTimer = setTimeout, clearTimer = clearTimeout }) {
    if (typeof read !== 'function') throw new TypeError('read() is required');
    let current = null, timer = null;
    const keyOf = (p) => [p.widthClass, p.heightClass, p.formFactor, p.orientation, p.posture, p.minTouchTarget, p.baseFont, p.navigation, p.keyboardOpen, p.safeArea.top, p.safeArea.bottom, p.safeArea.left, p.safeArea.right, p.darkMode, p.reducedMotion].join('|');
    const evaluate = () => { timer = null; const next = classifyDevice(read(), current); if (!current || keyOf(next) !== keyOf(current)) { current = next; if (typeof onChange === 'function') onChange(next, planLayout(next)); } return current; };
    return { update() { if (timer !== null) clearTimer(timer); timer = setTimer(evaluate, debounceMs); }, flush() { if (timer !== null) clearTimer(timer); return evaluate(); }, get profile() { return current; }, dispose() { if (timer !== null) clearTimer(timer); timer = null; } };
  }

  // Lectura real en navegador / Capacitor
  function browserMetrics(win) {
    win = win || (typeof window !== 'undefined' ? window : null);
    if (!win) throw new Error('browserMetrics needs a window (browser or Capacitor WebView)');
    const vv = win.visualViewport, mm = (q) => !!(win.matchMedia && win.matchMedia(q).matches), doc = win.document;
    const width = Math.round((vv && vv.width) || win.innerWidth), height = Math.round(win.innerHeight);
    const keyboardHeight = vv ? Math.max(0, Math.round(win.innerHeight - vv.height - (vv.offsetTop || 0))) : 0;
    let insets = { top: 0, right: 0, bottom: 0, left: 0 };
    try {
      const probe = doc.createElement('div'); probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
      doc.body.appendChild(probe); const cs = win.getComputedStyle(probe);
      insets = { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 }; doc.body.removeChild(probe);
    } catch (_) {}
    let fontScale = 1; try { fontScale = (parseFloat(win.getComputedStyle(doc.documentElement).fontSize) || 16) / 16; } catch (_) {}
    const posture = mm('(horizontal-viewport-segments: 2)') ? 'book' : mm('(vertical-viewport-segments: 2)') ? 'tabletop' : 'flat';
    let platform = 'web'; try { if (win.Capacitor && win.Capacitor.getPlatform) platform = win.Capacitor.getPlatform(); } catch (_) {}
    return { width, height, dpr: win.devicePixelRatio || 1, pointer: mm('(pointer: coarse)') ? 'coarse' : mm('(pointer: fine)') ? 'fine' : 'none', hover: mm('(hover: hover)'),
      fontScale, keyboardHeight, insets, posture, foldable: posture !== 'flat', platform, darkMode: mm('(prefers-color-scheme: dark)'), reducedMotion: mm('(prefers-reduced-motion: reduce)') };
  }
  function attachBrowser({ onChange, win, debounceMs } = {}) {
    win = win || window; const watcher = createDeviceWatcher({ read: () => browserMetrics(win), onChange, debounceMs });
    const bump = () => watcher.update(); const targets = [[win, 'resize'], [win, 'orientationchange']];
    if (win.visualViewport) targets.push([win.visualViewport, 'resize'], [win.visualViewport, 'scroll']);
    for (const [t, e] of targets) t.addEventListener(e, bump);
    const mqs = ['(orientation: portrait)', '(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)'].map((q) => win.matchMedia && win.matchMedia(q)).filter(Boolean);
    for (const q of mqs) { if (q.addEventListener) q.addEventListener('change', bump); }
    watcher.flush();
    return { watcher, dispose() { for (const [t, e] of targets) t.removeEventListener(e, bump); for (const q of mqs) { if (q.removeEventListener) q.removeEventListener('change', bump); } watcher.dispose(); } };
  }

  // Mejora el MobileLayoutTranslator de la capa 1 con el perfil completo (devuelve una función para deshacerlo)
  function installDeviceAdapter(runtime, { read } = {}) {
    const t = runtime && runtime.layoutTranslator; if (!t || typeof t.classify !== 'function') throw new Error('runtime.layoutTranslator not found');
    const original = t.classify.bind(t); let prev = null;
    t.classify = function (device) {
      const base = original(device || {}); const prof = classifyDevice(Object.assign({}, read ? read() : {}, device || {}, { pointer: device && device.touch === false ? 'fine' : undefined }), prev); prev = prof;
      return Object.assign({}, base, { kind: prof.formFactor === 'phone' ? 'phone' : prof.widthClass === 'medium' ? 'small-tablet' : prof.formFactor === 'desktop' ? 'desktop' : 'tablet', compact: prof.widthClass === 'compact', touch: prof.touch, deviceProfile: prof, layoutPlan: planLayout(prof) });
    };
    return () => { t.classify = original; };
  }

  return { VERSION, classifyDevice, normalizeMetrics, planLayout, cssVariables, cssText, adaptWebviewHtml, createDeviceWatcher, browserMetrics, attachBrowser, installDeviceAdapter, WIDTH_CLASSES: WIDTH.map((x) => x[0]) };
});
