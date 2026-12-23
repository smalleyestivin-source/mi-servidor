#!/usr/bin/env node
'use strict';
/*
 * CodeIDE Compat Scan: mide la compatibilidad REAL de un .vsix / .zip / carpeta con el runtime.
 * No ejecuta el código del paquete: lo lee como texto. Lo que sí ejecuta es una sonda propia (módulos Node de la jaula).
 *
 * Uso:   node codeide-compat-scan.js ruta1.vsix ruta2.vsix [--json] [--perfil=jaula|servidor|completo]
 *
 * Qué mira:
 *  1) Módulos Node que el paquete pide con require()/import, contra los que la jaula emula de verdad (sondeo empírico).
 *  2) Miembros de la API `vscode` que usa (vscode.window.x, workspace.y, clases como new vscode.Z), contra lo que el runtime expone.
 *  3) Si lo expuesto funciona solo o necesita un adaptador de la aplicación anfitriona (host).
 *  4) Puntos de contribución del manifiesto que el traductor no conoce.
 * Es análisis ESTÁTICO: encuentra bloqueos probables, no garantiza que el resto funcione. Para eso están las pruebas de ejecución.
 */
const fs = require('fs'); const path = require('path'); const nodeModule = require('module');
const A = require('./codeide-mobile-api.js'); const H = require('./codeide-web-host.js');

// Nombres de clases/enums públicos de VS Code (de memoria de la API pública; la lista puede estar incompleta).
// Sirven solo para detectar clases que una extensión usa y el runtime no tiene.
const KNOWN_CLASSES = ['CodeLens', 'CodeAction', 'CodeActionKind', 'DocumentLink', 'Hover', 'SignatureHelp', 'SignatureInformation', 'ParameterInformation', 'TreeItem', 'RelativePattern', 'ShellExecution', 'ProcessExecution', 'Task', 'TaskGroup', 'CustomExecution', 'DebugAdapterExecutable', 'DebugAdapterServer', 'DebugAdapterInlineImplementation', 'NotebookCellData', 'NotebookData', 'NotebookRange', 'SemanticTokensBuilder', 'SemanticTokensLegend', 'CallHierarchyItem', 'TypeHierarchyItem', 'InlayHint', 'InlayHintLabelPart', 'InlineCompletionItem', 'ColorInformation', 'Color', 'ColorPresentation', 'FoldingRange', 'SelectionRange', 'DocumentSymbol', 'SymbolInformation', 'FileSystemError', 'TabInputText', 'QuickInputButtons', 'EvaluatableExpression', 'InlineValueText', 'LinkedEditingRanges', 'DataTransferItem', 'DataTransfer', 'TestMessage', 'TestRunProfileKind', 'TestTag', 'DocumentHighlight', 'Breakpoint', 'SourceBreakpoint', 'FunctionBreakpoint', 'TerminalLink', 'TerminalProfile', 'CommentThreadState', 'LanguageModelTextPart', 'LanguageModelToolResult'];
const NAMESPACES = ['window', 'workspace', 'languages', 'commands', 'env', 'extensions', 'tasks', 'debug', 'scm', 'authentication', 'notebooks', 'chat', 'lm', 'comments', 'tests', 'ports', 'l10n'];
let SHIMS = null; try { SHIMS = require('./codeide-node-shims.js'); } catch (_) {}
const RT_OPTS = () => ({ host: { permissions: { request: async () => true }, modules: SHIMS ? SHIMS.create() : {} }, isolation: 'vm', availableHosts: { node: true } });


