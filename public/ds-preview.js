/* Tamaño de la vista previa para CodeIDE: botón "Tamaño" con ancho Móvil / Tablet / Escritorio / libre, "ver todo" (reduce para que
   quepa) y mostrar/ocultar la consola. Es opcional y reversible: "Auto" devuelve la vista previa exactamente a como estaba. */
(function () {
    'use strict';
    if (window.__dsPreviewSize) return;
    window.__dsPreviewSize = true;

    var S = { w: 0, fit: true, saved: null, wrapOv: null, consHidden: false, consDisp: '' };
    var PROPS = ['width', 'height', 'minHeight', 'maxWidth', 'transform', 'transformOrigin', 'margin', 'flex'];
    function $(id) { return document.getElementById(id); }

    function restoreFrame() {
        var o = S.saved;
        if (o && o.f) { PROPS.forEach(function (p) { o.f.style[p] = o[p]; }); }
        S.saved = null;
        var wrap = $('runframe-wrap');
        if (wrap && S.wrapOv !== null) wrap.style.overflow = S.wrapOv;
        S.wrapOv = null;
    }
    function apply() {
        var wrap = $('runframe-wrap'), frame = $('runframe');
        if (!wrap || !frame) return;
        if (S.w === 0) { restoreFrame(); return; }
        if (!S.saved || S.saved.f !== frame) {
            var o = { f: frame };
            PROPS.forEach(function (p) { o[p] = frame.style[p]; });
            S.saved = o;
        }
        if (S.wrapOv === null) S.wrapOv = wrap.style.overflow;
        var W = S.w, cw = wrap.clientWidth, ch = wrap.clientHeight, f = frame.style;
        f.flex = 'none'; f.maxWidth = 'none'; f.width = W + 'px';
        if (S.fit && cw > 0 && W > cw) {
            var s = cw / W, h = Math.ceil(ch / s) + 'px';
            f.height = h; f.minHeight = h; f.margin = '0';
            f.transformOrigin = '0 0'; f.transform = 'scale(' + s + ')';
            wrap.style.overflow = 'hidden';
        } else {
            f.height = '100%'; f.minHeight = '100%'; f.transform = ''; f.transformOrigin = '';
            f.margin = W < cw ? '0 auto' : '0';
            wrap.style.overflow = 'auto';
        }
    }
    function setConsole(hidden) {
        var c = $('pcons');
        if (!c) return;
        if (hidden && !S.consHidden) S.consDisp = c.style.display;
        c.style.display = hidden ? 'none' : S.consDisp;
        S.consHidden = hidden;
    }
    function resetAll() { S.w = 0; apply(); if (S.consHidden) setConsole(false); paint(); }

    // ── Panel ──
    var pop = null, slider = null, fitBox = null, consBtn = null, presetBtns = [];
    var PRESETS = [['Auto', 0], ['Móvil', 390], ['Tablet', 820], ['Escritorio', 1280]];
    function el(tag, css, text) {
        var e = document.createElement(tag);
        if (css) e.style.cssText = css;
        if (text != null) e.textContent = text;
        return e;
    }
    function paint() {
        presetBtns.forEach(function (b) {
            var on = Number(b.dataset.w) === S.w;
            b.style.background = on ? '#5b8cff' : '#1f2a4d';
            b.style.color = on ? '#071030' : '#e8ecff';
        });
        if (slider) slider.value = S.w || 1024;
        if (fitBox) fitBox.checked = S.fit;
        if (consBtn) consBtn.textContent = S.consHidden ? 'Mostrar consola' : 'Ocultar consola';
        var lab = $('ds-pv-wlab');
        if (lab) lab.textContent = S.w ? S.w + ' px' : 'Auto';
    }
    function build() {
        pop = el('div', 'position:fixed;top:64px;right:12px;width:min(320px,92vw);box-sizing:border-box;z-index:2147483000;background:#121a33;color:#e8ecff;border:1px solid #243058;border-radius:16px;padding:14px;display:none;flex-direction:column;gap:12px;font:500 13px system-ui,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.5)');
        pop.id = 'ds-pv-pop';
        var head = el('div', 'display:flex;justify-content:space-between;align-items:center');
        head.appendChild(el('span', 'font-weight:700;font-size:14px', 'Tamaño de la vista'));
        head.appendChild(el('span', 'color:#9aa6d1', '')).id = 'ds-pv-wlab';
        pop.appendChild(head);
        var row = el('div', 'display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px');
        PRESETS.forEach(function (p) {
            var b = el('button', 'border:0;border-radius:10px;min-height:44px;font:600 12px system-ui,sans-serif;cursor:pointer', p[0]);
            b.type = 'button'; b.dataset.w = String(p[1]);
            b.onclick = function () { S.w = p[1]; apply(); paint(); };
            presetBtns.push(b); row.appendChild(b);
        });
        pop.appendChild(row);
        slider = el('input', 'width:100%;min-height:44px');
        slider.type = 'range'; slider.min = '320'; slider.max = '1920'; slider.step = '10';
        slider.setAttribute('aria-label', 'Ancho de la vista previa');
        slider.oninput = function () { S.w = Number(slider.value); apply(); paint(); };
        pop.appendChild(slider);
        var lf = el('label', 'display:flex;align-items:center;gap:10px;min-height:44px;color:#c9d2f5');
        fitBox = el('input'); fitBox.type = 'checkbox'; fitBox.checked = true;
        fitBox.onchange = function () { S.fit = fitBox.checked; apply(); };
        lf.appendChild(fitBox);
        lf.appendChild(document.createTextNode('Ver todo (reducir para que quepa)'));
        pop.appendChild(lf);
        consBtn = el('button', 'border:0;border-radius:10px;min-height:44px;background:#1f2a4d;color:#e8ecff;font:600 13px system-ui,sans-serif;cursor:pointer', 'Ocultar consola');
        consBtn.type = 'button';
        consBtn.onclick = function () { setConsole(!S.consHidden); paint(); };
        pop.appendChild(consBtn);
        document.body.appendChild(pop);
        paint();
    }
    function toggle(ev) {
        if (ev) { ev.preventDefault(); ev.stopPropagation(); }
        if (!pop) build();
        pop.style.display = pop.style.display === 'none' ? 'flex' : 'none';
    }
    document.addEventListener('pointerdown', function (ev) {
        if (pop && pop.style.display !== 'none' && !pop.contains(ev.target) && !(ev.target.closest && ev.target.closest('.ds-pv-btn'))) pop.style.display = 'none';
    });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && pop) pop.style.display = 'none'; });

    // ── Botones: uno en la barra de la vista previa y otro en el flotante de pantalla completa ──
    function makeBtn(model) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'ds-pv-btn' + (model && model.className ? ' ' + model.className : '');
        b.textContent = '⤢'; b.title = 'Tamaño de la vista'; b.setAttribute('aria-label', 'Tamaño de la vista previa');
        b.onclick = toggle;
        return b;
    }
    function ensureButtons() {
        var bar = $('runbar'), fab = $('pv-fab');
        if (bar && !bar.querySelector('.ds-pv-btn')) {
            var ref = $('run-full') || bar.querySelector('button');
            var b = makeBtn(ref), exit = $('run-exit');
            if (exit && exit.parentNode === bar) bar.insertBefore(b, exit); else bar.appendChild(b);
        }
        if (fab && !fab.querySelector('.ds-pv-btn')) {
            var b2 = makeBtn(null);
            fab.insertBefore(b2, fab.firstChild);
        }
    }
    function modalVisible() {
        var m = $('runmodal');
        return !!m && getComputedStyle(m).display !== 'none';
    }
    var tick = 0;
    setInterval(function () {
        try {
            ensureButtons();
            if (!modalVisible() && (S.w || S.consHidden)) { resetAll(); if (pop) pop.style.display = 'none'; }
            else if (S.w && S.fit && (++tick % 2 === 0)) apply();   // se reajusta si cambia el tamaño de pantalla
        } catch (e) { /* nunca romper la app */ }
    }, 600);
    window.addEventListener('resize', function () { try { if (S.w) apply(); } catch (e) {} });
    window.DsPreviewSize = { set: function (w) { S.w = Number(w) || 0; apply(); paint(); }, reset: resetAll };
})();
