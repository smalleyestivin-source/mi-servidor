/* Sincroniza pestañas y accesos del navegador con la cuenta de la app (Supabase). Sin cuenta, todo sigue solo en el dispositivo.
   Tabla: codeide_browser_sync (ver sql/codeide_browser_sync.sql). Cada usuario solo ve lo suyo (RLS).
   Guarda lo mínimo y nunca sitios bloqueados por el filtro. MiCuenta.borrar() borra los datos del servidor. */
(function () {
    'use strict';
    if (window.MiCuenta) return;
    var T = 'codeide_browser_sync', K_TABS = 'ds_tabs_v1', K_CNT = '__bw_visit_counts', K_TS = 'ds_sync_ts';
    var uid = null, ultimo = '', activo = false, tabla = true;

    function lget(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function lset(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* nada */ } }
    function jget(k, d) { try { return JSON.parse(lget(k) || 'null') || d; } catch (e) { return d; } }
    function cliente() { try { return typeof sb !== 'undefined' && sb && sb.from ? sb : null; } catch (e) { return null; } }
    function usuario() { try { return typeof currentUser !== 'undefined' && currentUser && currentUser.id ? currentUser : null; } catch (e) { return null; } }
    function adulto(u) { try { return typeof window.dsEsAdulto === 'function' && !!window.dsEsAdulto(u); } catch (e) { return true; } }

    function local() {
        var t = jget(K_TABS, { act: 0, tabs: [] });
        t.tabs = (t.tabs || []).filter(function (x) { return !(x.url && adulto(x.url)) && !(x.q && adulto('https://' + x.q)); }).slice(0, 10);
        var c = jget(K_CNT, {}), out = {};
        Object.keys(c).filter(function (h) { return !adulto('https://' + h); })
            .sort(function (a, b) { return c[b] - c[a]; }).slice(0, 30).forEach(function (h) { out[h] = c[h] | 0; });
        return { v: 1, tabs: t, counts: out };
    }
    function mezclar(rem) {
        if (!rem || rem.v !== 1) return;
        var c = jget(K_CNT, {}), rc = rem.counts || {};
        Object.keys(rc).forEach(function (h) { c[h] = Math.max(c[h] | 0, rc[h] | 0); });
        lset(K_CNT, JSON.stringify(c));
        var lt = jget(K_TABS, null);
        if ((!lt || !lt.tabs || !lt.tabs.length) && rem.tabs && rem.tabs.tabs && rem.tabs.tabs.length) lset(K_TABS, JSON.stringify(rem.tabs));
    }
    function bajar() {
        var s = cliente(); if (!s || !uid) return Promise.resolve();
        return s.from(T).select('data').eq('user_id', uid).maybeSingle().then(function (r) {
            if (r.error) { if (/relation|does not exist|schema cache/i.test(r.error.message || '')) tabla = false; return; }
            if (r.data) mezclar(r.data.data);
        }).catch(function () { /* sin red */ });
    }
    function subir() {
        var s = cliente(); if (!s || !uid || !tabla) return;
        var d = local(), j = JSON.stringify(d);
        if (j === ultimo || j.length > 20000) return;
        ultimo = j;
        s.from(T).upsert({ user_id: uid, data: d, updated_at: new Date().toISOString() }).then(function (r) {
            if (r.error) { ultimo = ''; if (/relation|does not exist|schema cache/i.test(r.error.message || '')) tabla = false; }
        }).catch(function () { ultimo = ''; });
    }

    setInterval(function () {
        var u = usuario();
        if (!u) { uid = null; activo = false; return; }
        if (u.id !== uid) { uid = u.id; activo = false; ultimo = ''; }
        if (!activo) { activo = true; bajar().then(function () { subir(); }); return; }
        subir();
    }, 4000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') subir(); });

    window.MiCuenta = {
        subir: subir, bajar: bajar,
        borrar: function () { var s = cliente(); return (s && uid) ? s.from(T).delete().eq('user_id', uid) : Promise.resolve(); }
    };
})();
