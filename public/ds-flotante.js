/* Ventanas flotantes para CodeIDE (video, sitios web y fotos).
   Por defecto, sin activar nada:
   - 1 dedo mueve la ventana · 2 dedos la agrandan (separar) o la achican (juntar) · la esquina de abajo también cambia el tamaño.
   - Un toque sobre el contenido lo libera unos segundos para usar sus controles (reproducir, pausar, tocar enlaces).
   - El puntito de abajo abre las opciones: abrir directo, ocultar la barra, transparencia y cerrar.
   MiFlotante.abrir({tipo:'web'|'img'|'video', url, titulo}). Si algo falla, la app sigue como antes. */
(function () {
    'use strict';
    if (window.MiFlotante) return;

    var Z = 2147482000, cuenta = 0, LIBRE_MS = 6000;
    function base() { return (window.MI_SERVIDOR_BASE || 'https://mi-servidor-v2.onrender.com').replace(/\/+$/, ''); }
    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    function ls(k, v) {
        try {
            if (v === undefined) return JSON.parse(localStorage.getItem('ds_fl2_' + k));
            localStorage.setItem('ds_fl2_' + k, JSON.stringify(v));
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

    // ── Gestos suaves: durante el gesto solo se usa transform (no recalcula la página de dentro); al soltar se fija el tamaño real ──
    function gestos(box, cfg) {
        var pts = {}, g = null, base = null, cur = null, raf = 0, ini = null;
        function rect() { var r = box.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; }
        function pintar() {
            raf = 0;
            if (!cur) return;
            if (cfg.directo && cur.kx === 1 && cur.ky === 1) {   // mover sin transform: la página de dentro no se congela
                box.style.right = 'auto'; box.style.bottom = 'auto';
                box.style.left = Math.round(base.l + cur.dx) + 'px'; box.style.top = Math.round(base.t + cur.dy) + 'px';
                return;
            }
            box.style.transform = 'translate(' + cur.dx + 'px,' + cur.dy + 'px) scale(' + cur.kx + ',' + cur.ky + ')';
        }
        function pedir() { if (!raf) raf = requestAnimationFrame(pintar); }
        function fijar() {   // pasa lo visto con transform al tamaño y posición reales
            if (raf) { cancelAnimationFrame(raf); raf = 0; }
            if (!cur || !base) { cur = null; return; }
            var s = box.style;
            s.transform = ''; s.willChange = '';
            s.right = 'auto'; s.bottom = 'auto';
            s.left = Math.round(base.l + cur.dx) + 'px'; s.top = Math.round(base.t + cur.dy) + 'px';
            if (cur.kx !== 1 || cur.ky !== 1) {
                s.width = Math.round(base.w * cur.kx) + 'px';
                if (cfg.freeH) s.height = Math.round(base.h * cur.ky) + 'px';
            }
            cur = null;
            void box.offsetHeight;   // fuerza a repintar lo de dentro
            if (cfg.onEnd) cfg.onEnd();
        }
        function init() {
            fijar();
            var ids = Object.keys(pts);
            base = rect();
            if (!(cfg.directo && ids.length === 1)) { box.style.transformOrigin = '0 0'; box.style.willChange = 'transform'; }
            if (ids.length === 1) {
                var p = pts[ids[0]];
                g = { m: 'drag', ox: p.x - base.l, oy: p.y - base.t };
            } else if (ids.length >= 2) {
                var a = pts[ids[0]], b = pts[ids[1]];
                g = { m: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
            } else { g = null; box.style.willChange = ''; }
        }
        box.addEventListener('pointerdown', function (e) {
            if (e.button > 0 || !cfg.accept(e.target)) return;
            e.stopPropagation();   // el manejo original de arrastre no debe pelear con este
            try { box.setPointerCapture(e.pointerId); } catch (x) { /* nada */ }
            pts[e.pointerId] = { x: e.clientX, y: e.clientY };
            if (Object.keys(pts).length === 1) ini = { x: e.clientX, y: e.clientY, t: Date.now(), mov: false, el: e.target };
            else if (ini) ini.mov = true;
            init();
        }, true);
        box.addEventListener('pointermove', function (e) {
            if (!pts[e.pointerId] || !g) return;
            pts[e.pointerId] = { x: e.clientX, y: e.clientY };
            if (ini && Math.hypot(e.clientX - ini.x, e.clientY - ini.y) > 8) ini.mov = true;
            var ids = Object.keys(pts);
            if (g.m === 'drag' && ids.length === 1) {
                var nl = clamp(e.clientX - g.ox, 60 - base.w, innerWidth - 60), nt = clamp(e.clientY - g.oy, 0, innerHeight - 40);
                cur = { dx: nl - base.l, dy: nt - base.t, kx: 1, ky: 1 };
                pedir();
            } else if (g.m === 'pinch' && ids.length >= 2) {
                var a = pts[ids[0]], b = pts[ids[1]];
                var s = (Math.hypot(a.x - b.x, a.y - b.y) || 1) / g.d0;
                var k = clamp(s, cfg.minW / base.w, cfg.maxW() / base.w);
                if (cfg.freeH) k = clamp(k, (cfg.minH || 140) / base.h, (innerHeight - 8) / base.h);
                var cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
                var nl2 = clamp(cx - (g.cx - base.l) * k, 0, Math.max(0, innerWidth - base.w * k));
                var nt2 = clamp(cy - (g.cy - base.t) * k, 0, Math.max(0, innerHeight - 60));
                cur = { dx: nl2 - base.l, dy: nt2 - base.t, kx: k, ky: k };
                pedir();
            }
            e.preventDefault();
        });
        function fin(e) {
            if (!pts[e.pointerId]) return;
            delete pts[e.pointerId];
            var quedan = Object.keys(pts).length;
            if (quedan === 0 && ini && !ini.mov && Date.now() - ini.t < 350 && cfg.onTap && e.type === 'pointerup') { fijar(); g = null; box.style.willChange = ''; cfg.onTap(ini.el); ini = null; return; }
            init();
            if (!quedan) ini = null;
        }
        box.addEventListener('pointerup', fin);
        box.addEventListener('pointercancel', fin);
    }

    // ── Esquina para cambiar el tamaño con un dedo ──
    function esquina(box, cfg) {
        var g = el('div', 'position:absolute;right:0;bottom:0;width:44px;height:44px;z-index:7;cursor:nwse-resize;touch-action:none;display:flex;align-items:flex-end;justify-content:flex-end;padding:8px;box-sizing:border-box');
        g.setAttribute('aria-label', 'Cambiar tamaño');
        var ns = 'http://www.w3.org/2000/svg', sv = document.createElementNS(ns, 'svg');
        sv.setAttribute('width', '14'); sv.setAttribute('height', '14'); sv.setAttribute('viewBox', '0 0 16 16');
        var p = document.createElementNS(ns, 'path');
        p.setAttribute('d', 'M14 6L6 14M14 10L10 14M14 2L2 14');
        p.setAttribute('stroke', 'rgba(255,255,255,.75)'); p.setAttribute('stroke-width', '1.6'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('fill', 'none');
        sv.appendChild(p); g.appendChild(sv);
        var st = null, raf = 0, kx = 1, ky = 1;
        function pintar() { raf = 0; box.style.transform = 'scale(' + kx + ',' + ky + ')'; }
        g.addEventListener('pointerdown', function (e) {
            var r = box.getBoundingClientRect();
            st = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, l: r.left, t: r.top };
            box.style.transformOrigin = '0 0'; box.style.willChange = 'transform'; kx = 1; ky = 1;
            try { g.setPointerCapture(e.pointerId); } catch (x) { /* nada */ }
            e.preventDefault(); e.stopPropagation();
        });
        g.addEventListener('pointermove', function (e) {
            if (!st) return;
            var W = clamp(st.w + e.clientX - st.x, cfg.minW, Math.min(cfg.maxW(), innerWidth - st.l));
            kx = W / st.w; ky = cfg.freeH ? clamp(st.h + e.clientY - st.y, cfg.minH || 140, innerHeight - st.t) / st.h : kx;
            if (!raf) raf = requestAnimationFrame(pintar);
            e.preventDefault();
        });
        function fin() {
            if (!st) return;
            if (raf) { cancelAnimationFrame(raf); raf = 0; }
            var s = box.style;
            s.transform = ''; s.willChange = '';
            s.right = 'auto'; s.bottom = 'auto'; s.left = Math.round(st.l) + 'px'; s.top = Math.round(st.t) + 'px';
            s.width = Math.round(st.w * kx) + 'px';
            if (cfg.freeH) s.height = Math.round(st.h * ky) + 'px';
            st = null;
            if (cfg.onEnd) cfg.onEnd();
        }
        g.addEventListener('pointerup', fin);
        g.addEventListener('pointercancel', fin);
        return g;
    }

    // ── Barra (marco): se puede ocultar; al ocultarla queda una rayita para volver a mostrarla ──
    function marco(bar) {
        var pill = el('button', 'display:none;border:0;width:64px;height:14px;margin:2px auto;border-radius:7px;background:rgba(255,255,255,.4);cursor:pointer;padding:0;touch-action:none');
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

    // ── Escudo (captura los gestos sobre el contenido) y puntito con el menú de opciones ──
    function escudo(box) {
        var s = el('div', 'position:absolute;inset:0;z-index:3;touch-action:none;-webkit-user-select:none;user-select:none');
        s.className = 'ds-fl-sh';
        var libre = 0;
        s.liberar = function () {
            s.style.display = 'none'; box.style.borderColor = '#5b8cff';
            clearTimeout(libre);
            libre = setTimeout(s.recuperar, LIBRE_MS);
        };
        s.recuperar = function () { clearTimeout(libre); s.style.display = ''; box.style.borderColor = ''; };
        return s;
    }
    function ib(txt, label) {
        var b = el('button', 'border:0;background:transparent;color:#e8ecff;width:44px;height:40px;border-radius:10px;font:600 16px system-ui,sans-serif;cursor:pointer;touch-action:none;padding:0', txt);
        b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
        return b;
    }
    function opciones(box, host, o) {
        var dot = el('button', 'position:absolute;left:50%;bottom:0;transform:translateX(-50%);z-index:6;width:72px;height:26px;border:0;background:transparent;padding:0;cursor:pointer;touch-action:none');
        dot.type = 'button'; dot.title = 'Opciones'; dot.setAttribute('aria-label', 'Opciones de la ventana');
        dot.appendChild(el('span', 'display:block;width:40px;height:6px;margin:0 auto 6px;border-radius:3px;background:rgba(255,255,255,.55);box-shadow:0 0 0 1px rgba(0,0,0,.35)'));
        var menu = el('div', 'position:absolute;left:50%;bottom:30px;transform:translateX(-50%);z-index:6;display:none;align-items:center;background:rgba(18,26,51,.94);border:1px solid #243058;border-radius:14px;padding:2px;box-shadow:0 8px 24px rgba(0,0,0,.5)');
        var bOut = ib('↗', 'Abrir directamente'), bBar = ib('▭', 'Mostrar u ocultar la barra'), bOp = ib('◐', 'Transparencia: arrastra hacia abajo'), bX = ib('✕', 'Cerrar');
        [bOut, bBar, bOp, bX].forEach(function (b) { menu.appendChild(b); });
        dot.onclick = function () { menu.style.display = menu.style.display === 'none' ? 'flex' : 'none'; };
        bOut.onclick = function () { menu.style.display = 'none'; o.fuera(); };
        bBar.onclick = function () { o.barra(); };
        bX.onclick = function () { o.cerrar(); };
        // transparencia: arrastrar ◐ hacia abajo = más transparente; un toque = opacidad completa
        var y0 = null, mov = false;
        bOp.addEventListener('pointerdown', function (e) { y0 = e.clientY; mov = false; try { bOp.setPointerCapture(e.pointerId); } catch (x) { /* nada */ } e.preventDefault(); });
        bOp.addEventListener('pointermove', function (e) {
            if (y0 === null) return;
            var d = e.clientY - y0;
            if (Math.abs(d) > 4) mov = true;
            if (!mov) return;
            var v = clamp(1 - d / 170, 0.25, 1);
            box.style.opacity = String(v); bOp.textContent = Math.round(v * 100) + '%';
            bOp.style.fontSize = '12px';
        });
        function finOp() { if (y0 === null) return; if (!mov) { box.style.opacity = ''; } y0 = null; bOp.textContent = '◐'; bOp.style.fontSize = '16px'; }
        bOp.addEventListener('pointerup', finOp); bOp.addEventListener('pointercancel', finOp);
        host.appendChild(menu); host.appendChild(dot);
        return { cerrarMenu: function () { menu.style.display = 'none'; } };
    }

    function cfgBase(box, extra) {
        var c = {
            minW: 200, minH: 150, maxW: function () { return Math.min(innerWidth - 8, 1100); }, freeH: false,
            accept: function () { return false; }
        };
        for (var k in extra) c[k] = extra[k];
        return c;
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
        var sh = escudo(p);
        wrap.appendChild(sh);
        var mc = marco(bar);
        var cfg = cfgBase(p, {
            accept: function (t) { return sh.contains(t) || (bar.contains(t) && !(t.closest && t.closest('button'))); },
            onTap: function (t) { if (sh.contains(t)) sh.liberar(); },
            onEnd: function () { ls('vp_w', Math.round(p.getBoundingClientRect().width)); }
        });
        gestos(p, cfg);
        bar.style.touchAction = 'none';
        wrap.appendChild(esquina(p, cfg));
        var op = opciones(p, wrap, {
            fuera: function () { try { if (typeof window.dsVideoAbrirFuera === 'function') window.dsVideoAbrirFuera(); } catch (e) { /* nada */ } },
            barra: function () { mc.toggle(); },
            cerrar: function () { if (typeof window.closeVideoPanel === 'function') window.closeVideoPanel(); else p.style.display = 'none'; }
        });
        // al cerrar el video, todo vuelve a empezar
        new MutationObserver(function () {
            if (p.style.display === 'none') { sh.recuperar(); mc.poner(false); op.cerrarMenu(); p.style.opacity = ''; }
        }).observe(p, { attributes: true, attributeFilter: ['style'] });
    }

    // ── Ventanas flotantes genéricas (web y foto) ──
    var PRESET = { web: { w: Math.min(Math.round(innerWidth * 0.92), 560), h: Math.round(innerHeight * 0.46) }, img: { w: 300, h: 340 } };
    function ventana(o) {
        var def = PRESET[o.tipo] || PRESET.web, sv = ls('sz3_' + o.tipo) || {};
        var W = clamp(sv.w || def.w, 220, innerWidth - 16), H = clamp(sv.h || def.h, 180, innerHeight - 60), n = cuenta++ % 5;
        var box = el('div', 'position:fixed;z-index:' + (++Z) + ';left:' + Math.max(8, innerWidth - W - 12 - n * 24) + 'px;top:' + Math.max(8, innerHeight - H - (o.tipo === 'web' ? 14 : 84) - n * 24) + 'px;width:' + W + 'px;height:' + H + 'px;display:flex;flex-direction:column;overflow:hidden;background:#0b1020;border:1.5px solid #243058;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.55);font-family:system-ui,sans-serif');
        box.className = 'ds-fl-win';
        box.addEventListener('pointerdown', function () { box.style.zIndex = String(++Z); }, true);
        var bar = el('div', 'display:flex;align-items:center;gap:2px;padding:8px 6px 8px 12px;background:#121a33;color:#e8ecff;cursor:move;user-select:none;-webkit-user-select:none;flex:none;touch-action:none');
        bar.appendChild(el('span', 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:600', o.titulo || o.url));
        var bx = el('button', 'border:0;background:transparent;color:inherit;min-width:32px;min-height:28px;padding:0;border-radius:8px;font-size:17px;cursor:pointer', '✕');
        bx.type = 'button'; bx.title = 'Cerrar'; bx.setAttribute('aria-label', 'Cerrar');
        bar.appendChild(bx);
        var mc = marco(bar);
        var cuerpo = el('div', 'position:relative;flex:1;min-height:0;background:#000');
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
        var sh = escudo(box);
        cuerpo.appendChild(sh);
        box.appendChild(bar); box.appendChild(cuerpo);
        var cfg = cfgBase(box, {
            minW: 220, minH: 180, freeH: true, directo: o.tipo !== 'img',
            accept: function (t) { return sh.contains(t) || (bar.contains(t) && !(t.closest && t.closest('button'))); },
            onTap: function (t) { if (o.tipo !== 'img' && sh.contains(t)) sh.liberar(); },
            onEnd: function () { var r = box.getBoundingClientRect(); ls('sz3_' + o.tipo, { w: Math.round(r.width), h: Math.round(r.height) }); }
        });
        gestos(box, cfg);
        cuerpo.appendChild(esquina(box, cfg));
        opciones(box, cuerpo, {
            fuera: function () { try { window.open(o.url, '_blank', 'noopener'); } catch (e) { /* nada */ } },
            barra: function () { mc.toggle(); },
            cerrar: function () { box.remove(); }
        });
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
        if (!o.forzar && window.MiVista && typeof window.MiVista.sirveVista === 'function' && !window.MiVista.sirveVista(u)) return false;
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
