'use strict';
// Ampliación del ejecutor aislado (se carga desde runner.js):
//   · fs de SOLO LECTURA limitado a la carpeta del propio plugin (varios plugins leen sus imágenes/JSON)
//   · diálogos (showQuickPick, showInputBox): el IDE los muestra y devuelve la respuesta
//   · paneles web (createWebviewPanel): el HTML y los mensajes salen como "acciones" hacia el IDE;
//     lo que el usuario hace en el panel vuelve con los mensajes 'webview-msg' (ver manejar)
//   · APIs menores que solo necesitan una respuesta vacía (env.appRoot, diagnósticos, lm, startDebugging)
module.exports = function ({ vscode, espacio, EventEmitter, poner, DIR, dentro, fs, path, pluginId, jsonSeguro, parseSeguro }) {
    const txt = (v, n) => String(v == null ? '' : v).slice(0, n);

    // ── fs de solo lectura ──
    const resolver = (p) => {
        let s = String(p);
        if (s === '/ext' || s.startsWith('/ext/')) s = path.join(DIR, s.slice(4));
        const a = path.resolve(DIR, s);
        return dentro(a) ? a : null;
    };
    const noExiste = (p) => Object.assign(new Error("ENOENT: no such file or directory, '" + txt(p, 200) + "'"), { code: 'ENOENT', errno: -2 });
    const soloLectura = () => Object.assign(new Error('EROFS: el entorno aislado de CodeIDE no permite escribir archivos'), { code: 'EROFS', errno: -30 });
    const sobre = (p) => { const a = resolver(p); if (!a) throw noExiste(p); return a; };
    const stat = (a) => { const s = fs.statSync(a); return { size: s.size, mtimeMs: s.mtimeMs, mtime: new Date(s.mtimeMs), isFile: () => s.isFile(), isDirectory: () => s.isDirectory(), isSymbolicLink: () => false }; };
    const sync = {
        readFileSync: (p, o) => { const a = sobre(p); if (fs.statSync(a).size > 20 * 1024 * 1024) throw Object.assign(new Error('Archivo demasiado grande'), { code: 'EFBIG' }); return fs.readFileSync(a, o); },
        existsSync: (p) => { const a = resolver(p); return !!a && fs.existsSync(a); },
        readdirSync: (p, o) => {
            const a = sobre(p);
            if (o && o.withFileTypes) return fs.readdirSync(a, { withFileTypes: true }).map((e) => ({ name: e.name, isFile: () => e.isFile(), isDirectory: () => e.isDirectory(), isSymbolicLink: () => false }));
            return fs.readdirSync(a);
        },
        statSync: (p) => stat(sobre(p)),
        lstatSync: (p) => stat(sobre(p)),
        accessSync: (p) => { const a = sobre(p); if (!fs.existsSync(a)) throw noExiste(p); },
    };
    const aCallback = (f) => (...a) => { const cb = typeof a[a.length - 1] === 'function' ? a.pop() : null; let r, e = null; try { r = f(...a); } catch (x) { e = x; } if (cb) queueMicrotask(() => cb(e, r)); };
    const cbs = {}, promesas = {};
    for (const [n, f] of Object.entries({ readFile: sync.readFileSync, readdir: sync.readdirSync, stat: sync.statSync, lstat: sync.lstatSync, access: sync.accessSync })) {
        cbs[n] = aCallback(f);
        promesas[n] = (...a) => new Promise((ok, mal) => { try { ok(f(...a)); } catch (e) { mal(e); } });
    }
    const bloqueadas = {};
    for (const n of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'unlinkSync', 'rmSync', 'rmdirSync', 'renameSync', 'copyFileSync', 'createWriteStream', 'writeFile', 'appendFile', 'mkdir', 'unlink', 'rm', 'rmdir', 'rename', 'copyFile']) bloqueadas[n] = () => { throw soloLectura(); };
    for (const n of ['writeFile', 'appendFile', 'mkdir', 'unlink', 'rm', 'rmdir', 'rename', 'copyFile']) promesas[n] = () => Promise.reject(soloLectura());
    const fsFalso = Object.freeze({ ...sync, ...cbs, ...bloqueadas, promises: Object.freeze(promesas), constants: Object.freeze({ F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 }) });

    // ── Ayudante: añade miembros a un espacio ya creado, sin perder los que tenía ──
    const extender = (ns, nuevos) => {
        const m = {};
        if (vscode[ns]) Object.defineProperties(m, Object.getOwnPropertyDescriptors(vscode[ns]));
        Object.defineProperties(m, Object.getOwnPropertyDescriptors(nuevos));
        vscode[ns] = espacio(ns, m);
    };
    const sinEvento = new EventEmitter();

    // ── Diálogos ──
    const esperando = new Map(); let nDialogo = 0;
    const preguntar = (clase, datos, convertir) => new Promise((ok) => {
        if (esperando.size >= 20) return ok(undefined);
        const id = 'd' + (++nDialogo);
        esperando.set(id, (v) => ok(convertir(v)));
        poner({ tipo: 'dialogo', id, clase, ...datos });
    });

    // ── Paneles web ──
    const paneles = new Map(); let nPanel = 0;
    function crearPanel(tipoVista, titulo0, opcionesMostrar, opciones) {
        if (paneles.size >= 5) throw new Error('Demasiados paneles abiertos a la vez');
        const id = 'w' + (++nPanel), op = opciones || {};
        const emMsg = new EventEmitter(), emDis = new EventEmitter(), emVista = new EventEmitter();
        let html = '', titulo = txt(titulo0, 100), vivo = true;
        const columna = typeof opcionesMostrar === 'number' ? opcionesMostrar : (opcionesMostrar && opcionesMostrar.viewColumn) || 1;
        const cerrar = (avisar) => { if (!vivo) return; vivo = false; paneles.delete(id); if (avisar) poner({ tipo: 'webview-cerrar', panel: id }); emDis.fire(); emDis.dispose(); };
        const panel = {
            viewType: txt(tipoVista, 100), options: op, visible: true, active: true, viewColumn: columna, iconPath: undefined,
            get title() { return titulo; },
            set title(v) { titulo = txt(v, 100); poner({ tipo: 'webview-titulo', panel: id, titulo }); },
            webview: {
                options: op, cspSource: 'codeide-recurso:',
                get html() { return html; },
                set html(v) { html = txt(v, 2 * 1024 * 1024); poner({ tipo: 'webview-html', panel: id, html }); },
                postMessage(mensaje) {
                    const j = jsonSeguro(mensaje);
                    if (j.length > 1024 * 1024) return Promise.resolve(false);
                    poner({ tipo: 'webview-mensaje', panel: id, mensaje: parseSeguro(j, null) });
                    return Promise.resolve(true);
                },
                onDidReceiveMessage: emMsg.event,
                // Archivo del propio plugin -> dirección que el servidor entrega en /ph/p/<plugin>/recurso/<ruta>
                asWebviewUri(u) {
                    let ruta = String((u && (u.path || u.fsPath)) || '');
                    ruta = (ruta.startsWith('/ext/') ? ruta.slice(5) : ruta).replace(/^\/+/, '');
                    if (!ruta || ruta.split('/').includes('..')) throw new Error('Ruta de recurso no válida');
                    const url = '/ph/p/' + pluginId + '/recurso/' + ruta.split('/').map(encodeURIComponent).join('/');
                    return { scheme: 'codeide-recurso', path: url, fsPath: url, toString: () => url, toJSON: () => url };
                },
            },
            onDidDispose: emDis.event, onDidChangeViewState: emVista.event,
            reveal() { poner({ tipo: 'webview-mostrar', panel: id }); },
            dispose() { cerrar(true); },
        };
        paneles.set(id, { recibir: (m) => emMsg.fire(m), cerrar });
        poner({ tipo: 'webview-crear', panel: id, vista: panel.viewType, titulo, columna, scripts: !!op.enableScripts });
        return panel;
    }

    if (!vscode.ViewColumn) vscode.ViewColumn = { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 };

    extender('window', {
        createWebviewPanel: crearPanel,
        showQuickPick(lista, opciones) {
            return Promise.resolve(lista).then((xs) => {
                xs = (Array.isArray(xs) ? xs : []).slice(0, 200);
                const vista = xs.map((x) => (typeof x === 'string' ? { etiqueta: txt(x, 200) } : { etiqueta: txt(x && x.label, 200), descripcion: txt(x && x.description, 200), detalle: txt(x && x.detail, 300) }));
                const multi = !!(opciones && opciones.canPickMany);
                return preguntar('seleccion', { items: vista, multiple: multi, titulo: txt(opciones && opciones.title, 120), ayuda: txt(opciones && opciones.placeHolder, 120) },
                    (v) => (multi ? (Array.isArray(v) ? v.map((i) => xs[i]).filter((x) => x !== undefined) : undefined) : (Number.isInteger(v) ? xs[v] : undefined)));
            });
        },
        showInputBox: (o) => preguntar('texto', { titulo: txt(o && o.title, 120), ayuda: txt(o && o.prompt, 200), valor: txt(o && o.value, 500), marcador: txt(o && o.placeHolder, 120), secreto: !!(o && o.password) },
            (v) => (typeof v === 'string' ? v.slice(0, 5000) : undefined)),
        showOpenDialog: () => Promise.resolve(undefined), // sin disco del usuario: se trata como "cancelado"
        showSaveDialog: () => Promise.resolve(undefined),
    });
    extender('env', { appRoot: '/ext' });
    extender('languages', { getDiagnostics: () => [], onDidChangeDiagnostics: sinEvento.event });
    extender('debug', { startDebugging: () => Promise.resolve(false) }); // "no se pudo iniciar"
    vscode.lm = espacio('lm', { selectChatModels: () => Promise.resolve([]), onDidChangeChatModels: sinEvento.event }); // sin modelos de IA (aquí se podrá conectar tu servidor de IA)

    // Mensajes que llegan desde el IDE
    function manejar(m) {
        switch (m.t) {
            case 'pendientes': return true; // las acciones pendientes se entregan al empezar cualquier llamada
            case 'dialogo-respuesta': { const f = esperando.get(String(m.id)); if (f) { esperando.delete(String(m.id)); f(m.valor); } return true; }
            case 'webview-msg': {
                const p = paneles.get(String(m.panel));
                if (!p) throw new Error('Ese panel ya no existe');
                p.recibir(parseSeguro(jsonSeguro(m.mensaje), null));
                return true;
            }
            case 'webview-cerrado': { const p = paneles.get(String(m.panel)); if (p) p.cerrar(false); return true; }
            default: throw new Error('Mensaje desconocido');
        }
    }
    return { fs: fsFalso, manejar };
};