// Perfiles de ejecución. "jaula" = Worker del navegador/celular (se sondea). "servidor" = el runner aislado de tu servidor de plugins
// (tabla copiada de plugin-host/runner.js: BUILTINS_OK, OS_FALSO y BLOQUEADOS). "completo" = Node real sin aislamiento (solo extensiones de confianza).
const RUNNER_OK = ['path', 'util', 'events', 'assert', 'url', 'string_decoder', 'querystring', 'buffer', 'os'];
const RUNNER_BLOCKED = ['fs', 'fs/promises', 'child_process', 'net', 'tls', 'dgram', 'http', 'https', 'http2', 'dns', 'cluster', 'worker_threads', 'vm', 'v8', 'inspector', 'repl', 'module', 'process', 'crypto', 'zlib', 'stream', 'readline', 'tty', 'perf_hooks', 'async_hooks', 'wasi'];
function profileModules(perfil) {
  const names = [...new Set([...nodeModule.builtinModules.filter((n) => !n.startsWith('_') && !n.includes('/internal')), 'fs/promises'])]; const out = {};
  for (const n of names) out[n] = perfil === 'completo' ? 'ok' : RUNNER_OK.includes(n) ? 'ok' : RUNNER_BLOCKED.includes(n) ? 'blocked' : 'missing';
  return out;
}
let PROFILE = 'jaula';

async function probeNodeModules() {
  const names = [...new Set([...nodeModule.builtinModules.filter((n) => !n.startsWith('_') && !n.includes('/internal')), 'fs/promises', 'node:fs'])];
  const out = {}; let i = 0;
  for (const name of names) {
    const rt = new A.ExtensionRuntime(RT_OPTS()); const nm = 'p' + (i++);
    const code = `exports.activate=function(){try{require(${JSON.stringify(name)});return {r:'ok'}}catch(e){return {r:(e&&e.code)||'error'}}}`;
    try {
      await rt.installFromFiles({ 'package.json': JSON.stringify({ name: nm, publisher: 'probe', version: '1.0.0', engines: { vscode: '^1.80.0' }, main: './e.js', activationEvents: ['*'] }), 'e.js': code }, {});
      const r = await rt.activate('probe.' + nm); out[name] = r && r.r === 'ok' ? 'ok' : (r && r.r === 'CAPABILITY_UNAVAILABLE' ? 'blocked' : 'missing');
    } catch (_) { out[name] = 'missing'; }
  }
  return out;
}

async function readInput(p) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    const files = {}; const walk = (d, rel = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); const k = rel ? rel + '/' + e.name : e.name; if (e.isSymbolicLink()) continue; if (e.isDirectory()) { if (e.name !== '.git') walk(f, k); } else files[k] = new Uint8Array(fs.readFileSync(f)); } };
    walk(p); return H.readPackage(files);
  }
  const z = await H.unzip(new Uint8Array(fs.readFileSync(p)), {}); return H.readPackage(z.files);
}

