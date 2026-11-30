'use strict';
// Ampliación de la API de VS Code. Se carga desde runner.js (dentro del proceso aislado).
// Para añadir más APIs en el futuro: se agregan AQUÍ, sin tocar el núcleo del ejecutor.
module.exports = function crearExtras(p) {
    const { Position, Range, Disposable, Selection, poner, registro, comoTexto, llamarSeguro, crearDocumento, rango, token, coincide, jsonSeguro, parseSeguro } = p;
    registro.extra = { definicion: [], referencias: [], simbolos: [], acciones: [], firma: [], formatoRango: [] };

    const Enum = (...n) => { const o = {}; n.forEach((k, i) => { o[k] = i; o[i] = k; }); return o; };
    const reg = (lista, sel, prov, extra) => {
        const r = Object.assign({ sel, prov }, extra);
        registro.extra[lista].push(r);
        return new Disposable(() => { registro.extra[lista] = registro.extra[lista].filter((x) => x !== r); });
    };

    // ── Clases ──
    class Location { constructor(uri, r) { this.uri = uri; this.range = r instanceof Position ? new Range(r, r) : r; } }
    class DocumentSymbol { constructor(name, detail, kind, range, selectionRange) { this.name = name; this.detail = detail; this.kind = kind; this.range = range; this.selectionRange = selectionRange; this.children = []; } }
    class SymbolInformation { constructor(name, kind, containerName, location) { this.name = name; this.kind = kind; this.containerName = containerName; this.location = location; } }
    class CodeAction { constructor(title, kind) { this.title = title; this.kind = kind; } }
    class ParameterInformation { constructor(label, documentation) { this.label = label; this.documentation = documentation; } }
    class SignatureInformation { constructor(label, documentation) { this.label = label; this.documentation = documentation; this.parameters = []; } }
    class SignatureHelp { constructor() { this.signatures = []; this.activeSignature = 0; this.activeParameter = 0; } }
    class WorkspaceEdit {
        constructor() { this._e = []; }
        replace(uri, r, t) { this._e.push({ uri, range: r, newText: t }); }
        insert(uri, pos, t) { this.replace(uri, new Range(pos, pos), t); }
        delete(uri, r) { this.replace(uri, r, ''); }
        set(uri, edits) { for (const e of edits || []) this.replace(uri, e.range, e.newText); }
        get size() { return this._e.length; }
        entries() { return this._e.map((e) => [e.uri, [e]]); }
    }
    class ThemeColor { constructor(id) { this.id = id; } }
    class ThemeIcon { constructor(id, color) { this.id = id; this.color = color; } }
    class TreeItem { constructor(label, state) { this.label = label; this.collapsibleState = state; } }
    class CancellationTokenSource { constructor() { this.token = { isCancellationRequested: false, onCancellationRequested: () => new Disposable() }; } cancel() { this.token.isCancellationRequested = true; } dispose() {} }

    const clases = {
        Location, DocumentSymbol, SymbolInformation, CodeAction, ParameterInformation, SignatureInformation, SignatureHelp, WorkspaceEdit,
        ThemeColor, ThemeIcon, TreeItem, CancellationTokenSource,
        SymbolKind: Enum('File', 'Module', 'Namespace', 'Package', 'Class', 'Method', 'Property', 'Field', 'Constructor', 'Enum', 'Interface', 'Function', 'Variable', 'Constant', 'String', 'Number', 'Boolean', 'Array', 'Object', 'Key', 'Null', 'EnumMember', 'Struct', 'Event', 'Operator', 'TypeParameter'),
        CodeActionKind: { Empty: '', QuickFix: 'quickfix', Refactor: 'refactor', RefactorExtract: 'refactor.extract', RefactorInline: 'refactor.inline', RefactorRewrite: 'refactor.rewrite', Source: 'source', SourceOrganizeImports: 'source.organizeImports', SourceFixAll: 'source.fixAll' },
        TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
        FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
        ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 },
        ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
        EndOfLine: { LF: 1, CRLF: 2 },
        TextEditorRevealType: { Default: 0, InCenter: 1, InCenterIfOutsideViewport: 2, AtTop: 3 },
    };

    // ── Ediciones (el plugin pide cambiar texto; el teléfono las aplica) ──
    const uriTxt = (u) => String(u && u.toString ? u.toString() : u);
    const ediciones = (lista) => lista.slice(0, 500).map((e) => ({ uri: uriTxt(e.uri), rango: rango(e.range), texto: String(e.newText).slice(0, 200000) }));
    const nuevoBuilder = (uri) => {
        const e = [];
        return {
            replace: (r, t) => { e.push({ uri, range: r instanceof Position ? new Range(r, r) : r, newText: t }); },
            insert: (pos, t) => { e.push({ uri, range: new Range(pos, pos), newText: t }); },
            delete: (r) => { e.push({ uri, range: r, newText: '' }); },
            setEndOfLine() {},
            flush: () => { if (e.length) poner({ tipo: 'edicion', ediciones: ediciones(e) }); },
        };
    };
    const crearEditor = (doc) => ({
        document: doc, selection: new Selection(0, 0, 0, 0), selections: [new Selection(0, 0, 0, 0)], viewColumn: 1, options: { tabSize: 4, insertSpaces: true },
        edit(cb) { const b = nuevoBuilder(doc.uri); cb(b); b.flush(); return Promise.resolve(true); },
        insertSnippet(s) { poner({ tipo: 'snippet', texto: comoTexto(s).slice(0, 20000) }); return Promise.resolve(true); },
        revealRange() {}, setDecorations() {},
    });

    // ── Espacios nuevos (se mezclan con los del núcleo en runner.js) ──
    const languages = {
        registerDefinitionProvider: (sel, prov) => reg('definicion', sel, prov),
        registerReferenceProvider: (sel, prov) => reg('referencias', sel, prov),
        registerDocumentSymbolProvider: (sel, prov) => reg('simbolos', sel, prov),
        registerCodeActionsProvider: (sel, prov, meta) => reg('acciones', sel, prov, { meta }),
        registerSignatureHelpProvider: (sel, prov, ...disparadores) => reg('firma', sel, prov, { disparadores }),
        registerDocumentRangeFormattingEditProvider: (sel, prov) => reg('formatoRango', sel, prov),
    };
    const workspace = { applyEdit: (we) => { poner({ tipo: 'edicion', ediciones: ediciones(we && we._e ? we._e : []) }); return Promise.resolve(true); } };
    const commands = {
        registerTextEditorCommand: (nombre, fn, esto) => {
            registro.comandos.set(String(nombre), (...args) => {
                const ed = p.editorActual();
                if (!ed) throw new Error('No hay ningún archivo abierto');
                const b = nuevoBuilder(ed.document.uri);
                const r = fn.call(esto, ed, b, ...args);
                b.flush();
                return r;
            });
            return new Disposable(() => registro.comandos.delete(String(nombre)));
        },
    };
    const l10n = { t: (m, ...a) => String(m && typeof m === 'object' ? m.message : m).replace(/\{(\d+)\}/g, (_, i) => String(a[Number(i)])) };

    // ── Proveedores nuevos ──
    const aLocs = (res) => {
        const out = [];
        for (const x of Array.isArray(res) ? res : res ? [res] : []) {
            const loc = x && x.targetUri ? { uri: x.targetUri, range: x.targetSelectionRange || x.targetRange } : x;
            if (loc && loc.uri && loc.range && out.length < 100) out.push({ uri: uriTxt(loc.uri), rango: rango(loc.range) });
        }
        return out;
    };
    const aplanar = (lista, nivel, out, padre) => {
        for (const s of Array.isArray(lista) ? lista : []) {
            if (out.length >= 500) return;
            const loc = s.location;
            out.push({ nombre: String(s.name).slice(0, 120), detalle: s.detail ? String(s.detail).slice(0, 120) : null, tipo: Number(s.kind), rango: rango(s.range || (loc && loc.range)), seleccion: rango(s.selectionRange), padre: padre || s.containerName || null, nivel });
            if (s.children && nivel < 5) aplanar(s.children, nivel + 1, out, String(s.name));
        }
    };
    const rangoDe = (r) => new Range(r && r.ini ? r.ini.l : 0, r && r.ini ? r.ini.c : 0, r && r.fin ? r.fin.l : 0, r && r.fin ? r.fin.c : 0);

    async function proveedor(tipo, a) {
        const { doc, p: pos, extra } = a;
        const L = (n) => registro.extra[n].filter((x) => coincide(x.sel, doc));
        const llamar = (r, fn, args) => Promise.resolve(llamarSeguro(r.prov[fn], r.prov, args));
        if (tipo === 'definicion') {
            const out = [];
            for (const r of L('definicion')) if (typeof r.prov.provideDefinition === 'function') out.push(...aLocs(await llamar(r, 'provideDefinition', [doc, pos, token()])));
            return out.slice(0, 100);
        }
        if (tipo === 'referencias') {
            const out = [];
            for (const r of L('referencias')) if (typeof r.prov.provideReferences === 'function') out.push(...aLocs(await llamar(r, 'provideReferences', [doc, pos, { includeDeclaration: true }, token()])));
            return out.slice(0, 100);
        }
        if (tipo === 'simbolos') {
            const out = [];
            for (const r of L('simbolos')) if (typeof r.prov.provideDocumentSymbols === 'function') aplanar(await llamar(r, 'provideDocumentSymbols', [doc, token()]), 0, out, null);
            return out;
        }
        if (tipo === 'acciones') {
            const out = [];
            for (const r of L('acciones')) {
                if (typeof r.prov.provideCodeActions !== 'function') continue;
                const res = await llamar(r, 'provideCodeActions', [doc, rangoDe(extra && extra.rango), { diagnostics: [], only: undefined, triggerKind: 1 }, token()]);
                for (const x of Array.isArray(res) ? res : []) {
                    if (!x || out.length >= 50) continue;
                    const cmd = x.command ? { comando: String(x.command.command), titulo: String(x.command.title || ''), args: parseSeguro(jsonSeguro(x.command.arguments || []), []) } : null;
                    out.push({ titulo: String(x.title).slice(0, 120), tipo: x.kind ? String(x.kind) : null, preferida: Boolean(x.isPreferred), ediciones: x.edit && x.edit._e ? ediciones(x.edit._e) : [], comando: cmd });
                }
            }
            return out;
        }
        if (tipo === 'firma') {
            for (const r of L('firma')) {
                if (typeof r.prov.provideSignatureHelp !== 'function') continue;
                const h = await llamar(r, 'provideSignatureHelp', [doc, pos, token(), { triggerKind: 1, isRetrigger: false }]);
                if (!h || !Array.isArray(h.signatures)) continue;
                return {
                    firmas: h.signatures.slice(0, 10).map((s) => ({
                        etiqueta: String(s.label).slice(0, 300), documentacion: comoTexto(s.documentation).slice(0, 1000),
                        parametros: (s.parameters || []).slice(0, 30).map((q) => ({ etiqueta: typeof q.label === 'string' ? q.label.slice(0, 120) : Array.isArray(q.label) ? String(s.label).slice(q.label[0], q.label[1]) : '', documentacion: comoTexto(q.documentation).slice(0, 500) })),
                    })),
                    activa: h.activeSignature | 0, parametroActivo: h.activeParameter | 0,
                };
            }
            return null;
        }
        if (tipo === 'formato-rango') {
            const out = [];
            for (const r of L('formatoRango')) {
                if (typeof r.prov.provideDocumentRangeFormattingEdits !== 'function') continue;
                const e = await llamar(r, 'provideDocumentRangeFormattingEdits', [doc, rangoDe(extra && extra.rango), { tabSize: 4, insertSpaces: true }, token()]);
                for (const x of Array.isArray(e) ? e : []) if (out.length < 500) out.push({ rango: rango(x.range), texto: String(x.newText).slice(0, 200000) });
            }
            return out;
        }
        throw new Error('Tipo de proveedor desconocido: ' + tipo);
    }

    return { clases, languages, workspace, commands, l10n, proveedor, crearEditor };
};
