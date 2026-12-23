'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
const C = require('./codeide-mobile-api.js'), P = require('./codeide-power-layer.js'), L = require('./codeide-language-client.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-lsp-')); let n = 0, bad = 0;
const ok = (c, name, extra) => { n++; if (!c) bad++; console.log((c ? '  ✔ ' : '  ✖ ') + name + (c || !extra ? '' : '  → ' + String(extra).slice(0, 220))); };
const SERVER = `
let b=Buffer.alloc(0);const docs=new Map();const send=o=>{const s=Buffer.from(JSON.stringify(o));process.stdout.write('Content-Length: '+s.length+'\\r\\n\\r\\n');process.stdout.write(s)};
const R=(l1,c1,l2,c2)=>({start:{line:l1,character:c1},end:{line:l2,character:c2}});let nextId=1000;const waiting=new Map();
const ask=(method,params)=>new Promise(res=>{const id=nextId++;waiting.set(id,res);send({jsonrpc:'2.0',id,method,params})});
function diag(uri){const d=docs.get(uri);if(!d)return;const out=[];d.text.split('\\n').forEach((l,i)=>{const k=l.indexOf('TODO');if(k>=0)out.push({range:R(i,k,i,k+4),severity:2,message:'pendiente',source:'mock',code:{value:'T1'}})});send({jsonrpc:'2.0',method:'textDocument/publishDiagnostics',params:{uri,diagnostics:out}})}
const handlers={
 initialize:()=>({capabilities:{textDocumentSync:1,completionProvider:{triggerCharacters:['.'],resolveProvider:true},hoverProvider:true,definitionProvider:true,referencesProvider:true,documentHighlightProvider:true,documentSymbolProvider:true,documentFormattingProvider:true,signatureHelpProvider:{triggerCharacters:['(']},renameProvider:{prepareProvider:true},codeActionProvider:true,semanticTokensProvider:{legend:{tokenTypes:[],tokenModifiers:[]}}}}),
 'textDocument/completion':()=>({isIncomplete:false,items:[{label:'print',kind:3,detail:'func',insertText:'print($1)',insertTextFormat:2,documentation:{kind:'markdown',value:'**imprime**'},sortText:'a'},{label:{label:'len'},kind:3,textEdit:{range:R(0,0,0,1),newText:'len'}}]}),
 'completionItem/resolve':(p)=>Object.assign({},p,{detail:'resuelto',documentation:'doc resuelta'}),
 'textDocument/hover':(p)=>{const l=p.position.line;if(l===90)return {__error:{code:-32603,message:'boom'}};if(l===91)return {contents:42};if(l===92)return {__silence:true};if(l===93)return {__error:{code:-32800,message:'cancelled'}};if(l===94)return null;return {contents:[{language:'python',value:'x: int'},'texto'],range:R(0,0,0,1)}},
 'textDocument/definition':()=>[{targetUri:'file:///w/b.py',targetRange:R(2,0,5,0),targetSelectionRange:R(2,4,2,7)}],
 'textDocument/references':(p)=>[{uri:'file:///w/a.py',range:R(1,1,1,2)},{uri:'file:///w/b.py',range:R(3,1,3,2)}].concat(p.context.includeDeclaration?[{uri:'file:///w/a.py',range:R(0,0,0,1)}]:[]),
 'textDocument/documentHighlight':()=>[{range:R(0,0,0,1),kind:3}],
 'textDocument/documentSymbol':(p)=>p.textDocument.uri.endsWith('flat.py')?[{name:'F',kind:12,containerName:'M',location:{uri:'file:///w/flat.py',range:R(0,0,0,1)}}]:[{name:'Clase',kind:5,range:R(0,0,9,0),selectionRange:R(0,6,0,11),children:[{name:'metodo',kind:6,detail:'()',range:R(1,0,2,0),selectionRange:R(1,4,1,10)}]}],
 'textDocument/formatting':(p)=>[{range:R(0,0,0,1),newText:p.options.insertSpaces?'  ':'\\t'}],
 'textDocument/signatureHelp':()=>({signatures:[{label:'f(a, b)',documentation:'ayuda',parameters:[{label:'a'},{label:'b',documentation:'segundo'}]}],activeSignature:0,activeParameter:1}),
 'textDocument/prepareRename':()=>({range:R(0,0,0,1),placeholder:'x'}),
 'textDocument/rename':(p)=>({changes:{'file:///w/a.py':[{range:R(0,0,0,1),newText:p.newName}],'file:///w/b.py':[{range:R(1,0,1,1),newText:p.newName}]}}),
 'test/docs':()=>Object.fromEntries([...docs].map(([k,v])=>[k,{text:v.text,version:v.version,changes:v.changes}])),
 shutdown:()=>null};
const notes={'textDocument/didOpen':p=>{docs.set(p.textDocument.uri,{text:p.textDocument.text,version:p.textDocument.version,changes:0});diag(p.textDocument.uri);ask('window/showMessageRequest',{type:3,message:'abierto',actions:[{title:'OK'}]});ask('workspace/configuration',{items:[{section:'python.analysis'}]}).then(r=>send({jsonrpc:'2.0',method:'test/cfg',params:r}))},
 'textDocument/didChange':p=>{const d=docs.get(p.textDocument.uri);d.text=p.contentChanges[p.contentChanges.length-1].text;d.version=p.textDocument.version;d.changes++;diag(p.textDocument.uri)},
 'textDocument/didClose':p=>docs.delete(p.textDocument.uri),exit:()=>process.exit(0)};
process.stdin.on('data',c=>{b=Buffer.concat([b,c]);for(;;){const h=b.indexOf('\\r\\n\\r\\n');if(h<0)return;const L=+/Content-Length: (\\d+)/.exec(b.slice(0,h))[1];if(b.length<h+4+L)return;const m=JSON.parse(b.slice(h+4,h+4+L));b=b.slice(h+4+L);
 if(m.method&&m.id!==undefined){const f=handlers[m.method];if(!f)return send({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'no'}});const r=f(m.params);if(r&&r.__silence)return;if(r&&r.__error)return send({jsonrpc:'2.0',id:m.id,error:r.__error});send({jsonrpc:'2.0',id:m.id,result:r===undefined?null:r})}
 else if(m.method){const f=notes[m.method];if(f)f(m.params)} else if(m.id!==undefined&&waiting.has(m.id)){waiting.get(m.id)(m.result);waiting.delete(m.id)}}});`;
