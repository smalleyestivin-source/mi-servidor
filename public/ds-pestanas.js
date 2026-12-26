/* Pestañas que se guardan y accesos que se ordenan por uso (como Chrome).
   - Las pestañas del buscador (consulta + sitio abierto) se guardan en el dispositivo y vuelven al abrir la app.
   - Los accesos de abajo (Google, YouTube, Wikipedia...) se ordenan por cuánto se usa cada sitio.
   Se puede apagar con localStorage.ds_tabs_off = '1'. */
(function () {
    'use strict';
    if (window.MiPestanas) return;
    var KEY = 'ds_tabs_v1', OFF = 'ds_tabs_off';

    function lget(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function lset(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* nada */ } }

    // Accesos: la app los ordena con este comparador (más usados primero; empate = orden original)
    window.dsCS = function (a, b) {
        var c; try { c = JSON.parse(lget('__bw_visit_counts') || '{}'); } catch (e) { c = {}; }
        return (c[b && b.host] || 0) - (c[a && a.host] || 0);
    };

    if (lget(OFF) === '1') return;

    var restaurado = false, ultimo = '';

    function urlDe(x) {
        var u = typeof x === 'string' ? x : (x && x.url) || '';
        return /^https?:\/\//i.test(u) ? u : '';
    }
    function listo() {
        return Array.isArray(window.dsTabsL) && window.dsTabsL.length > 0 && window.dsTabIni === true &&
            typeof window.dsTabCrear === 'function' && typeof window.dsTabActivar === 'function';
    }
    function panelAbierto() {
        var p = document.getElementById('bw-devsearch-panel');
        if (!p || !p.getClientRects().length) return false;
        try { return getComputedStyle(p).visibility !== 'hidden'; } catch (e) { return true; }
    }
    function instantanea() {
        var L = window.dsTabsL, act = window.dsTabAct, out = [], iAct = 0;
        for (var i = 0; i < L.length; i++) {
            var t = L[i], q, rt, url;
            if (t.__pend) { q = t.__pend.q; rt = t.__pend.rt; url = t.__pend.url; }
            else if (t.id === act) {
                q = window.dsQueryActual2 || ''; rt = window.dsTab2 || 'web';
                var vw = document.getElementById('devhub-browser-view');
                var viendo = vw && getComputedStyle(vw).display !== 'none';
                var h = window.devhubBwHistory, ix = window.devhubBwIdx;
                url = viendo && h ? urlDe(h[ix]) : '';
            } else {
                q = t.q || ''; rt = t.rt || 'web';
                url = (t.dv && t.dv !== 'none' && t.hist) ? urlDe(t.hist[t.idx]) : '';
            }
            if (t.id === act) iAct = out.length;
            if (q || url) out.push({ q: String(q || ''), rt: rt || 'web', url: url || '' });
            else if (t.id === act) iAct = Math.max(0, out.length - 1);
        }
        return { act: Math.min(iAct, Math.max(0, out.length - 1)), tabs: out };
    }
    function guardar() {
        if (!restaurado || !listo()) return;
        try {
            var s = JSON.stringify(instantanea());
            if (s !== ultimo) { ultimo = s; lset(KEY, s); }
        } catch (e) { /* nada */ }
    }

    function correr(t) {
        var p = t && t.__pend;
        if (!p) return;
        delete t.__pend;
        try {
            if (p.q && typeof window.dsSearch === 'function') {
                var i = document.getElementById('devsearch-input2');
                if (i) i.value = p.q;
                window.dsSearch(p.q, 2);
            }
        } catch (e) { /* nada */ }
        if (p.url) {
            setTimeout(function () {
                try {
                    if (typeof window.dsEsAdulto === 'function' && window.dsEsAdulto(p.url)) return;
                    if (typeof window.openDevHubBrowser === 'function') window.openDevHubBrowser(p.url);
                } catch (e) { /* nada */ }
            }, 700);
        }
    }
    function pendiente(t, s) {
        if (!t || !s) return;
        var host = '';
        try { host = new URL(s.url).hostname.replace(/^www\./, ''); } catch (e) { /* nada */ }
        t.__pend = { q: s.q || '', rt: s.rt || 'web', url: s.url || '' };
        t.q = s.q || ''; t.rt = s.rt || 'web'; t.i2 = s.q || ''; t.title = s.q || host || 'Pestaña';
    }
    function restaurar() {
        restaurado = true;
        var d; try { d = JSON.parse(lget(KEY) || 'null'); } catch (e) { d = null; }
        if (!d || !Array.isArray(d.tabs) || !d.tabs.length) return;
        var L = window.dsTabsL;
        if (L.length > 1 || window.dsQueryActual2) return;           // el usuario ya empezó algo: no se pisa
        var tabs = d.tabs.slice(0, 10);
        try {
            // al activar una pestaña pendiente, se hace su búsqueda en ese momento (no todas de golpe)
            var orig = window.dsTabActivar;
            window.dsTabActivar = function (id) {
                var r = orig.apply(this, arguments);
                try {
                    var t = window.dsTabsL.filter(function (x) { return x.id === id; })[0];
                    if (t && t.__pend && window.dsTabAct === id) setTimeout(function () { correr(t); }, 60);
                } catch (e) { /* nada */ }
                return r;
            };
            pendiente(L[0], tabs[0]);
            for (var i = 1; i < tabs.length; i++) {
                window.dsTabCrear();
                pendiente(L[L.length - 1], tabs[i]);
            }
            var a = Math.min(Math.max(d.act | 0, 0), L.length - 1);
            var destino = L[a];
            if (window.dsTabAct === destino.id) setTimeout(function () { correr(destino); }, 60);
            else window.dsTabActivar(destino.id);
            if (typeof window.dsTabRender === 'function') window.dsTabRender();
        } catch (e) { /* nada */ }
    }

    setInterval(function () {
        if (!restaurado) { if (listo() && panelAbierto()) restaurar(); return; }
        guardar();
    }, 1500);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') guardar(); });
    window.addEventListener('pagehide', guardar);

    window.MiPestanas = { guardar: guardar, restaurar: restaurar };
})();
