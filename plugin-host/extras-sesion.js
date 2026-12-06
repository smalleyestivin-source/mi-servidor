'use strict';
// TEMPORAL — vscode.authentication y vscode.debug del ejecutor aislado.
// Hoy: "no hay sesión" y "no hay depuración activa" (suficiente para que el plugin no se rompa).
// Mañana: cuando la app publicada tenga inicio de sesión real (Google y otro proveedor), el HOST hace el login
// y le entrega la sesión al ejecutor con un mensaje (ver manejar):
//   { t: 'sesion', proveedor: 'google', sesion: { id, accessToken, account: { id, label }, scopes: [] } }
//   { t: 'sesion', proveedor: 'google', sesion: null }   ← cierre de sesión
// El plugin nunca hace login por sí mismo. Con ese mensaje, getSession/getAccounts/onDidChangeSessions
// ya responden con datos reales sin cambiar nada más.
// AVISO: el ejecutor no tiene red, pero un plugin sí puede leer el token que se le entregue.
// Al conectar el login real, entregar la sesión solo si el usuario autoriza a ese plugin.
module.exports = function ({ Disposable, EventEmitter, poner, espacio }) {
    const sesiones = new Map(); // id del proveedor -> sesión
    const cambios = new EventEmitter();
    const texto = (v, n) => String(v == null ? '' : v).slice(0, n);

    const authentication = espacio('authentication', {
        getSession(proveedor, scopes, opciones) {
            const id = texto(proveedor, 40);
            const s = sesiones.get(id);
            if (s) return Promise.resolve(s);
            if (opciones && (opciones.createIfNone || opciones.forceNewSession)) {
                poner({ tipo: 'sesion-pedida', proveedor: id, scopes: (Array.isArray(scopes) ? scopes : []).slice(0, 20).map((x) => texto(x, 100)) });
                return Promise.reject(new Error('Inicio de sesión no disponible todavía en CodeIDE'));
            }
            return Promise.resolve(undefined);
        },
        getAccounts(proveedor) {
            const p = proveedor == null ? null : texto(proveedor, 40);
            return Promise.resolve([...sesiones.entries()].filter(([k]) => !p || k === p).map(([, s]) => s.account));
        },
        onDidChangeSessions: cambios.event,
    });

    const sinEvento = new EventEmitter();
    const debug = espacio('debug', {
        get activeDebugSession() { return undefined; },
        activeDebugConsole: { append() {}, appendLine() {} },
        breakpoints: [],
        onDidStartDebugSession: sinEvento.event,
        onDidTerminateDebugSession: sinEvento.event,
        onDidChangeActiveDebugSession: sinEvento.event,
        onDidChangeBreakpoints: sinEvento.event,
    });

    // Mensaje del host con una sesión nueva (o null para cerrarla)
    function manejar(m) {
        const id = texto(m.proveedor, 40);
        if (!id) throw new Error('Falta el proveedor');
        const x = m.sesion;
        if (x) {
            sesiones.set(id, {
                id: texto(x.id, 100), accessToken: texto(x.accessToken, 4000), scopes: (Array.isArray(x.scopes) ? x.scopes : []).slice(0, 20).map((s) => texto(s, 100)),
                account: { id: texto(x.account && x.account.id, 100), label: texto(x.account && x.account.label, 100) },
            });
        } else sesiones.delete(id);
        cambios.fire({ provider: { id, label: id } });
        return true;
    }
    return { authentication, debug, manejar };
};
