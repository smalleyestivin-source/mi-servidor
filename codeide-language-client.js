'use strict';
/*
 * CodeIDE Language Client (capa 2b) — Node.js
 * ---------------------------------------------------------------------------
 * Conecta un servidor de lenguaje LSP (Pyright, lua-language-server, …) al objeto `vscode` de CodeIDE:
 *   completion (+resolve), hover, definición, referencias, símbolos, formato, ayuda de firma, renombrar,
 *   resaltado de símbolos y diagnósticos. Sincroniza los documentos solo (didOpen/didChange con texto completo).
 * Lo que el servidor declare y aquí no se traduzca queda en `client.unsupported` (no se oculta).
 *
 *   const { createLanguageClient } = require('./codeide-language-client.js');
 *   const rpc = new StdioJsonRpc(procesoDelServidor);               // capa 2
 *   const client = createLanguageClient({ api: runtime.api, rpc, id: 'python', documentSelector: [{ language: 'python' }], rootUri });
 *   await client.start();   …   await client.stop();
 *
 * Los errores del servidor NUNCA llegan al plugin ni al host: cada petición falla "en silencio" con undefined y se
 * reporta por client.on('error'). Un servidor que se cuelga o responde basura no tumba la aplicación.
 */
const { EventEmitter } = require('events');
const MAX_DOC = 5 * 1024 * 1024, MAX_ITEMS = 500, MAX_SYMBOLS = 5000, MAX_DIAGS = 1000;
const CANCELLED = new Set([-32800, -32801, -32802]); // RequestCancelled, ContentModified, ServerCancelled

function createLanguageClient(opts) {
  if (!opts || !opts.api || !opts.rpc) throw new TypeError('createLanguageClient needs { api, rpc }');
  return new LanguageClient(opts);
}

class LanguageClient extends EventEmitter {
  constructor({ api, rpc, id = 'language-server', name = id, documentSelector = [{ language: '*' }], rootUri = null, workspaceFolders, initializationOptions, settings = {}, requestTimeout = 15000, languages }) {
    super();
    Object.assign(this, { api, rpc, id, name, documentSelector, rootUri, initializationOptions, settings, requestTimeout });
    this.languages = languages || api.languages; this.workspaceFolders = workspaceFolders || (rootUri ? [{ uri: String(rootUri), name: 'workspace' }] : null);
    this.capabilities = null; this.unsupported = []; this.state = 'stopped'; this._docs = new Map(); this._ver = 0; this._disposables = []; this._items = new WeakMap(); this._diag = null;
    this.on('error', () => {}); // un 'error' sin oyentes tumbaría el proceso: aquí nunca
  }

  // ── conversión de tipos ──
  _pos(p) { return new this.api.Position(p.line, p.character); }
  _range(r) { return new this.api.Range(this._pos(r.start), this._pos(r.end)); }
  _lspPos(p) { return { line: p.line, character: p.character }; }
  _lspRange(r) { return { start: this._lspPos(r.start), end: this._lspPos(r.end) }; }
  _uri(u) { return this.api.Uri.parse(String(u)); }
  _md(c) {
    if (c == null) return undefined; if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map((x) => this._md(x)).filter((x) => x !== undefined).join('\n\n');
    if (c.kind === 'markdown') return new this.api.MarkdownString(String(c.value));
    if (c.kind === 'plaintext') return String(c.value);
    if (c.language !== undefined) return new this.api.MarkdownString('```' + c.language + '\n' + c.value + '\n```');
    return typeof c.value === 'string' ? c.value : undefined;
  }
  _edit(e) { return this.api.TextEdit.replace(this._range(e.range), String(e.newText)); }
  _workspaceEdit(we) {
    const out = new this.api.WorkspaceEdit();
    const add = (uri, edits) => { for (const e of edits || []) out.replace(this._uri(uri), this._range(e.range), String(e.newText)); };
    if (we && we.changes) for (const [uri, edits] of Object.entries(we.changes)) add(uri, edits);
    if (we && Array.isArray(we.documentChanges)) for (const dc of we.documentChanges) if (dc && dc.textDocument && dc.edits) add(dc.textDocument.uri, dc.edits);
    return out;
  }
  _locations(r) {
    const list = r == null ? [] : Array.isArray(r) ? r : [r];
    return list.slice(0, MAX_ITEMS).map((l) => (l.targetUri ? new this.api.Location(this._uri(l.targetUri), this._range(l.targetSelectionRange || l.targetRange)) : new this.api.Location(this._uri(l.uri), this._range(l.range))));
  }

