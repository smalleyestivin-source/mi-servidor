/* "Vista completa" para CodeIDE: abre un sitio con su diseño real usando /navegador de este mismo servidor.
   Es un modo más del navegador interno (junto a Móvil, Escritorio y Lectura): cada modo hace lo suyo, ninguno reemplaza a otro.
   API: MiVista.abrir(url, titulo) · MiVista.cerrar() · MiVista.sirveVista(url) */
(function () {
    'use strict';
    function base() { return (window.MI_SERVIDOR_BASE || 'https://mi-servidor-v2.onrender.com').replace(/\/+$/, ''); }
    function $(id) { return document.getElementById(id); }
    function el(tag, css, texto) {
        var e = document.createElement(tag);
        if (css) e.style.cssText = css;
        if (texto != null) e.textContent = texto;
        return e;
    }

    // ── Sitios que son aplicaciones (no páginas) o archivos directos: la Vista completa no sirve para ellos ──
    var NO_VISTA = /(^|\.)(youtube\.com|youtu\.be|play\.google\.com|vimeo\.com|dailymotion\.com|tiktok\.com|instagram\.com|facebook\.com|x\.com|twitter\.com|spotify\.com|netflix\.com)$/i;
    var ARCHIVO = /\.(mp4|webm|mp3|wav|ogg|pdf|zip|apk|png|jpe?g|gif|webp|svg)(\?|#|$)/i;
    function sirveVista(url) {
        try {
            var u = new URL(String(url));
            return /^https?:$/.test(u.protocol) && !NO_VISTA.test(u.hostname) && !ARCHIVO.test(u.pathname + u.search);
        } catch (e) { return false; }
    }

    // ── Pantalla de la vista completa ──
    function cerrar() {
        var o = $('ds-vista');
        if (o) o.remove();
        document.removeEventListener('keydown', onTecla);
    }
    function onTecla(ev) { if (ev.key === 'Escape') cerrar(); }
    function abrir(url, titulo) {
        if (!/^https?:\/\//i.test(String(url))) return false;
        cerrar();
        var o = el('div', 'position:fixed;inset:0;z-index:2147483000;background:#0b1020;display:flex;flex-direction:column;animation:dsVistaIn .18s ease-out');
        o.id = 'ds-vista';
        var barra = el('div', 'display:flex;align-items:center;gap:10px;padding:max(8px,env(safe-area-inset-top)) 12px 8px;background:#121a33;color:#e8ecff;font:600 14px system-ui,sans-serif;border-bottom:1px solid #243058');
        var x = el('button', 'border:0;border-radius:10px;padding:8px 14px;background:#1f2a4d;color:#fff;font-size:16px;cursor:pointer', '✕');
        x.setAttribute('aria-label', 'Cerrar');
        x.onclick = cerrar;
        barra.appendChild(x);
        barra.appendChild(el('span', 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', titulo || url));
        var fl = el('button', 'border:0;border-radius:10px;padding:8px 12px;background:#1f2a4d;color:#fff;font-size:14px;cursor:pointer', '⧉ Flotante');
        fl.setAttribute('aria-label', 'Dejar la página flotando');
        fl.onclick = function () { if (window.MiFlotante && window.MiFlotante.abrir({ tipo: 'web', url: url, titulo: titulo, forzar: true })) cerrar(); };
        barra.appendChild(fl);
        var f = el('iframe', 'flex:1;border:0;width:100%;background:#fff');
        f.src = base() + '/navegador?u=' + encodeURIComponent(url);
        f.title = 'Vista completa';
        o.appendChild(barra);
        o.appendChild(f);
        if (!$('ds-vista-css')) {
            var st = el('style');
            st.id = 'ds-vista-css';
            st.textContent = '@keyframes dsVistaIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}';
            document.head.appendChild(st);
        }
        document.body.appendChild(o);
        document.addEventListener('keydown', onTecla);
        return true;
    }
    window.MiVista = { abrir: abrir, cerrar: cerrar, sirveVista: sirveVista };

    // ── Modos del navegador interno: la selección de modo queda escondida tras una flechita y se añade el modo "Diseño" ──
    // "Diseño" = vista completa. No toca a los otros modos (Lectura fue eliminado).
    var CLAVE_DISENO = 'ds_modo_diseno';
    var VM = { diseno: false };
    try { VM.diseno = localStorage.getItem(CLAVE_DISENO) === '1'; } catch (e) { /* sin almacenamiento */ }
    function guardarDiseno() { try { localStorage.setItem(CLAVE_DISENO, VM.diseno ? '1' : '0'); } catch (e) { /* nada */ } }
    function esAdulto(u) { try { return typeof window.dsEsAdulto === 'function' && window.dsEsAdulto(u); } catch (e) { return true; } }
    function urlActual() {
        var i = $('devhub-bw-urlinput'), v = i && i.value ? String(i.value).trim() : '';
        return /^https?:\/\//i.test(v) ? v : '';
    }
    function montarModos() {
        var bar = $('devhub-bw-bar');
        var seg = bar && bar.querySelector('.dh-seg');
        if (!bar || !seg) return false;
        if (seg.__vm) return true;
        var ref = seg.querySelector('button');
        if (!ref) return false;
        seg.__vm = 1;

        // El modo "Lectura" ya no existe: se quita el botón y, si era el activo, se pasa a Móvil
        var lec = seg.querySelector('button[data-m="lectura"]');
        if (lec) {
            var estabaOn = lec.classList.contains('on');
            lec.remove();
            if (ref === lec) ref = seg.querySelector('button') || ref;
            if (estabaOn) { var mv = seg.querySelector('button[data-m="movil"]'); if (mv) mv.click(); }
        }
        try { if (localStorage.getItem('cide_dh_mode') === 'lectura') localStorage.setItem('cide_dh_mode', 'movil'); } catch (e) { /* nada */ }

        // botón "Diseño" (independiente del manejo de modos de la app)
        var bd = document.createElement('button');
        bd.type = 'button'; bd.className = ref.className; bd.setAttribute('data-m', 'diseno'); bd.textContent = 'Diseño';
        seg.appendChild(bd);

        // flechita que muestra/oculta los modos
        var tog = el('button', 'border:0;background:transparent;color:inherit;min-height:34px;padding:0 10px;border-radius:10px;font:600 12px system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;gap:4px;flex:none');
        tog.type = 'button'; tog.title = 'Modos de visualización'; tog.setAttribute('aria-label', 'Modos de visualización');
        var lab = el('span', '', 'Modo'), fl = el('span', 'font-size:10px;transition:transform .15s', '⌄');
        tog.appendChild(lab); tog.appendChild(fl);
        bar.insertBefore(tog, bar.firstChild);
        seg.style.display = 'none';

        function activo() {
            if (VM.diseno) return 'Diseño';
            var on = seg.querySelector('button.on');
            return on && on !== bd ? on.textContent.trim() : 'Modo';
        }
        function pintar() {
            [].forEach.call(seg.querySelectorAll('button'), function (b) {
                if (b === bd) b.classList[VM.diseno ? 'add' : 'remove']('on');
                else if (VM.diseno) b.classList.remove('on');
            });
            lab.textContent = activo();
        }
        function plegar(v) {
            seg.style.display = v ? 'none' : '';
            fl.style.transform = v ? '' : 'rotate(180deg)';
        }
        tog.onclick = function () { plegar(seg.style.display !== 'none'); };

        // elegir "Diseño"
        seg.addEventListener('click', function (ev) {
            var b = ev.target.closest && ev.target.closest('button');
            if (!b) return;
            if (b === bd) {
                ev.stopPropagation();
                VM.diseno = true; guardarDiseno(); pintar(); plegar(true);
                var u = urlActual();
                if (u && !esAdulto(u) && sirveVista(u)) abrir(u, u);
            } else {
                if (VM.diseno) { VM.diseno = false; guardarDiseno(); }
                setTimeout(function () { pintar(); plegar(true); }, 60);   // la app pinta el modo elegido; después se actualiza la etiqueta
            }
        }, true);
        pintar();
        setTimeout(pintar, 400);
        return true;
    }
    // Cuando el modo es "Diseño", cada página que se carga en el navegador interno se muestra con su diseño completo
    function enganchaModo() {
        var orig = window.cideDhHook;
        if (typeof orig !== 'function') return false;
        if (orig.__vista) return true;
        var nuevo = function (url) {
            var r = orig.apply(this, arguments);
            try {
                if (VM.diseno && url && !esAdulto(url) && sirveVista(url) && abrir(url, url)) return true;   // true: el navegador no carga la página por su cuenta
            } catch (e) { /* sigue con el modo de siempre */ }
            return r;
        };
        nuevo.__vista = true;
        window.cideDhHook = nuevo;
        return true;
    }
    var intentos = 0, reloj = setInterval(function () {
        try { var a = montarModos(), b = enganchaModo(); if ((a && b) || ++intentos > 120) clearInterval(reloj); } catch (e) { clearInterval(reloj); }
    }, 250);

    // ── Mantiene despierto el buscador gratis mientras la app está abierta (si no, la primera búsqueda tarda y cae a Wikipedia) ──
    function despertarBuscador() {
        if (document.visibilityState === 'hidden') return;
        try { fetch((window.MI_BUSCADOR_URL || 'https://mi-buscador.onrender.com') + '/healthz', { mode: 'no-cors', cache: 'no-store' }).catch(function () {}); } catch (e) { /* nada */ }
    }
    despertarBuscador();
    setInterval(despertarBuscador, 9 * 60 * 1000);

    // Sitios que la app marca como "bloqueados" para el navegador: en vez de la pantalla de error se abre la vista completa
    // (muestra lo que se pueda, con atrás/adelante y el botón Flotante). La app lo llama desde bwShowBlocked.
    window.dsVB = function (url, frameId) {
        try {
            if (frameId !== 'devhub-bw-frame' || !/^https?:\/\//i.test(String(url)) || esAdulto(url)) return false;
            return abrir(String(url), String(url));
        } catch (e) { return false; }
    };

    // Si en la vista completa se escribe texto (no un enlace), se cierra y se busca con el buscador de la app
    window.addEventListener('message', function (ev) {
        var d = ev && ev.data;
        if (!d || typeof d.dsBuscar !== 'string' || !d.dsBuscar.trim()) return;
        try { if (new URL(base()).origin !== ev.origin) return; } catch (e) { return; }
        try { cerrar(); } catch (e) { /* nada */ }
        window.postMessage({ __bwGoToDevHub: 1, query: d.dsBuscar.trim() }, '*');
    });

    // ── Módulos opcionales (tamaño de la vista previa y ventanas flotantes). Si el servidor no responde, no pasa nada ──
    ['/ds-preview.js', '/ds-flotante.js', '/ds-enlace.js', '/ds-pestanas.js', '/ds-cuenta.js'].forEach(function (ruta) {
        try {
            var sp = document.createElement('script');
            sp.src = base() + ruta + '?v=20261231';
            sp.defer = true;
            document.head.appendChild(sp);
        } catch (e) { /* sin módulo */ }
    });

    // ── Diseño de resultados: se carga desde el repositorio codeide-modulos (fijado a una versión; si falla, nada cambia) ──
    (function () {
        // Mientras el diseño nuevo no está cargado, los resultados quedan ocultos (así nunca se ve el diseño viejo). Si no carga en 9 s, se muestran tal cual.
        try {
            var h = document.createElement('style'); h.id = 'cide-res-oculto';
            h.textContent = '.ds-res-item:not(.rv){visibility:hidden}';
            document.head.appendChild(h);
            setTimeout(function () { if (!window.CideResultados && h.parentNode) h.remove(); }, 9000);
        } catch (e) { /* nada */ }
    })();
    (function () {
        var V = '040212a270a5cd1e270c3ea5d61c36020bf2a71a';
        function cargarModulo(archivo, listo) {
            var n = 0, fuentes = ['https://cdn.jsdelivr.net/gh/smalleyestivin-source/codeide-modulos@' + V + '/' + archivo,
                                  'https://smalleyestivin-source.github.io/codeide-modulos/' + archivo];
            (function cargar() {
                if (n >= fuentes.length || listo()) return;
                var s = document.createElement('script');
                s.src = fuentes[n++]; s.defer = true; s.onerror = cargar;
                document.head.appendChild(s);
            })();
        }
        try { cargarModulo('filtro-adulto.js', function () { return !!window.CideFiltro; }); } catch (e) { /* nada */ }
        try { cargarModulo('resultados.js', function () { return !!window.CideResultados; }); } catch (e) { /* sin diseño nuevo */ }
    })();
})();
