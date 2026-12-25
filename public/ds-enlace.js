/* Abrir enlaces directo: si lo que se escribe es un sitio (youtube.com, roblox.com, https://..., localhost:3000),
   se abre ese sitio en el modo actual del navegador (YouTube va al video flotante) en vez de buscarlo.
   Para el APK: define window.MiNativoAbrir = function(url){ ...abrir con WebView nativo...; return true; } y se usará primero. */
(function () {
    'use strict';
    if (window.MiEnlace) return;

    var NO_TLD = /^(js|jsx|ts|tsx|py|md|json|html|htm|css|java|rb|go|rs|cs|php|txt|sh|yml|yaml|xml|c|h|cpp|kt|swift|sql|lua|bat|log|env|ini|toml|lock|map)$/i;

    function esEnlace(t) {
        t = String(t || '').trim();
        if (!t || /\s/.test(t) || t.length > 2000) return false;
        if (/^https?:\/\/\S+$/i.test(t)) return true;
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return false;           // ftp://, file://, javascript: no
        if (/^www\./i.test(t)) return true;
        var m = t.match(/^(localhost|(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9-]+\.)+([a-z]{2,24}))(:\d{2,5})?([\/?#].*)?$/i);
        if (!m) return false;
        if (m[2] && NO_TLD.test(m[2]) && !m[4] && !m[3]) return false;   // "app.js" es un archivo, no un sitio
        return true;
    }
    function normalizar(t) {
        t = String(t).trim();
        return /^https?:\/\//i.test(t) ? t : 'https://' + t;
    }
    function aviso(msg) {
        try {
            var d = document.createElement('div');
            d.textContent = msg;
            d.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:#1b2030;color:#fff;padding:10px 16px;border-radius:12px;font:14px system-ui;z-index:2147483000;box-shadow:0 6px 24px #0008';
            document.body.appendChild(d);
            setTimeout(function () { d.remove(); }, 2600);
        } catch (e) { /* nada */ }
    }
    // Sitios que no se pueden mostrar dentro de otra página (la web lo prohíbe) o que dibujan todo con JavaScript.
    // En la versión web se abren en el navegador del teléfono; en el APK, MiNativoAbrir los carga por dentro.
    var FUERA = /(^|\.)(tiktok|instagram|facebook|fb|x|twitter|roblox|claude|chatgpt|openai|netflix|spotify|twitch|discord|whatsapp|web\.whatsapp|snapchat|pinterest|reddit|linkedin|youtube|youtu|google|gmail|amazon|disneyplus|primevideo|hbomax|max)\.(com|be|ai|tv|me|gg)$/i;
    function debeAbrirFuera(url) {
        try {
            var h = new URL(url).hostname.replace(/^www\./, '');
            if (!FUERA.test(h)) return false;
            if (typeof window.dsYtId === 'function' && window.dsYtId(url)) return false;   // video de YouTube: va al video flotante
            return true;
        } catch (e) { return false; }
    }
    function abrir(texto) {
        var url = normalizar(texto);
        try { new URL(url); } catch (e) { return false; }
        try { if (typeof window.dsEsAdulto === 'function' && window.dsEsAdulto(url)) { aviso('Sitio bloqueado por el filtro'); return true; } } catch (e) { aviso('Sitio bloqueado por el filtro'); return true; }
        try { if (typeof window.MiNativoAbrir === 'function' && window.MiNativoAbrir(url) === true) return true; } catch (e) { /* sigue en web */ }
        if (debeAbrirFuera(url)) {
            try { if (window.open(url, '_blank', 'noopener')) { aviso('Este sitio no se puede mostrar dentro de la app. Se abrió en tu navegador.'); return true; } } catch (e) { /* sigue por dentro */ }
        }
        if (typeof window.openDevHubBrowser === 'function') { window.openDevHubBrowser(url); return true; }
        return false;
    }

    // Buscador del centro
    // Desactivado: el buscador del centro es solo búsqueda normal (el gancho queda por compatibilidad)
    function interceptar() { return false; }

    // Barra de arriba: un enlace abre el sitio directo; el texto normal sigue buscando como siempre
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || !e.target || e.target.id !== 'devhub-bw-urlinput') return;
        var v = String(e.target.value || '').trim();
        if (esEnlace(v) && abrir(v)) { e.stopImmediatePropagation(); e.preventDefault(); }
    }, true);

    // Barra de la pantalla de resultados (la de "Buscar"): un enlace abre el sitio directo; el texto busca normal
    function barraResultados() { return document.getElementById('devsearch-input2'); }
    function enlaceDeBarra() {
        var i = barraResultados(), v = i ? String(i.value || '').trim() : '';
        return esEnlace(v) ? v : null;
    }
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || !e.target || e.target.id !== 'devsearch-input2') return;
        var v = enlaceDeBarra();
        if (v && abrir(v)) { e.stopImmediatePropagation(); e.preventDefault(); }
    }, true);
    document.addEventListener('click', function (e) {
        var b = e.target && e.target.closest && e.target.closest('button');
        var i = barraResultados();
        if (!b || !i || !i.parentElement || !i.parentElement.contains(b) || !/^\s*buscar\s*$/i.test(b.textContent)) return;
        var v = enlaceDeBarra();
        if (v && abrir(v)) { e.stopImmediatePropagation(); e.preventDefault(); }
    }, true);

    // Rótulo de la barra de arriba: es el buscador de enlaces
    var intentos = 0, t = setInterval(function () {
        var i = document.getElementById('devhub-bw-urlinput');
        if (i) { i.placeholder = 'Enlace o sitio (youtube.com, roblox.com…)'; clearInterval(t); }
        else if (++intentos > 120) clearInterval(t);
    }, 500);

    window.MiEnlace = { interceptar: interceptar, esEnlace: esEnlace, normalizar: normalizar, abrir: abrir };
})();