  // ── comunicación segura ──
  async _request(method, params, token) {
    if (this.state !== 'running') return undefined;
    if (token && token.isCancellationRequested) return undefined;
    try { const r = await this.rpc.request(method, params, this.requestTimeout); return token && token.isCancellationRequested ? undefined : r; }
    catch (e) { if (!CANCELLED.has(e && e.code)) this.emit('error', Object.assign(new Error(`${this.id}: ${method}: ${e && e.message}`), { cause: e })); return undefined; }
  }
  _text(doc) { try { const t = doc.getText(); return typeof t === 'string' && t.length <= MAX_DOC ? t : null; } catch (_) { return null; } }
  // Mantiene el servidor al día con el texto del documento (texto completo; válido con cualquier tipo de sincronización)
  _sync(doc) {
    const text = this._text(doc); if (text === null) return false;
    const uri = String(doc.uri), known = this._docs.get(uri);
    if (!known) { this._docs.set(uri, { text, version: ++this._ver }); this.rpc.notify('textDocument/didOpen', { textDocument: { uri, languageId: String(doc.languageId || 'plaintext'), version: this._ver, text } }); }
    else if (known.text !== text) { known.text = text; known.version = ++this._ver; this.rpc.notify('textDocument/didChange', { textDocument: { uri, version: known.version }, contentChanges: [{ text }] }); }
    return true;
  }
  didSave(doc) { if (this.state === 'running' && this._docs.has(String(doc.uri))) this.rpc.notify('textDocument/didSave', { textDocument: { uri: String(doc.uri) }, text: this._text(doc) }); }
  didClose(doc) { const uri = String(doc.uri); if (this.state === 'running' && this._docs.delete(uri)) { this.rpc.notify('textDocument/didClose', { textDocument: { uri } }); } }
  _td(doc, pos) { return { textDocument: { uri: String(doc.uri) }, position: this._lspPos(pos) }; }
  _with(doc, pos, token, method, extra, convert) { // patrón común de las peticiones sobre una posición
    if (!this._sync(doc)) return Promise.resolve(undefined);
    return this._request(method, Object.assign(this._td(doc, pos), extra || {}), token).then((r) => { try { return r == null ? undefined : convert(r); } catch (e) { this.emit('error', e); return undefined; } });
  }

