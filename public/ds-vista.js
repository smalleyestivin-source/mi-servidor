/* Visor de "Vista completa" para CodeIDE: abre un sitio con su diseño real usando /navegador de este mismo servidor.
   Uso: MiVista.abrir(url, titulo)  ·  Cerrar: botón ✕, tecla Esc o MiVista.cerrar() */
(function () {
    'use strict';
    function base() { return (window.MI_SERVIDOR_BASE || 'https://mi-servidor-v2.onrender.com').replace(/\/+$/, ''); }
    function el(tag, css, texto) {
        var e = document.createElement(tag);
        if (css) e.style.cssText = css;
        if (texto != null) e.textContent = texto;
        return e;
    }
    function cerrar() {
        var o = document.getElementById('ds-vista');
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
        fl.onclick = function () { if (window.MiFlotante && window.MiFlotante.abrir({ tipo: 'web', url: url, titulo: titulo })) cerrar(); };
        barra.appendChild(fl);
        var f = el('iframe', 'flex:1;border:0;width:100%;background:#fff');
        f.src = base() + '/navegador?u=' + encodeURIComponent(url);
        f.title = 'Vista completa';
        o.appendChild(barra);
        o.appendChild(f);
        if (!document.getElementById('ds-vista-css')) {
            var st = el('style');
            st.id = 'ds-vista-css';
            st.textContent = '@keyframes dsVistaIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}';
            document.head.appendChild(st);
        }
        document.body.appendChild(o);
        document.addEventListener('keydown', onTecla);
        return true;
    }
    window.MiVista = { abrir: abrir, cerrar: cerrar };

    // Sitios que son aplicaciones (no páginas) o archivos directos: se abren como siempre, no con la Vista completa.
    var NO_VISTA = /(^|\.)(youtube\.com|youtu\.be|play\.google\.com|vimeo\.com|dailymotion\.com|tiktok\.com|instagram\.com|facebook\.com|x\.com|twitter\.com|spotify\.com|netflix\.com)$/i;
    var ARCHIVO = /\.(mp4|webm|mp3|wav|ogg|pdf|zip|apk|png|jpe?g|gif|webp|svg)(\?|#|$)/i;
    function sirveVista(url) {
        try {
            var u = new URL(String(url));
            return /^https?:$/.test(u.protocol) && !NO_VISTA.test(u.hostname) && !ARCHIVO.test(u.pathname + u.search);
        } catch (e) { return false; }
    }

    // Engancha dsAbrir de la app (si es una función global): los resultados web se abren con su diseño completo.
    // Si algo no está disponible (p. ej. dsEsAdulto) NO se intercepta: se usa el comportamiento de siempre.
    function enganchar() {
        var orig = window.dsAbrir;
        if (typeof orig !== 'function') return false;
        if (orig.__vista) return true;
        var nuevo = function (url, titulo) {
            try {
                if (url && !window.__dsSinVista && typeof window.dsEsAdulto === 'function' && !window.dsEsAdulto(url) && sirveVista(url) && abrir(url, titulo)) return;
            } catch (e) { /* si algo falla, sigue el camino original */ }
            return orig.apply(this, arguments);
        };
        nuevo.__vista = true;
        window.dsAbrir = nuevo;
        return true;
    }

    // El navegador interno (DevHub) tiene modos Móvil / Escritorio / Lectura. Cuando está en modo Lectura,
    // su gancho window.cideDhHook devuelve true: en ese caso mostramos la Vista completa en lugar del texto plano.
    function enganchar2() {
        var orig = window.cideDhHook;
        if (typeof orig !== 'function') return false;
        if (orig.__vista) return true;
        var nuevo = function (url) {
            var r = orig.apply(this, arguments);
            try {
                if (r === true && url && !window.__dsSinVista && typeof window.dsEsAdulto === 'function' && !window.dsEsAdulto(url) && sirveVista(url)) abrir(url, url);
            } catch (e) { /* sigue con el modo Lectura de siempre */ }
            return r;
        };
        nuevo.__vista = true;
        window.cideDhHook = nuevo;
        return true;
    }
    var intentos = 0, reloj = setInterval(function () {
        var a = enganchar(), b = enganchar2();
        if ((a && b) || ++intentos > 120) clearInterval(reloj);   // reintenta 30 s: la app puede cargar después
    }, 250);
    window.MiVista.sirveVista = sirveVista;

    // Carga los módulos opcionales (tamaño de la vista previa y ventanas flotantes). Si el servidor no responde, no pasa nada.
    ['/ds-preview.js', '/ds-flotante.js'].forEach(function (ruta) {
        try {
            var sp = document.createElement('script');
            sp.src = base() + ruta;
            sp.defer = true;
            document.head.appendChild(sp);
        } catch (e) { /* sin módulo */ }
    });
})();
