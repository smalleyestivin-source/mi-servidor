'use strict';
// Las APIs añadidas en v0.4.4 (huecos medidos con Python y Java) existen y se comportan como las demás.
const A = require('./codeide-mobile-api.js');
let ok = 0, bad = 0; const t = (c, n, x) => { if (c) ok++; else { bad++; console.log('  ✖ ' + n + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } };
(async () => {
  const rt = new A.ExtensionRuntime({ host: { permissions: { request: async () => true } }, isolation: 'vm', availableHosts: { node: true } }); const api = rt.api;
  for (const k of ['onWillCreateFiles', 'onWillDeleteFiles', 'onWillRenameFiles', 'onDidOpenNotebookDocument', 'onDidChangeNotebookDocument', 'onDidSaveNotebookDocument', 'onDidCloseNotebookDocument']) {
    t(typeof api.workspace[k] === 'function', `workspace.${k} existe`);
    let got = null; const d = api.workspace[k]((e) => { got = e; }); rt._eventEmitter(`workspace.${k}`).fire({ files: [1] }); t(got && got.files[0] === 1 && typeof d.dispose === 'function', `workspace.${k} entrega eventos y devuelve Disposable`); d.dispose(); got = null; rt._eventEmitter(`workspace.${k}`).fire({}); t(got === null, `workspace.${k}: dispose() deja de recibir`);
  }
  for (const k of ['onDidChangeTextEditorOptions', 'onDidChangeTextEditorViewColumn', 'onDidChangeTerminalState', 'onDidChangeTerminalShellIntegration', 'onDidStartTerminalShellExecution', 'onDidEndTerminalShellExecution']) t(typeof api.window[k] === 'function', `window.${k} existe`);
  t(typeof api.debug.onDidReceiveDebugSessionCustomEvent === 'function', 'debug.onDidReceiveDebugSessionCustomEvent existe');
  t(api.workspace.workspaceFile === undefined && 'workspaceFile' in api.workspace, 'workspace.workspaceFile existe y es undefined sin archivo de workspace');
  for (const [m, type] of [['registerInlineValuesProvider', 'inlineValues'], ['registerLinkedEditingRangeProvider', 'linkedEditingRange'], ['registerDocumentPasteEditProvider', 'documentPasteEdit']]) {
    const before = rt.providers.size; const d = api.languages[m]({ language: 'x' }, { provide() {} }); t(rt.providers.size === before + 1 && [...rt.providers.values()].some((p) => p.type === type), `languages.${m} registra un proveedor '${type}'`); d.dispose(); t(rt.providers.size === before, `languages.${m}: dispose() lo retira`);
  }
  const u = api.Uri.parse('file:///a.txt');
  t(new api.TabInputText(u).uri === u && new api.TabInputTextDiff(u, u).modified === u && new api.TabInputCustom(u, 'v').viewType === 'v' && new api.TabInputNotebook(u, 'n').notebookType === 'n' && new api.TabInputWebview('w').viewType === 'w' && new api.TabInputNotebookDiff(u, u, 'n').original === u && !!new api.TabInputTerminal(), 'las clases TabInput* se construyen con sus campos');
  t(api.TestRunProfileKind.Run === 1 && api.TestRunProfileKind.Debug === 2 && api.TestRunProfileKind.Coverage === 3, 'TestRunProfileKind');
  const m = api.TestMessage.diff('x', 'a', 'b'); t(m.message === 'x' && m.expectedOutput === 'a' && m.actualOutput === 'b', 'TestMessage.diff');
  t(new api.LanguageModelToolResult([new api.LanguageModelTextPart('hi')]).content[0].value === 'hi', 'LanguageModelToolResult / TextPart');
  let cap = null; try { await api.workspace.openNotebookDocument('jupyter-notebook'); } catch (e) { cap = e.code; } t(cap === 'CAPABILITY_UNAVAILABLE', 'openNotebookDocument sin anfitrión da CAPABILITY_UNAVAILABLE (no finge)', cap);
  // v0.4.4: objetos que VS Code define como síncronos (antes devolvían una promesa y reventaban a las extensiones)
  const events = [], out = []; const rt2 = new A.ExtensionRuntime({ host: { permissions: { request: async () => true }, tests: { event: (p) => { events.push(p); } }, comments: { event: (p) => { events.push(p); } }, ui: { outputChannel: (p) => { out.push(p); } } }, isolation: 'vm', availableHosts: { node: true } }); const a2 = rt2.api;
  const ctl = a2.tests.createTestController('c1', 'Mis pruebas'); t(!(ctl instanceof Promise) && typeof ctl.createRunProfile === 'function' && ctl.id === 'c1', 'tests.createTestController devuelve el controlador al instante (no una promesa)');
  const item = ctl.createTestItem('t1', 'prueba uno', a2.Uri.file('/a.py')); const child = ctl.createTestItem('t2', 'hija'); item.children.add(child); ctl.items.add(item);
  t(ctl.items.size === 1 && ctl.items.get('t1') === item && child.parent === item && item.children.get('t2') === child, 'TestItemCollection: add/get/size y parent');
  let ran = null; const prof = ctl.createRunProfile('Run', a2.TestRunProfileKind.Run, (req, tok) => { const run = ctl.createTestRun(req); for (const i of req.include || []) { run.enqueued(i); run.started(i); run.passed(i, 5); } run.failed(child, a2.TestMessage.diff('mal', 'a', 'b'), 3); run.appendOutput('salida'); run.end(); ran = { n: (req.include || []).length, cancelled: tok.isCancellationRequested }; }, true);
  await ctl.run('Run', ['t1']); t(ran && ran.n === 1 && ran.cancelled === false, 'controller.run ejecuta el perfil con el elemento pedido');
  const states = events.filter((e) => e.action === 'run').map((e) => e.state); t(['created', 'enqueued', 'started', 'passed', 'failed', 'output', 'ended'].every((s) => states.includes(s)), 'TestRun avisa al anfitrión de cada estado', states);
  const fail = events.find((e) => e.state === 'failed'); t(fail && fail.message.expectedOutput === 'a' && fail.message.actualOutput === 'b' && fail.test === 't2', 'el fallo viaja con el mensaje y los valores esperado/obtenido', fail);
  t(JSON.stringify(item).includes('"t2"') && !JSON.stringify(item).includes('parent'), 'TestItem.toJSON no tiene ciclos'); prof.dispose(); ctl.dispose(); t(!rt2.testControllers.has('c1'), 'dispose retira el controlador');
  const cc = a2.comments.createCommentController('cm', 'Comentarios'); const th = cc.createCommentThread(a2.Uri.file('/a.py'), new a2.Range(0, 0, 0, 1), []); t(!(cc instanceof Promise) && cc.threads.has(th), 'comments.createCommentController es síncrono y crea hilos'); th.dispose(); t(!cc.threads.has(th), 'CommentThread.dispose');
  const lg = a2.window.createOutputChannel('Registro', { log: true }); lg.info('hola'); lg.error('boom', { a: 1 }); lg.debug('no se ve'); lg.warn(new Error('aviso'));
  const written = out.filter((o) => o.action === 'append').map((o) => o.value).join('');
  t(typeof lg.error === 'function' && /\[info\] hola/.test(written) && /\[error\] boom \{"a":1\}/.test(written) && /\[warning\] Error: aviso/.test(written) && !/no se ve/.test(written) && lg.logLevel === 3, 'createOutputChannel({log:true}) tiene trace/debug/info/warn/error y respeta el nivel', written);
  const plainCh = a2.window.createOutputChannel('Normal'); t(typeof plainCh.appendLine === 'function' && plainCh.error === undefined, 'el canal normal sigue igual');
  console.log(`\n${ok}/${ok + bad} pruebas correctas`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('✖ error', e && e.stack || e); process.exit(1); });