  // ── arranque ──
  async start() {
    if (this.state !== 'stopped') throw new Error(`client is ${this.state}`);
    this.state = 'starting'; const api = this.api;
    const sel = this.documentSelector, rpc = this.rpc;
    rpc.onNotification('textDocument/publishDiagnostics', (p) => this._diagnostics(p));
    rpc.onNotification('window/showMessage', (p) => this._show(p));
    rpc.onNotification('window/logMessage', (p) => this.emit('log', p));
    rpc.onNotification('$/logTrace', (p) => this.emit('log', p));
    rpc.onRequest('window/showMessageRequest', async (p) => { const acts = (p.actions || []).map((a) => a.title); const pick = await this._show(p, acts); return pick ? (p.actions || []).find((a) => a.title === pick) || null : null; });
    rpc.onRequest('workspace/configuration', (p) => (p.items || []).map((it) => this._setting(it.section)));
    rpc.onRequest('workspace/workspaceFolders', () => this.workspaceFolders);
    rpc.onRequest('client/registerCapability', () => null); rpc.onRequest('client/unregisterCapability', () => null); rpc.onRequest('window/workDoneProgress/create', () => null);
    rpc.onRequest('workspace/applyEdit', async (p) => { try { return { applied: !!(await api.workspace.applyEdit(this._workspaceEdit(p.edit))) }; } catch (e) { return { applied: false, failureReason: String(e && e.message) }; } });
    let init;
    try {
      init = await rpc.request('initialize', { processId: null, clientInfo: { name: 'CodeIDE', version: '0.3.0' }, rootUri: this.rootUri ? String(this.rootUri) : null, workspaceFolders: this.workspaceFolders, initializationOptions: this.initializationOptions, trace: 'off', capabilities: CLIENT_CAPABILITIES }, this.requestTimeout * 2);
    } catch (e) { this.state = 'stopped'; throw new Error(`${this.id}: initialize failed: ${e && e.message}`); }
    this.capabilities = (init && init.capabilities) || {}; this.state = 'running'; rpc.notify('initialized', {});
    rpc.on('close', () => { if (this.state === 'running') { this.state = 'stopped'; this.emit('stopped'); } });
    const c = this.capabilities, L = this.languages, add = (d) => this._disposables.push(d), self = this, ok = (v) => v === true || (v && typeof v === 'object');
    this._diag = L.createDiagnosticCollection(this.id);
    if (c.completionProvider) add(L.registerCompletionItemProvider(sel, {
      provideCompletionItems: (doc, pos, token, ctx) => this._with(doc, pos, token, 'textDocument/completion', { context: { triggerKind: ctx && ctx.triggerCharacter ? 2 : 1, triggerCharacter: ctx && ctx.triggerCharacter } }, (r) => {
        const raw = Array.isArray(r) ? r : r.items || []; const items = raw.slice(0, MAX_ITEMS).map((i) => this._completion(i)); return Array.isArray(r) ? items : new api.CompletionList(items, !!r.isIncomplete);
      }),
      resolveCompletionItem: c.completionProvider.resolveProvider ? async (item) => { const raw = self._items.get(item); if (!raw) return item; const r = await self._request('completionItem/resolve', raw); if (r) { if (r.detail) item.detail = r.detail; if (r.documentation) item.documentation = self._md(r.documentation); if (r.additionalTextEdits) item.additionalTextEdits = r.additionalTextEdits.map((e) => self._edit(e)); } return item; } : undefined
    }, ...(c.completionProvider.triggerCharacters || [])));
    if (ok(c.hoverProvider)) add(L.registerHoverProvider(sel, { provideHover: (doc, pos, token) => this._with(doc, pos, token, 'textDocument/hover', null, (r) => { const parts = [].concat(r.contents).map((x) => this._md(x)).filter((x) => x !== undefined && x !== ''); return parts.length ? new api.Hover(parts, r.range ? this._range(r.range) : undefined) : undefined; }) }));
    if (ok(c.definitionProvider)) add(L.registerDefinitionProvider(sel, { provideDefinition: (doc, pos, token) => this._with(doc, pos, token, 'textDocument/definition', null, (r) => this._locations(r)) }));
    if (ok(c.referencesProvider)) add(L.registerReferenceProvider(sel, { provideReferences: (doc, pos, ctx, token) => this._with(doc, pos, token, 'textDocument/references', { context: { includeDeclaration: !(ctx && ctx.includeDeclaration === false) } }, (r) => this._locations(r)) }));
    if (ok(c.documentHighlightProvider)) add(L.registerDocumentHighlightProvider(sel, { provideDocumentHighlights: (doc, pos, token) => this._with(doc, pos, token, 'textDocument/documentHighlight', null, (r) => r.slice(0, MAX_ITEMS).map((h) => new api.DocumentHighlight(this._range(h.range), (h.kind || 1) - 1))) }));
    if (ok(c.documentSymbolProvider)) add(L.registerDocumentSymbolProvider(sel, { provideDocumentSymbols: (doc, token) => { if (!this._sync(doc)) return undefined; let n = 0; const conv = (s, depth) => { if (++n > MAX_SYMBOLS || depth > 50) return null; if (s.location) return new api.SymbolInformation(s.name, (s.kind || 1) - 1, s.containerName || '', new api.Location(this._uri(s.location.uri), this._range(s.location.range))); const d = new api.DocumentSymbol(s.name, s.detail || '', (s.kind || 1) - 1, this._range(s.range), this._range(s.selectionRange)); d.children = (s.children || []).map((x) => conv(x, depth + 1)).filter(Boolean); return d; }; return this._request('textDocument/documentSymbol', { textDocument: { uri: String(doc.uri) } }, token).then((r) => (Array.isArray(r) ? r.map((s) => conv(s, 0)).filter(Boolean) : undefined)); } }));
    if (ok(c.documentFormattingProvider)) add(L.registerDocumentFormattingEditProvider(sel, { provideDocumentFormattingEdits: (doc, options, token) => { if (!this._sync(doc)) return undefined; return this._request('textDocument/formatting', { textDocument: { uri: String(doc.uri) }, options: { tabSize: (options && options.tabSize) || 4, insertSpaces: !(options && options.insertSpaces === false) } }, token).then((r) => (Array.isArray(r) ? r.slice(0, 5000).map((e) => this._edit(e)) : undefined)); } }));
    if (c.signatureHelpProvider) add(L.registerSignatureHelpProvider(sel, { provideSignatureHelp: (doc, pos, token) => this._with(doc, pos, token, 'textDocument/signatureHelp', null, (r) => { const h = new api.SignatureHelp(); h.signatures = (r.signatures || []).slice(0, 50).map((s) => { const si = new api.SignatureInformation(s.label, this._md(s.documentation)); si.parameters = (s.parameters || []).map((p) => new api.ParameterInformation(p.label, this._md(p.documentation))); if (s.activeParameter !== undefined) si.activeParameter = s.activeParameter; return si; }); h.activeSignature = r.activeSignature || 0; h.activeParameter = r.activeParameter || 0; return h.signatures.length ? h : undefined; }) }, ...((c.signatureHelpProvider.triggerCharacters) || [])));
    if (ok(c.renameProvider)) add(L.registerRenameProvider(sel, {
      provideRenameEdits: (doc, pos, newName, token) => this._with(doc, pos, token, 'textDocument/rename', { newName: String(newName) }, (r) => this._workspaceEdit(r)),
      prepareRename: c.renameProvider.prepareProvider ? (doc, pos, token) => this._with(doc, pos, token, 'textDocument/prepareRename', null, (r) => (r.range ? { range: this._range(r.range), placeholder: r.placeholder } : r.start ? this._range(r) : undefined)) : undefined
    }));
    const known = ['completionProvider', 'hoverProvider', 'definitionProvider', 'referencesProvider', 'documentHighlightProvider', 'documentSymbolProvider', 'documentFormattingProvider', 'signatureHelpProvider', 'renameProvider', 'textDocumentSync', 'positionEncoding', 'workspace', 'experimental'];
    this.unsupported = Object.keys(c).filter((k) => c[k] && !known.includes(k)); this.emit('ready', this.unsupported);
    return this;
  }