function apiFacts() {
  const rt = new A.ExtensionRuntime(RT_OPTS()); const api = rt.api; const facts = { ns: {}, top: new Set(Object.keys(api)) };
  for (const ns of NAMESPACES) {
    const o = api[ns]; facts.ns[ns] = {}; if (!o) continue;
    for (const k of Object.keys(o)) { let src = ''; try { const v = Object.getOwnPropertyDescriptor(o, k); src = v && typeof v.value === 'function' ? String(v.value) : ''; } catch (_) {} facts.ns[ns][k] = /_hostCall|hostOrDefault|CapabilityUnavailable|\bui\(/.test(src) ? 'host' : 'self'; }
  }
  return facts;
}

const dec = (b) => new TextDecoder().decode(b);
const VALID_PKG = /^(@[a-z0-9~][\w.~-]*\/)?[a-z0-9~][\w.~-]*(\/[\w.@~/-]*)?$/i;
const pkgBase = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
const SPEC_RE = /\brequire\(\s*["'`]([^"'`\n]{1,120})["'`]\s*\)|(?:^|[;}\n])\s*import\s+(?:[\w$*{}\s,]+?\s+from\s*)?["']([^"'\n]{1,120})["']|\bimport\(\s*["']([^"'\n]{1,120})["']\s*\)/gm;
const JS_MEMBER_NOISE = new Set(['length', 'push', 'pop', 'shift', 'unshift', 'sort', 'some', 'every', 'filter', 'map', 'forEach', 'reduce', 'find', 'findIndex', 'indexOf', 'includes', 'join', 'slice', 'splice', 'concat', 'keys', 'values', 'entries', 'call', 'apply', 'bind', 'toString', 'hasOwnProperty', 'then', 'catch', 'ts', 'js', 'json', 'tsx', 'jsx', 'mjs', 'cjs', 'md', 'css', 'html', 'compile', 'path', 'name']);
const OPTIONAL_NATIVE = new Set(['fsevents', 'bufferutil', 'utf-8-validate', 'cpu-features', 'canvas']);
const looksLikeEnvVar = (m) => /^[A-Z0-9_]+$/.test(m) || /^(windir|ProgramFiles|APPDATA|LOCALAPPDATA|USERPROFILE|HOME|PATH|TMPDIR)/i.test(m);

function resolveFile(files, p) { const b = path.posix.normalize(p).replace(/^\.?\/+/, '').replace(/\/+$/, ''); for (const c of [b, b + '.js', b + '.cjs', b + '.mjs', b + '/index.js', b + '.json']) if (Object.prototype.hasOwnProperty.call(files, c)) return c; return null; }
function resolveBare(files, fromDir, base) {
  let dir = fromDir;
  for (;;) { const pj = (dir ? dir + '/' : '') + 'node_modules/' + base + '/package.json'; if (files[pj]) { let main = 'index.js'; try { main = JSON.parse(dec(files[pj])).main || 'index.js'; } catch (_) {} return resolveFile(files, path.posix.dirname(pj) + '/' + main); } if (!dir) break; dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''; }
  return null;
}
// Archivos que de verdad se cargan desde un punto de entrada (sigue require relativos y paquetes empaquetados).
function closure(files, start) {
  const seen = new Set(); const q = [start];
  while (q.length) {
    const f = q.pop(); if (!f || seen.has(f) || !/\.(c|m)?js$/i.test(f) || files[f].length > 12 * 1024 * 1024) continue; seen.add(f);
    const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''; const text = dec(files[f]);
    for (const r of text.matchAll(SPEC_RE)) { const spec = (r[1] || r[2] || r[3]).replace(/^node:/, ''); if (spec[0] === '.') q.push(resolveFile(files, (dir ? dir + '/' : '') + spec)); else if (VALID_PKG.test(spec)) q.push(resolveBare(files, dir, pkgBase(spec))); }
  }
  return [...seen];
}

function scanFiles(files, names, facts, mods) {
  const used = { mods: {}, api: {}, classes: new Set(), external: new Set() }; let bytes = 0;
  const hasPkg = (n) => Object.keys(files).some((f) => f.includes('node_modules/' + n + '/'));
  for (const name of names) {
    const text = dec(files[name]); bytes += text.length;
    for (const r of text.matchAll(SPEC_RE)) {
      const spec = (r[1] || r[2] || r[3]).replace(/^node:/, ''); if (spec[0] === '.' || spec[0] === '/' || spec === 'vscode' || !VALID_PKG.test(spec)) continue;
      const base = pkgBase(spec);
      if (mods[spec] || mods[base]) used.mods[spec] = mods[spec] || mods[base]; else if (!hasPkg(base) && !OPTIONAL_NATIVE.has(base)) used.external.add(base);
    }
    for (const r of text.matchAll(/\b([A-Za-z_$][\w$]*)\.(window|workspace|languages|commands|env|extensions|tasks|debug|scm|authentication|notebooks|chat|lm|comments|tests|ports|l10n)\.([A-Za-z_$][\w$]*)/g)) {
      if (r[1] === 'process' || r[1] === 'meta') continue; if (r[2] === 'env' && looksLikeEnvVar(r[3])) continue; if (JS_MEMBER_NOISE.has(r[3])) continue; used.api[r[2] + '.' + r[3]] = true;
    }
    const bound = new Set(); for (const r of text.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\(\s*["']vscode["']\s*\)|import\s*\{([^}]*)\}\s*from\s*["']vscode["']/g)) for (const n of (r[1] || r[2]).split(',')) bound.add(n.split(':').pop().split(' as ').pop().trim());
    for (const ns of NAMESPACES) if (bound.has(ns)) for (const r of text.matchAll(new RegExp('(?<![\\w$.])' + ns + '\\.([A-Za-z_$][\\w$]*)', 'g'))) { if (ns === 'env' && looksLikeEnvVar(r[1])) continue; used.api[ns + '.' + r[1]] = true; }
    for (const c of KNOWN_CLASSES) if (new RegExp('\\b(?:new\\s+)?[A-Za-z_$][\\w$]*\\.' + c + '\\b|[^\\w$.]new\\s+' + c + '\\b').test(text)) used.classes.add(c);
  }
  const realNs = new Set(Object.keys(used.api).filter((k) => { const [ns, mem] = k.split('.'); return facts.ns[ns] && mem in facts.ns[ns]; }).map((k) => k.split('.')[0]));
  const missing = [], host = [], self = [];
  for (const k of Object.keys(used.api)) { const [ns, mem] = k.split('.'); const f = facts.ns[ns]; if (!f || !(mem in f)) { if (realNs.has(ns)) missing.push(k); }  else if (f[mem] === 'host') host.push(k); else self.push(k); }
  const missingClasses = [...used.classes].filter((c) => !facts.top.has(c));
  const blocked = Object.entries(used.mods).filter(([, v]) => v !== 'ok').map(([k, v]) => k + (v === 'missing' ? ' (no existe en la jaula)' : ''));
  const native = Object.keys(files).filter((f) => /\.(node|exe|dll|so|dylib)$/i.test(f) || /(^|\/)(bin|server|jre)\/[^/]*\.(jar)$/i.test(f)).slice(0, 8);
  return { used, missing, host, self, missingClasses, blocked, bytes, files: names.length, native };
}

function verdictOf(r, unknownContrib, manifest) {
  const reasons = [];
  if (r.blocked.length) reasons.push(`Módulos Node que la jaula no ofrece: ${r.blocked.join(', ')}`);
  if (r.used.external.size) reasons.push(`Dependencias no empaquetadas (faltan en el .vsix): ${[...r.used.external].join(', ')}`);
  if (r.missing.length) reasons.push(`API vscode usada y NO implementada (probable): ${r.missing.slice(0, 25).join(', ')}${r.missing.length > 25 ? ' …+' + (r.missing.length - 25) : ''}`);
  if (r.missingClasses.length) reasons.push(`Clases vscode usadas y NO implementadas: ${r.missingClasses.join(', ')}`);
  if (unknownContrib.length) reasons.push(`Puntos de contribución desconocidos: ${unknownContrib.join(', ')}`);
  if (manifest.extensionDependencies && manifest.extensionDependencies.length) reasons.push(`Depende de otras extensiones: ${manifest.extensionDependencies.join(', ')}`);
  const cap = (v, m) => Math.min(v, m);
  let score = 100 - cap(8 * r.blocked.length, 50) - cap(10 * r.used.external.size, 30) - cap(2 * r.missing.length, 30) - cap(4 * r.missingClasses.length, 20) - cap(2 * unknownContrib.length, 10) - cap(r.host.length, 10);
  score = Math.max(0, Math.min(100, score));
  const HARD = ['child_process', 'net', 'worker_threads', 'vm', 'tls', 'dgram'];
  const hard = PROFILE === 'completo' ? [] : r.blocked.filter((b) => HARD.includes(b.split(' ')[0]));
  if (hard.length) reasons.unshift(`BLOQUEO DURO (necesita el modo servidor completo): ${hard.map((b) => b.split(' ')[0]).join(', ')}`);
  if (PROFILE === 'completo') { if (r.native.length) reasons.push(`Trae binarios nativos: ${r.native.slice(0, 4).join(', ')} (deben existir para la plataforma del servidor)`); reasons.push('Modo completo: además necesita en el servidor lo que la extensión lance (intérprete, JDK…) y memoria suficiente'); }
  return { score, verdict: hard.length ? 'bloqueada' : score >= 85 ? 'viable' : score >= 55 ? 'parcial' : 'bloqueada', reasons, counts: { api: Object.keys(r.used.api).length, apiPropia: r.self.length, apiNecesitaAnfitrion: r.host.length, apiFaltante: r.missing.length, modulosNode: Object.keys(r.used.mods).length, bloqueados: r.blocked.length, archivosAnalizados: r.files }, needsHost: r.host };
}

function scanPackage(pkg, facts, mods) {
  const m = pkg.manifest; const files = pkg.files; const c = m.contributes || {};
  const unknownContrib = Object.keys(c).filter((k) => !A.CONTRIBUTION_POINTS.includes(k));
  const entry = m.main && m.browser ? 'main+browser' : m.main ? 'main (Node)' : m.browser ? 'browser (Web)' : 'declarativa';
  const entries = [];
  for (const [kind, ep] of [['main', m.main], ['browser', m.browser]]) {
    if (typeof ep !== 'string' || !ep) continue;
    const file = resolveFile(files, ep); let names, note = null;
    if (file) names = closure(files, file); else { names = Object.keys(files).filter((f) => /\.(c|m)?js$/i.test(f)); note = `No se encontró el punto de entrada ${ep}; se analizaron todos los .js`; }
    const r = scanFiles(files, names, facts, mods); const v = verdictOf(r, unknownContrib, m); if (note) v.reasons.unshift(note); entries.push({ kind, path: ep, ...v });
  }
  if (!entries.length) { const v = verdictOf({ blocked: [], used: { external: new Set(), api: {}, mods: {} }, missing: [], missingClasses: [], host: [], self: [], files: 0, native: [] }, unknownContrib, m); entries.push({ kind: 'declarativa', path: null, ...v }); }
  const best = entries.reduce((a, b) => (b.score > a.score ? b : a));
  return { id: `${m.publisher}.${m.name}`, version: m.version, entry, score: best.score, verdict: best.verdict, bestEntry: best.kind, reasons: best.reasons, counts: best.counts, needsHost: best.needsHost, entries };
}

async function main() {
  const args = process.argv.slice(2); const json = args.includes('--json'); const targets = args.filter((a) => !a.startsWith('--'));
  if (!targets.length) { console.log('Uso: node codeide-compat-scan.js paquete.vsix [otro.vsix …] [--json]'); process.exit(2); }
  const perfilArg = (args.find((a) => a.startsWith('--perfil=')) || '--perfil=jaula').split('=')[1]; PROFILE = ['jaula', 'servidor', 'completo'].includes(perfilArg) ? perfilArg : 'jaula';
  const mods = PROFILE === 'jaula' ? await probeNodeModules() : profileModules(PROFILE); const facts = apiFacts(); const results = [];
  for (const t of targets) { try { results.push({ file: path.basename(t), ...scanPackage(await readInput(t), facts, mods) }); } catch (e) { results.push({ file: path.basename(t), error: e.message }); } }
  if (json) { console.log(JSON.stringify(results, null, 2)); return; }
  for (const r of results) {
    if (r.error) { console.log(`✖ ${r.file}: no se pudo leer (${r.error})\n`); continue; }
    console.log(`${r.verdict === 'viable' ? '✔' : r.verdict === 'parcial' ? '◐' : '✖'} ${r.id} ${r.version}  [${r.entry}]  mejor entrada: ${r.bestEntry} → ${r.score}/100 ${r.verdict}`);
    for (const e of r.entries) {
      console.log(`   ▸ ${e.kind}${e.path ? ' (' + e.path + ')' : ''}: ${e.score}/100 ${e.verdict} · ${e.counts.archivosAnalizados} archivos · API usada ${e.counts.api} (propias ${e.counts.apiPropia}, anfitrión ${e.counts.apiNecesitaAnfitrion}, faltan ${e.counts.apiFaltante}) · módulos Node ${e.counts.modulosNode} (bloqueados ${e.counts.bloqueados})`);
      for (const x of e.reasons) console.log('       · ' + x.slice(0, 420));
    }
    console.log('');
  }
  if (results.length > 1) { const ok = results.filter((r) => r.verdict === 'viable').length; console.log(`Resumen: ${ok}/${results.length} viables.`); }
}
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { profileModules, setProfile: (p) => { PROFILE = p; }, probeNodeModules, apiFacts, scanPackage, readInput };