const script = path.join(tmp, 'mock-lsp.js'); fs.writeFileSync(script, SERVER);
async function spawnRpc() { const h = await P.createNodeProcessAdapter().spawn({ command: 'node', args: [script], cwd: tmp, env: { PATH: process.env.PATH } }); const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stdin = { write: (d) => h.write(d) }; p.kill = () => h.kill('SIGKILL'); h.onStdout((d) => p.stdout.emit('data', d)); h.onExit((c) => p.emit('close', c)); return { rpc: new P.StdioJsonRpc(p, { requestTimeout: 2000 }), kill: () => h.kill('SIGKILL') }; }
const runtime = new C.ExtensionRuntime({ storagePath: path.join(tmp, 'data'), host: { permissions: { request: async () => true } } });
const shown = [], applied = [];
const api = new Proxy(runtime.api, { get: (t, k) => k === 'window' ? { showInformationMessage: async (m, ...a) => { shown.push(m); return a[0]; }, showWarningMessage: async () => {}, showErrorMessage: async () => {} } : k === 'workspace' ? { applyEdit: async (e) => { applied.push(e); return true; } } : t[k] });
const provs = {}; const lang = new Proxy(runtime.api.languages, { get: (t, k) => typeof k === 'string' && k.startsWith('register') && k !== 'registerWorkspaceSymbolProvider' ? (sel, prov, ...rest) => { provs[k.replace(/^register|Provider$/g, '').replace(/^CompletionItem$/, 'Completion')] = prov; return t[k](sel, prov, ...rest); } : t[k] });
const doc = (text, name = 'a.py') => ({ uri: runtime.api.Uri.file('/w/' + name), languageId: 'python', version: 1, getText: () => text });
const pos = (l, c) => new runtime.api.Position(l, c), tok = { isCancellationRequested: false };
(async () => {
  const { rpc, kill } = await spawnRpc(); const errors = [];
  const client = L.createLanguageClient({ api, languages: lang, rpc, id: 'mock', documentSelector: [{ language: 'python' }], rootUri: 'file:///w', settings: { python: { analysis: { mode: 'basic' } } }, requestTimeout: 600 });
  client.on('error', (e) => errors.push(e.message));
  console.log('Arranque');
  await client.start(); const before = runtime.providers.size;
  ok(client.state === 'running' && client.capabilities.hoverProvider === true, 'initialize + initialized');
  ok(['Completion', 'Hover', 'Definition', 'Reference', 'DocumentHighlight', 'DocumentSymbol', 'DocumentFormattingEdit', 'SignatureHelp', 'Rename'].every((k) => provs[k]), 'registra los 9 proveedores que el servidor declaró', Object.keys(provs).join());
  ok(JSON.stringify(client.unsupported.sort()) === '["codeActionProvider","semanticTokensProvider"]', 'lo que no traduce queda a la vista (client.unsupported)', JSON.stringify(client.unsupported));
  console.log('Proveedores');
  const d1 = doc('x = 1  # TODO arreglar\nprint(x)\n');
  const comp = await provs.Completion.provideCompletionItems(d1, pos(0, 1), tok, { triggerKind: 0 });
  ok(Array.isArray(comp.items || comp) , 'completion devuelve lista'); const items = comp.items || comp;
  ok(items.length === 2 && items[0].label === 'print' && items[0].kind === 2 && items[0].insertText instanceof runtime.api.SnippetString && items[0].documentation instanceof runtime.api.MarkdownString, 'item 1: kind LSP→VS Code, snippet y markdown', JSON.stringify(items[0]).slice(0, 200));
  ok(items[1].label === 'len' && items[1].range && items[1].range.end.character === 1, 'item 2: label de objeto y textEdit.range');
  const res = await provs.Completion.resolveCompletionItem(items[0]); ok(res.detail === 'resuelto' && res.documentation === 'doc resuelta', 'completionItem/resolve completa detalle y documentación');
  const hv = await provs.Hover.provideHover(d1, pos(0, 0), tok); ok(hv instanceof runtime.api.Hover && hv.contents.length === 2 && hv.contents[0].value.includes('```python') && hv.range.end.character === 1, 'hover: MarkedString + texto, con rango');
  const df = await provs.Definition.provideDefinition(d1, pos(0, 0), tok); ok(df.length === 1 && df[0].uri.path === '/w/b.py' && df[0].range.start.line === 2 && df[0].range.start.character === 4, 'definition: LocationLink usa el rango de selección');
  const rf = await provs.Reference.provideReferences(d1, pos(0, 0), { includeDeclaration: false }, tok); const rf2 = await provs.Reference.provideReferences(d1, pos(0, 0), { includeDeclaration: true }, tok); ok(rf.length === 2 && rf2.length === 3, 'references respeta includeDeclaration');
  const hl = await provs.DocumentHighlight.provideDocumentHighlights(d1, pos(0, 0), tok); ok(hl[0] instanceof runtime.api.DocumentHighlight && hl[0].kind === 2, 'highlight: kind Write');
  const sy = await provs.DocumentSymbol.provideDocumentSymbols(d1, tok); ok(sy[0] instanceof runtime.api.DocumentSymbol && sy[0].kind === 4 && sy[0].children[0].name === 'metodo' && sy[0].children[0].kind === 5, 'símbolos jerárquicos con kind corregido');
  const sf = await provs.DocumentSymbol.provideDocumentSymbols(doc('x', 'flat.py'), tok); ok(sf[0] instanceof runtime.api.SymbolInformation && sf[0].containerName === 'M', 'símbolos planos (SymbolInformation)');
  const fm = await provs.DocumentFormattingEdit.provideDocumentFormattingEdits(d1, { tabSize: 2, insertSpaces: true }, tok); const fm2 = await provs.DocumentFormattingEdit.provideDocumentFormattingEdits(d1, { insertSpaces: false }, tok); ok(fm[0].newText === '  ' && fm2[0].newText === '\t', 'formato envía las opciones del editor');
  const sh = await provs.SignatureHelp.provideSignatureHelp(d1, pos(0, 1), tok); ok(sh instanceof runtime.api.SignatureHelp && sh.activeParameter === 1 && sh.signatures[0].parameters.length === 2, 'signatureHelp');
  const pr = await provs.Rename.prepareRename(d1, pos(0, 0), tok); ok(pr.placeholder === 'x' && pr.range.end.character === 1, 'prepareRename');
  const rn = await provs.Rename.provideRenameEdits(d1, pos(0, 0), 'nuevo', tok); ok(rn instanceof runtime.api.WorkspaceEdit && rn.size === 2, 'rename produce un WorkspaceEdit con 2 archivos', rn && rn.size);
  console.log('Sincronización y mensajes del servidor');
  const docs1 = await rpc.request('test/docs'); ok(docs1['file:///w/a.py'] && docs1['file:///w/a.py'].text.includes('TODO'), 'didOpen: el servidor recibió el texto');
  ok(runtime.api.languages.getDiagnostics().some(([u, d]) => u.path === '/w/a.py' && d.length === 1 && d[0].severity === 1 && d[0].source === 'mock' && d[0].code === 'T1' && d[0].range.start.character === 9), 'publishDiagnostics llega como Diagnostic (severidad 2→Warning)');
  await provs.Hover.provideHover(doc('x = 1\n'), pos(0, 0), tok); await new Promise((r) => setTimeout(r, 80)); const docs2 = await rpc.request('test/docs');
  ok(docs2['file:///w/a.py'].changes === 1 && docs2['file:///w/a.py'].text === 'x = 1\n' && docs2['file:///w/a.py'].version > docs1['file:///w/a.py'].version, 'didChange al cambiar el texto, con versión creciente');
  ok(!runtime.api.languages.getDiagnostics().some(([u, d]) => u.path === '/w/a.py' && d.length), 'al quitar el TODO el servidor limpia el diagnóstico');
  ok(shown.includes('abierto'), 'window/showMessageRequest se muestra al usuario');
  await provs.Hover.provideHover(doc('x'), pos(0, 0), tok);
  console.log('Robustez (lo que NO debe tumbar la aplicación)');
  const e0 = errors.length; ok((await provs.Hover.provideHover(d1, pos(90, 0), tok)) === undefined && errors.length === e0 + 1, 'error del servidor: undefined + evento error, sin excepción', errors.slice(-1)[0]);
  ok((await provs.Hover.provideHover(d1, pos(91, 0), tok)) === undefined, 'respuesta basura (contents: 42): undefined');
  const t0 = Date.now(); ok((await provs.Hover.provideHover(d1, pos(92, 0), tok)) === undefined && Date.now() - t0 < 1500, 'servidor que no responde: se rinde por tiempo', Date.now() - t0);
  const e1 = errors.length; ok((await provs.Hover.provideHover(d1, pos(93, 0), tok)) === undefined && errors.length === e1, 'cancelación del servidor (-32800) es silenciosa');
  ok((await provs.Hover.provideHover(d1, pos(94, 0), tok)) === undefined, 'resultado null: undefined');
  const cancelled = { isCancellationRequested: true }; ok((await provs.Hover.provideHover(d1, pos(0, 0), cancelled)) === undefined, 'token cancelado: ni siquiera pregunta');
  ok((await provs.Hover.provideHover({ uri: runtime.api.Uri.file('/w/big.py'), languageId: 'python', getText: () => 'x'.repeat(6 * 1024 * 1024) }, pos(0, 0), tok)) === undefined, 'documento de 6 MB: no se envía');
  ok((await provs.Hover.provideHover({ uri: runtime.api.Uri.file('/w/mal.py'), languageId: 'python', getText: () => { throw new Error('x'); } }, pos(0, 0), tok)) === undefined, 'documento que falla al leerse: undefined');
  kill(); await new Promise((r) => setTimeout(r, 150));
  ok(client.state === 'stopped', 'si el servidor muere, el cliente lo detecta');
  let threw = false; try { const r1 = await provs.Hover.provideHover(d1, pos(0, 0), tok); const r2 = await provs.Completion.provideCompletionItems(d1, pos(0, 0), tok, {}); threw = !(r1 === undefined && r2 === undefined); } catch (_) { threw = true; } ok(!threw, 'con el servidor muerto, los proveedores devuelven undefined sin lanzar');
  console.log('Cierre');
  const { rpc: rpc2 } = await spawnRpc(); const c2 = L.createLanguageClient({ api, languages: lang, rpc: rpc2, id: 'mock2', documentSelector: ['python'] }); await c2.start(); const during = runtime.providers.size; await c2.stop();
  ok(c2.state === 'stopped' && runtime.providers.size < during, 'stop(): shutdown/exit y proveedores desregistrados', `${during} → ${runtime.providers.size}`);
  let rejected = false; try { await L.createLanguageClient({ api, rpc: { request: async () => { throw new Error('sin servidor'); }, onNotification() {}, onRequest() {}, on() {}, notify() {} } }).start(); } catch (e) { rejected = /initialize failed/.test(e.message); } ok(rejected, 'si initialize falla, start() rechaza con un mensaje claro y queda detenido');
  await runtime.dispose(); console.log(`\n${n - bad}/${n} pruebas correctas`); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('ERROR INESPERADO', e); process.exit(2); });