  _completion(i) {
    const api = this.api, label = typeof i.label === 'string' ? i.label : String((i.label && i.label.label) || '');
    const ci = new api.CompletionItem(label, i.kind ? i.kind - 1 : undefined);
    if (i.detail) ci.detail = String(i.detail); if (i.documentation) ci.documentation = this._md(i.documentation);
    if (i.sortText) ci.sortText = i.sortText; if (i.filterText) ci.filterText = i.filterText; if (i.preselect) ci.preselect = true; if (i.commitCharacters) ci.commitCharacters = i.commitCharacters;
    if (i.tags && i.tags.includes(1)) ci.tags = [1];
    const text = i.textEdit ? i.textEdit.newText : i.insertText !== undefined ? i.insertText : label;
    ci.insertText = i.insertTextFormat === 2 ? new api.SnippetString(String(text)) : String(text);
    if (i.textEdit) { const te = i.textEdit; if (te.range) ci.range = this._range(te.range); else if (te.insert && te.replace) ci.range = { inserting: this._range(te.insert), replacing: this._range(te.replace) }; }
    if (i.additionalTextEdits) ci.additionalTextEdits = i.additionalTextEdits.map((e) => this._edit(e));
    if (i.command) ci.command = { command: i.command.command, title: i.command.title, arguments: i.command.arguments };
    this._items.set(ci, i); return ci;
  }
  _diagnostics(p) {
    if (!p || !p.uri || !this._diag) return; const api = this.api, sev = [0, 0, 1, 2, 3];
    const list = (p.diagnostics || []).slice(0, MAX_DIAGS).map((d) => {
      const x = new api.Diagnostic(this._range(d.range), String(d.message), sev[d.severity] === undefined ? 0 : sev[d.severity]);
      if (d.source) x.source = d.source; if (d.code !== undefined) x.code = typeof d.code === 'object' && d.code ? d.code.value : d.code; if (d.tags) x.tags = d.tags;
      if (d.relatedInformation && api.DiagnosticRelatedInformation) x.relatedInformation = d.relatedInformation.slice(0, 20).map((r) => new api.DiagnosticRelatedInformation(new api.Location(this._uri(r.location.uri), this._range(r.location.range)), String(r.message)));
      return x;
    });
    try { this._diag.set(this._uri(p.uri), list); } catch (e) { this.emit('error', e); }
  }
  _show(p, actions) { const w = this.api.window; const f = p.type === 1 ? w.showErrorMessage : p.type === 2 ? w.showWarningMessage : w.showInformationMessage; try { return Promise.resolve(f.call(w, String(p.message), ...(actions || []))).catch(() => undefined); } catch (_) { return Promise.resolve(undefined); } }
  _setting(section) { if (!section) return this.settings; let cur = this.settings; for (const part of String(section).split('.')) { if (cur && typeof cur === 'object' && part in cur) cur = cur[part]; else return null; } return cur; }

