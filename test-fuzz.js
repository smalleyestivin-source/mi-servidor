'use strict';
// Pruebas de estrés con entradas aleatorias (semilla fija: reproducibles). Ninguna debe lanzar excepciones ni colgarse.
const { EventEmitter } = require('events');
const C = require('./codeide-mobile-api.js'), P = require('./codeide-power-layer.js'), D = require('./codeide-device-adapter.js');
let s = 123456789; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const junk = () => pick([undefined, null, NaN, Infinity, -Infinity, -1, 0, 1, 1e308, -1e308, 'abc', '', '0', {}, [], [1, 2], true, false, () => 1, Symbol('x'), { valueOf() { throw new Error('boom'); } }, 12.5, 2 ** 53, 'x'.repeat(1000)]);
const str = (len) => { const al = '{}[]()*?.,\\/^$|+<>"\'&; \n\tabcXYZ019-_*{,}'; let o = ''; for (let i = 0; i < len; i++) o += al[Math.floor(rnd() * al.length)]; return o; };
let n = 0, bad = 0; const ok = (c, name, extra) => { n++; if (!c) bad++; console.log((c ? '  ✔ ' : '  ✖ ') + name + (c || !extra ? '' : '  → ' + extra)); };
const safe = (f) => { try { f(); return null; } catch (e) { return e; } };
let err;
err = null; for (let i = 0; i < 5000 && !err; i++) err = safe(() => { const p = D.classifyDevice({ width: junk(), height: junk(), dpr: junk(), pointer: junk(), hover: junk(), fontScale: junk(), keyboardHeight: junk(), insets: junk(), posture: junk(), foldable: junk(), platform: junk() }); D.planLayout(p); D.cssText(p); if (!Number.isFinite(p.width) || !Number.isFinite(p.minTouchTarget) || !Number.isFinite(p.baseFont)) throw new Error('valor no finito'); });
ok(!err, 'classifyDevice/planLayout/cssText con 5000 métricas basura', err && err.stack);
err = null; for (const bad2 of [undefined, null, 5, 'x', [], () => 1, Symbol.iterator]) err = err || safe(() => D.classifyDevice(bad2)); ok(!err, 'classifyDevice con entradas que no son objetos', err && err.message);
err = null; for (let i = 0; i < 3000 && !err; i++) err = safe(() => { const html = rnd() < 0.2 ? junk() : str(Math.floor(rnd() * 300)) + pick(['<head>', '<html>', '<HEAD lang=x>', '', '<meta name=viewport>']) + str(20); const out = D.adaptWebviewHtml(html, D.classifyDevice({ width: 400, height: 800 })); if (typeof out !== 'string') throw new Error('no devolvió texto'); if (D.adaptWebviewHtml(out, D.classifyDevice({ width: 400, height: 800 })) !== out) throw new Error('no idempotente'); });
ok(!err, 'adaptWebviewHtml con 3000 HTML aleatorios: siempre texto e idempotente', err && err.stack);
err = null; for (let i = 0; i < 5000 && !err; i++) err = safe(() => { const r = P.negotiateEngine({ engines: { vscode: rnd() < 0.5 ? junk() : str(8) } }, rnd() < 0.2 ? junk() : '1.90.0'); if (typeof r.compatible !== 'boolean') throw new Error('sin veredicto'); P.classifyExtension(junk()); P.negotiateEngine(junk()); });
ok(!err, 'negotiateEngine/classifyExtension con 5000 manifiestos basura: siempre dan veredicto', err && err.stack);
// JSON-RPC: bytes aleatorios, mensajes partidos, cabeceras falsas
function fakeProc() { const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stdin = { write() {} }; p.kill = () => {}; return p; }
err = null; for (let i = 0; i < 300 && !err; i++) err = safe(() => { const proc = fakeProc(), rpc = new P.StdioJsonRpc(proc, { maxMessage: 4096 }); rpc.on('protocolError', () => {}); for (let j = 0; j < 20; j++) { const kind = rnd(); const chunk = kind < 0.3 ? Buffer.from(str(Math.floor(rnd() * 100))) : kind < 0.6 ? Buffer.from(`Content-Length: ${Math.floor(rnd() * 9000)}\r\n\r\n${str(30)}`) : kind < 0.8 ? Buffer.from(`Content-Length: ${pick([-5, 'x', 3, 0, 1e9])}\r\n\r\n{}`) : Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: pick([1, 'a', null, 999]), result: junk(), method: pick([undefined, 'x', 5]) })); proc.stdout.emit('data', chunk); } rpc.dispose(); });
ok(!err, 'StdioJsonRpc con 300 flujos de bytes aleatorios: no lanza', err && err.stack);
const rpcBig = (() => { const proc = fakeProc(), rpc = new P.StdioJsonRpc(proc, { maxMessage: 1000 }); let pe = 0; rpc.on('protocolError', () => pe++); proc.stdout.emit('data', Buffer.from('Content-Length: 99999999\r\n\r\n')); return { pe, len: rpc.buf.length }; })(); ok(rpcBig.pe === 1 && rpcBig.len === 0, 'mensaje declarado de 99 MB se rechaza sin acumular memoria');
// languages.match con patrones y selectores aleatorios
const rt = new C.ExtensionRuntime({ storagePath: '/tmp/ci-fuzz', host: { permissions: { request: async () => true } } });
err = null; for (let i = 0; i < 5000 && !err; i++) err = safe(() => { const sel = pick([() => str(10), () => ({ pattern: str(12) }), () => ({ language: str(3), scheme: str(3), pattern: str(6) }), () => [str(5), { pattern: str(8) }], () => junk()])(); const r = rt.api.languages.match(sel, { languageId: str(3), uri: { scheme: str(2), path: str(15) } }); if (!Number.isFinite(r)) throw new Error('puntaje no numérico: ' + r); });
ok(!err, 'languages.match con 5000 selectores y patrones glob aleatorios (sin regex rotos)', err && err.stack);
err = null; const t0 = Date.now(); for (let i = 0; i < 200 && !err; i++) err = safe(() => rt.api.languages.match({ pattern: '**/' + '*'.repeat(30) + 'a' }, { languageId: 'x', uri: { scheme: 'file', path: '/' + 'a'.repeat(5000) } })); ok(!err && Date.now() - t0 < 3000, 'patrón glob malicioso no congela la app (ReDoS)', err ? err.message : (Date.now() - t0) + ' ms');
// Constructores de datos con argumentos basura
const names = ['Hover', 'DocumentSymbol', 'SymbolInformation', 'SignatureHelp', 'SignatureInformation', 'ParameterInformation', 'CodeAction', 'CodeLens', 'FoldingRange', 'Color', 'TreeItem', 'RelativePattern', 'DataTransferItem', 'FileSystemError', 'SemanticTokensBuilder', 'Task', 'ShellExecution', 'CompletionItem', 'Diagnostic', 'TextEdit', 'Location', 'MarkdownString', 'SnippetString', 'ThemeIcon', 'InlayHint', 'SourceBreakpoint', 'LanguageModelChatMessage'];
err = null; for (const nm of names) for (let i = 0; i < 300 && !err; i++) err = safe(() => { try { new rt.api[nm](junk(), junk(), junk(), junk(), junk()); } catch (e) { if (!(e instanceof Error)) throw e; /* lanzar un Error normal ante argumentos basura es aceptable */ } });
ok(!err, `${names.length} constructores de la API con argumentos basura: solo lanzan Error normales`, err && err.stack);
rt.dispose().then(() => { console.log(`\n${n - bad}/${n} pruebas correctas`); process.exit(bad ? 1 : 0); });
