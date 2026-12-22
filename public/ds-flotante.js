/* Ventanas flotantes para CodeIDE.
   - Mejora el panel de video que ya existe (#video-panel): se agranda/achica con los dedos o con la esquina, y el marco de arriba se puede ocultar.
   - MiFlotante.abrir({tipo:'web'|'img'|'video', url, titulo}): ventanas flotantes para sitios web y fotos, con el mismo manejo.
   - Pegar un link de YouTube en el navegador interno lo abre en el video flotante.
   Todo es opcional: si algo falla, la app sigue funcionando como antes. */
(function () {
    'use strict';
    if (window.MiFlotante) return;

    var Z = 2147482000, cuenta = 0;
    function base() { return (window.MI_SERVIDOR_BASE || 'https://mi-servidor-v2.onrender.com').replace(/\/+$/, ''); }
    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    function ls(k, v) {
        try {
            if (v === undefined) return JSON.parse(localStorage.getItem('ds_fl1_' + k));
            localStorage.setItem('ds_fl1_' + k, JSON.stringify(v));
        } catch (e) { /* sin almacenamiento */ }
        return null;
    }
    function el(tag, css, text) {
        var e = document.createElement(tag);
        if (css) e.style.cssText = css;
        if (text != null) e.textContent = text;
        return e;
    }
    function aviso(t) { try { if (typeof window.toast === 'function') window.toast(t); } catch (e) { /* nada */ } }

    // ── Gestos: 1 dedo mueve, 2 dedos agrandan/achican (separar = más grande, juntar = más chico) ──
    function gestos(box, hit, cfg) {
        var pts = {}, g = null;
        function init() {
            var ids = Object.keys(pts), r = box.getBoundingClientRect();
            if (ids.length === 1) {
                var p = pts[ids[0]];
                g = { m: 'drag', ox: p.x - r.left, oy: p.y - r.top };
            } else if (ids.length >= 2) {
                var a = pts[ids[0]], b = pts[ids[1]];
                g = { m: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, w0: r.width, h0: r.height, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, l0: r.left, t0: r.top };
            } else g = null;
        }
        function place(l, t, w, h) {
            var s = box.style;
            s.right = 'auto'; s.bottom = 'auto';
            s.left = Math.round(l) + 'px'; s.top = Math.round(t) + 'px';
            if (w != null) s.width = Math.round(w) + 'px';
            if (h != null) s.height = Math.round(h) + 'px';
        }
        hit.style.touchAction = 'none';
        hit.addEventListener('pointerdown', function (e) {
            if (e.button > 0 || (cfg.ignore && cfg.ignore(e.target))) return;
            try { hit.setPointerCapture(e.pointerId); } catch (x) { /* nada */ }
            pts[e.pointerId] = { x: e.clientX, y: e.clientY };
            init();
        });
        hit.addEventListener('pointermove', function (e) {
            if (!pts[e.pointerId] || !g) return;
            pts[e.pointerId] = { x: e.clientX, y: e.clientY };
            var ids = Object.keys(pts), r;
            if (g.m === 'drag' && ids.length === 1) {
                r = box.getBoundingClientRect();
                place(clamp(e.clientX - g.ox, 60 - r.width, innerWidth - 60), clamp(e.clientY - g.oy, 0, innerHeight - 40));
            } else if (g.m === 'pinch' && ids.length >= 2) {
                var a = pts[ids[0]], b = pts[ids[1]];
                var s = (Math.hypot(a.x - b.x, a.y - b.y) || 1) / g.d0;
                var W = clamp(g.w0 * s, cfg.minW, cfg.maxW()), k = W / g.w0;
                var H = cfg.freeH ? clamp(g.h0 * k, cfg.minH || 140, innerHeight - 8) : null;
                var cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
                place(clamp(cx - (g.cx - g.l0) * k, 0, Math.max(0, innerWidth - W)), clamp(cy - (g.cy - g.t0) * k, 0, Math.max(0, innerHeight - 60)), W, H);
            }
            e.preventDefault();
        });
        function fin(e) {
            if (!pts[e.pointerId]) return;
            delete pts[e.pointerId];
            init();
            if (!g && cfg.onEnd) cfg.onEnd();
        }
        hit.addEventListener('pointerup', fin);
        hit.addEventListener('pointercancel', fin);
    }

    // ── Esquina para agrandar arrastrando ──
    function esquina(box, cfg) {
        var g = el('div', 'position:absolute;right:0;bottom:0;width:44px;height:44px;z-index:4;cursor:nwse-resize;touch-action:none;display:flex;align-items:flex-end;justify-content:flex-end;padding:8px;box-sizing:border-box');
        g.setAttribute('aria-label', 'Cambiar tamaño');
        var ns = 'http://www.w3.org/2000/svg', sv = document.createElementNS(ns, 'svg');
        sv.setAttribute('width', '16'); sv.setAttribute('height', '16'); sv.setAttribute('viewBox', '0 0 16 16');
        var p = document.createElementNS(ns, 'path');
        p.setAttribute('d', 'M14 6L6 14M14 10L10 14M14 2L2 14');
        p.setAttribute('stroke', 'rgba(255,255,255,.8)'); p.setAttribute('stroke-width', '1.6'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('fill', 'none');
        sv.appendChild(p); g.appendChild(sv);
        var st = null;
        g.addEventListener('pointerdown', function (e) {
            var r = box.getBoundingClientRect();
            st = { x: e.clientX, y: e.clientY, w: r.width, h: r.height };
            try { g.setPointerCapture(e.pointerId); } catch (x) { /* nada */ }
            e.preventDefault(); e.stopPropagation();
        });
        g.addEventListener('pointermove', function (e) {
            if (!st) return;
            var s = box.style;
            s.width = Math.round(clamp(st.w + e.clientX - st.x, cfg.minW, cfg.maxW())) + 'px';
            if (cfg.freeH) s.height = Math.round(clamp(st.h + e.clientY - st.y, cfg.minH || 140, innerHeight - 8)) + 'px';
            e.preventDefault();
        });
        function fin() { if (st) { st = null; if (cfg.onEnd) cfg.onEnd(); } }
        g.addEventListener('pointerup', fin);
        g.addEventListener('pointercancel', fin);
        box.appendChild(g);
        return g;
    }

    // ── Botones de la barra ──
    function btn(txt, label, css) {
        var b = el('button', 'border:0;background:transparent;color:inherit;min-width:32px;min-height:28px;padding:0;border-radius:8px;font-size:14px;line-height:1;cursor:pointer;' + (css || ''), txt);
        b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
        return b;
    }
    // Ocultar/mostrar el marco (la barra de arriba): al ocultarlo queda solo una rayita para arrastrar y volver a mostrarlo.
    function marco(bar, pillParent) {
        var pill = el('button', 'display:none;border:0;width:64px;height:14px;margin:2px auto;border-radius:7px;background:rgba(255,255,255,.4);cursor:pointer;padding:0');
        pill.type = 'button'; pill.title = 'Mostrar barra'; pill.setAttribute('aria-label', 'Mostrar barra');
        bar.appendChild(pill);
        var oculto = false, pad = bar.style.padding;
        function poner(v) {
            oculto = v;
            [].forEach.call(bar.children, function (c) {
                if (c === pill) { c.style.display = v ? 'block' : 'none'; return; }
                if (v) { c.setAttribute('data-fl-d', c.style.display); c.style.display = 'none'; }
                else if (c.hasAttribute('data-fl-d')) { c.style.display = c.getAttribute('data-fl-d'); c.removeAttribute('data-fl-d'); }
            });
            bar.style.padding = v ? '2px 0' : pad;
            bar.style.justifyContent = v ? 'center' : '';
        }
        pill.onclick = function () { poner(false); };
        return { toggle: function () { poner(!oculto); }, poner: poner };
    }
    function escudo(texto) {
        var s = el('div', 'position:absolute;inset:0;z-index:3;display:none;align-items:center;justify-content:center;background:rgba(11,16,32,.45);color:#fff;font:600 12px system-ui,sans-serif;text-align:center;padding:12px;touch-action:none;user-select:none;-webkit-user-select:none', texto);
        return s;
    }
    var TEXTO_DEDOS = 'Un dedo: mover · Dos dedos: agrandar o achicar\n(toca ✋ otra vez para usar el contenido)';
    function alternarDedos(sh, b) {
        var on = sh.style.display === 'none';
        sh.style.display = on ? 'flex' : 'none';
        b.style.background = on ? 'rgba(91,140,255,.55)' : 'transparent';
    }

    // ── Mejora del panel de video que ya existe ──
    function mejorarVideo(p) {
        if (p.__fl) return;
        var bar = document.getElementById('video-panel-bar'), fr = document.getElementById('video-panel-frame');
        if (!bar || !fr || !fr.parentNode) return;
        p.__fl = 1;
        var wrap = fr.parentNode;
        if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
        p.style.zIndex = '2147482500';   // por encima del navegador interno, para usarlo de referencia
        var w0 = ls('vp_w');
        if (w0) p.style.width = clamp(w0, 200, innerWidth - 8) + 'px';
        var cfg = {
            minW: 200, maxW: function () { return Math.min(innerWidth - 8, 900); }, freeH: false,
            onEnd: function () { ls('vp_w', Math.round(p.getBoundingClientRect().width)); }
        };
        var sh = escudo(TEXTO_DEDOS); sh.style.whiteSpace = 'pre-line'; sh.style.display = 'none';
        wrap.appendChild(sh);
        gestos(p, sh, cfg);
        esquina(p, cfg);
        var cerrar = [].slice.call(bar.querySelectorAll('button')).pop();
        var bd = btn('✋', 'Ajustar con los dedos'), bm = btn('▭', 'Ocultar barra');
        bar.insertBefore(bd, cerrar || null); bar.insertBefore(bm, cerrar || null);
        var mc = marco(bar);
        bd.onclick = function () { alternarDedos(sh, bd); };
        bm.onclick = function () { mc.toggle(); };
        // al cerrar el video, todo vuelve a empezar
        new MutationObserver(function () {
            if (p.style.display === 'none') { sh.style.display = 'none'; bd.style.background = 'transparent'; mc.poner(false); }
        }).observe(p, { attributes: true, attributeFilter: ['style'] });
    }

    // ── Ventanas flotantes genéricas (web y foto) ──
    var PRESET = { web: { w: 380, h: 520 }, img: { w: 300, h: 340 } };
    function ventana(o) {
        var def = PRESET[o.tipo] || PRESET.web, sv = ls('sz_' + o.tipo) || {};
        var W = clamp(sv.w || def.w, 220, innerWidth - 16), H = clamp(sv.h || def.h, 180, innerHeight - 60), n = cuenta++ % 5;
        var box = el('div', 'position:fixed;z-index:' + (++Z) + ';left:' + Math.max(8, innerWidth - W - 12 - n * 24) + 'px;top:' + Math.max(8, innerHeight - H - 84 - n * 24) + 'px;width:' + W + 'px;height:' + H + 'px;display:flex;flex-direction:column;overflow:hidden;background:#0b1020;border:1.5px solid #243058;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.55);font-family:system-ui,sans-serif');
        box.className = 'ds-fl-win';
        box.addEventListener('pointerdown', function () { box.style.zIndex = String(++Z); }, true);
        var bar = el('div', 'display:flex;align-items:center;gap:2px;padding:4px 6px 4px 12px;background:#121a33;color:#e8ecff;cursor:move;user-select:none;-webkit-user-select:none;flex:none');
        bar.appendChild(el('span', 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:600', o.titulo || o.url));
        var cuerpo = el('div', 'position:relative;flex:1;min-height:0;background:#000');
        var bd = btn('✋', 'Ajustar con los dedos'), bm = btn('▭', 'Ocultar barra'), bo = btn('↗', 'Abrir en su sitio'), bx = btn('✕', 'Cerrar', 'font-size:17px');
        [bd, bm, bo, bx].forEach(function (b) { bar.appendChild(b); });
        var mc = marco(bar);
        var sh = escudo(TEXTO_DEDOS); sh.style.whiteSpace = 'pre-line'; sh.style.display = 'none';
        if (o.tipo === 'img') {
            var im = el('img', 'width:100%;height:100%;object-fit:contain;display:block');
            im.alt = o.titulo || 'Imagen'; im.referrerPolicy = 'no-referrer'; im.src = o.url;
            cuerpo.appendChild(im);
        } else {
            var f = el('iframe', 'width:100%;height:100%;border:0;background:#fff');
            f.title = o.titulo || 'Sitio web'; f.referrerPolicy = 'no-referrer';
            f.src = base() + '/navegador?u=' + encodeURIComponent(o.url);
            cuerpo.appendChild(f);
        }
        cuerpo.appendChild(sh);
        box.appendChild(bar); box.appendChild(cuerpo);
        var cfg = {
            minW: 220, minH: 180, maxW: function () { return innerWidth - 8; }, freeH: true,
            ignore: function (t) { return !!(t.closest && t.closest('button')); },
            onEnd: function () { var r = box.getBoundingClientRect(); ls('sz_' + o.tipo, { w: Math.round(r.width), h: Math.round(r.height) }); }
        };
        gestos(box, bar, cfg);
        gestos(box, sh, { minW: cfg.minW, minH: cfg.minH, maxW: cfg.maxW, freeH: true, onEnd: cfg.onEnd });
        esquina(box, cfg);
        bd.onclick = function () { alternarDedos(sh, bd); };
        bm.onclick = function () { mc.toggle(); };
        bo.onclick = function () { try { window.open(o.url, '_blank', 'noopener'); } catch (e) { /* nada */ } };
        bx.onclick = function () { box.remove(); };
        document.body.appendChild(box);
        return box;
    }

    function esAdulto(u) { try { return typeof window.dsEsAdulto === 'function' && window.dsEsAdulto(u); } catch (e) { return true; } }
    function videoUrl(u, titulo) {
        try {
            var id = typeof window.dsYtId === 'function' ? window.dsYtId(u) : null;
            if (!id || typeof window.openVideoPanel !== 'function' || typeof window.dsYTEmbed !== 'function') return false;
            window.openVideoPanel(window.dsYTEmbed(id), titulo || 'Video');
            return true;
        } catch (e) { return false; }
    }
    function abrir(o) {
        o = o || {};
        var u = String(o.url || '');
        if (!/^https?:\/\//i.test(u)) return false;
        if (o.tipo === 'video' || (!o.tipo && typeof window.dsYtId === 'function' && window.dsYtId(u))) return videoUrl(u, o.titulo);
        if (esAdulto(u)) { aviso('Contenido no permitido'); return false; }
        if (o.tipo === 'img') { ventana({ tipo: 'img', url: u, titulo: o.titulo }); return true; }
        if (window.MiVista && typeof window.MiVista.sirveVista === 'function' && !window.MiVista.sirveVista(u)) return false;
        ventana({ tipo: 'web', url: u, titulo: o.titulo }); return true;
    }
    window.MiFlotante = { abrir: abrir };

    // ── Enganches (se reintentan: la app puede terminar de cargar después) ──
    function enganchaBw() {
        var orig = window.bwLoadUrl;
        if (typeof orig !== 'function') return false;
        if (orig.__fl) return true;
        var nuevo = function (url, frameId) {
            try {
                if (frameId === 'devhub-bw-frame' && typeof url === 'string' && typeof window.dsYtId === 'function' && window.dsYtId(url) && !esAdulto(url) && videoUrl(url)) return;
            } catch (e) { /* sigue el camino normal */ }
            return orig.apply(this, arguments);
        };
        nuevo.__fl = 1;
        window.bwLoadUrl = nuevo;
        return true;
    }
    function enganchaVisor() {
        var bar = document.querySelector('.ds-iv-bar');
        if (!bar || bar.querySelector('.ds-fl-btn')) return;
        var ref = bar.querySelector('.ds-iv-btn');
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'ds-fl-btn' + (ref ? ' ' + ref.className.replace(/\bpri\b/, '').trim() : '');
        b.textContent = 'Flotante'; b.title = 'Dejar la foto flotando';
        b.onclick = function (ev) {
            ev.stopPropagation();
            var im = document.querySelector('.ds-iv-img'), ti = document.querySelector('.ds-iv-title');
            if (!im || !im.src) return;
            var url = im.src, titulo = ti ? ti.textContent : '';
            if (typeof window.dsIvClose === 'function') { try { window.dsIvClose(); } catch (e) { /* nada */ } }
            abrir({ tipo: 'img', url: url, titulo: titulo });
        };
        bar.appendChild(b);
    }
    var intentos = 0;
    setInterval(function () {
        try {
            var p = document.getElementById('video-panel');
            if (p) mejorarVideo(p);
            if (++intentos < 80 || intentos % 4 === 0) enganchaBw();
            enganchaVisor();
        } catch (e) { /* nunca romper la app */ }
    }, 700);
})();