  async stop() {
    if (this.state !== 'running') { this.state = 'stopped'; return; }
    this.state = 'stopping';
    try { await this.rpc.request('shutdown', null, 3000); this.rpc.notify('exit'); } catch (_) {}
    for (const d of this._disposables.splice(0)) { try { d && d.dispose && d.dispose(); } catch (_) {} }
    try { this._diag && this._diag.dispose(); } catch (_) {} this._docs.clear(); try { this.rpc.dispose(); } catch (_) {}
    this.state = 'stopped'; this.emit('stopped');
  }
}

const CLIENT_CAPABILITIES = {
  workspace: { applyEdit: true, workspaceFolders: true, configuration: true, workspaceEdit: { documentChanges: true } },
  textDocument: {
    synchronization: { didSave: true, dynamicRegistration: false }, publishDiagnostics: { relatedInformation: true, tagSupport: { valueSet: [1, 2] } },
    completion: { completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'], resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] }, tagSupport: { valueSet: [1] }, insertReplaceSupport: true }, contextSupport: true },
    hover: { contentFormat: ['markdown', 'plaintext'] }, definition: { linkSupport: true }, references: {}, documentHighlight: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true }, formatting: {}, signatureHelp: { signatureInformation: { documentationFormat: ['markdown', 'plaintext'], parameterInformation: { labelOffsetSupport: false } } },
    rename: { prepareSupport: true }
  },
  window: { showMessage: { messageActionItem: { additionalPropertiesSupport: false } }, workDoneProgress: false }, general: { positionEncodings: ['utf-16'] }
};

module.exports = { createLanguageClient, LanguageClient, CLIENT_CAPABILITIES };
