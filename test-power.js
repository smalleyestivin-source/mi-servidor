'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const C = require('./codeide-mobile-api.js'), P = require('./codeide-power-layer.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-pow-')); let n = 0, bad = 0, k = 0;
const ok = (c, name, extra) => { n++; if (!c) bad++; console.log((c ? '  ✔ ' : '  ✖ ') + name + (c || !extra ? '' : '  → ' + extra)); };
const asks = []; let answer = true;
const power = P.createPowerLayer({ adapter: P.createNodeProcessAdapter(), policy: { allow: ['node'], path: process.env.PATH, maxProcesses: 3, timeoutMs: 1500, maxOutputBytes: 4000 }, askUser: async (r) => { asks.push(r); return r.permission === 'process.spawn' ? answer : true; } });
const runtime = new C.ExtensionRuntime({ storagePath: path.join(tmp, 'data'), syncTimeout: 400, activationTimeout: 5000, host: { modules: power.modules, permissions: power.permissions } });
function mk(body, files = {}) { const d = path.join(tmp, 'e' + (++k)); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'p' + k, publisher: 't', version: '1.0.0', main: 'extension.js', engines: { vscode: '^1.80.0' } })); fs.writeFileSync(path.join(d, 'extension.js'), body); for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } return { d, id: 't.p' + k }; }
async function run(body, files) { const e = mk(body, files); await runtime.installFromDirectory(e.d); try { return { ok: true, r: await runtime.activate(e.id), e }; } catch (err) { return { ok: false, err, e }; } }
(async () => {
  console.log('Sin la capa 2, la capa 1 sigue cerrando todo');
  const bare = new C.ExtensionRuntime({ storagePath: path.join(tmp, 'bare'), host: { permissions: { request: async () => true } } });
  const identityPackage = mk('exports.activate=()=>true;');
  const identityInfo = await bare.installFromDirectory(identityPackage.d);
  ok(/^[a-f0-9]{64}$/.test(identityInfo.sha256), 'installFromDirectory calcula y devuelve SHA-256 del paquete completo');
  const noHash = new C.ExtensionRuntime({ hashPackage: async () => null, host: { permissions: { request: async () => true } } });
  const noHashPkg = mk('exports.activate=()=>true;'); let hashRejected = false;
  try { await noHash.installFromDirectory(noHashPkg.d); } catch (e) { hashRejected = e.code === 'HASH_UNAVAILABLE'; }
  ok(hashRejected && !noHash.extensions.has(noHashPkg.id), 'si SHA-256 falla, no registra la extensión'); await noHash.dispose();
  const b = mk('exports.activate=function(){ require("child_process"); };'); await bare.installFromDirectory(b.d);
  let blocked = false; try { await bare.activate(b.id); } catch (e) { blocked = /node:child_process|blocked|unavailable/i.test(e.message); if (!blocked) console.log('     mensaje real:', e.message); } ok(blocked, 'sin host.modules, child_process sigue bloqueado'); await bare.dispose();

  console.log('fs acotado');
  fs.writeFileSync(path.join(tmp, 'secreto.txt'), 'SECRETO'); 
  let r = await run('const fs=require("fs");exports.activate=function(){ const o={}; o.propio=fs.readFileSync(__dirname+"/data.txt","utf8"); try{fs.readFileSync("'+path.join(tmp, 'secreto.txt')+'");o.fuera="LEYO"}catch(e){o.fuera=e.code}; try{fs.writeFileSync(__dirname+"/x.txt","1");o.escribeExt="ESCRIBIO"}catch(e){o.escribeExt=e.code}; try{fs.readFileSync(__dirname+"/enlace.txt");o.enlace="LEYO"}catch(e){o.enlace=e.code}; return o; };', { 'data.txt': 'hola' });
  fs.symlinkSync(path.join(tmp, 'secreto.txt'), path.join(r.e.d, 'enlace.txt'));
  r = await (async () => { await runtime.deactivate(r.e.id); return { ok: true, r: await runtime.activate(r.e.id) }; })();
  ok(r.r.propio === 'hola', 'lee los archivos de su propia carpeta', JSON.stringify(r.r));
  ok(r.r.fuera === 'ENOENT', 'no lee fuera de su carpeta', JSON.stringify(r.r));
  ok(r.r.escribeExt === 'ENOENT', 'no escribe en su carpeta de código', JSON.stringify(r.r));
  ok(r.r.enlace === 'ENOENT', 'un enlace simbólico no permite escapar', JSON.stringify(r.r));
  r = await run('const fs=require("fs");exports.activate=function(c){ fs.writeFileSync(c.globalStorageUri.fsPath+"/nota.txt","guardado"); return fs.readFileSync(c.globalStorageUri.fsPath+"/nota.txt","utf8"); };');
  ok(r.ok && r.r === 'guardado', 'escribe y lee en su carpeta de datos', r.err && r.err.message);

  console.log('child_process con permisos');
  const spawnTest = (code) => `const cp=require("child_process");exports.activate=function(c){ return new Promise((ok)=>{ ${code} }); };`;
  r = await run(spawnTest('const p=cp.spawn("node",["-e","console.log(40+2)"]); let o=""; p.stdout.on("data",d=>o+=d); p.on("close",c=>ok({code:c,out:o.trim()})); p.on("error",e=>ok({err:e.code}));'));
  ok(r.ok && r.r.out === '42' && r.r.code === 0, 'ejecuta un comando permitido y recibe su salida', JSON.stringify(r.r || (r.err && r.err.message)));
  ok(asks.some((a) => a.permission === 'process.spawn' && a.command === 'node' && /^[a-f0-9]{64}$/.test(a.packageSha256 || '') && a.version === '1.0.0' && a.publisher === 't'), 'se pidió permiso antes de ejecutar y el broker recibió la identidad del paquete', JSON.stringify(asks.map((a) => a.permission)));
  r = await run(spawnTest('try{cp.spawn("bash",["-c","id"])}catch(e){ok({err:e.code})}'));
  ok(r.r && r.r.err === 'EACCES', 'comando fuera de la lista: denegado', JSON.stringify(r.r));
  r = await run(spawnTest('try{cp.spawn("node",["-v"],{shell:true})}catch(e){ok({err:e.code})}'));
  ok(r.r && r.r.err === 'EACCES', 'shell:true denegado', JSON.stringify(r.r));
  r = await run(spawnTest('try{cp.spawn("node",["-v"],{cwd:"/"})}catch(e){ok({err:e.code})}'));
  ok(r.r && r.r.err === 'EACCES', 'cwd fuera de las carpetas permitidas: denegado', JSON.stringify(r.r));
  r = await run(spawnTest('try{cp.execSync("id")}catch(e){ok({err:e.code})}'));
  ok(r.r && r.r.err === 'ENOSYS', 'las versiones síncronas no existen', JSON.stringify(r.r));
  r = await run(spawnTest('const p=cp.spawn("node",["-e","setInterval(()=>process.stdout.write(\'x\'.repeat(500)),5)"]); p.on("error",e=>ok({err:e.code}));'));
  ok(r.r && r.r.err === 'EFBIG', 'exceso de salida: se corta el proceso', JSON.stringify(r.r));
  r = await run(spawnTest('const p=cp.spawn("node",["-e","setTimeout(()=>{},60000)"]); p.on("error",e=>ok({err:e.code}));'));
  ok(r.r && r.r.err === 'ETIMEDOUT', 'proceso que no termina: se mata por tiempo', JSON.stringify(r.r));
  r = await run(spawnTest('const ps=[];try{for(let i=0;i<6;i++)ps.push(cp.spawn("node",["-e","setTimeout(()=>{},3000)"]));ok({err:"NO LIMITO"})}catch(e){ps.forEach(p=>p.kill());ok({err:e.code})}'));
  ok(r.r && r.r.err === 'EAGAIN', 'tope de procesos simultáneos por extensión', JSON.stringify(r.r));
  answer = false;
  r = await run(spawnTest('const p=cp.spawn("node",["-v"]); p.on("error",e=>ok({err:e.constructor.name||e.message})); p.on("close",()=>ok({err:"corrio"}));'));
  ok(r.r && r.r.err !== 'corrio', 'si el usuario niega el permiso, no se ejecuta', JSON.stringify(r.r)); answer = true;

  console.log('Permisos ligados a la identidad del paquete');
  const saved = { 'a.b|process.spawn|python3': true }; let prompts = 0;
  const permissionStore = { load: () => ({ ...saved }), save: (v) => { for (const k of Object.keys(saved)) delete saved[k]; Object.assign(saved, v); } };
  const req = { extensionId: 'a.b', packageSha256: 'a'.repeat(64), version: '1.0.0', publisher: 't', permission: 'process.spawn', command: 'python3' };
  const br = P.createPermissionBroker({ ask: async () => { prompts++; return 'always'; }, store: permissionStore });
  const first = await br.request(req);
  const br2 = P.createPermissionBroker({ ask: async () => { prompts++; return false; }, store: permissionStore });
  ok(first === true && (await br2.request(req)) === true, '"siempre permitir" se conserva para la misma identidad exacta');
  ok((await br2.request({ ...req, packageSha256: 'b'.repeat(64) })) === false && prompts === 2, 'un cambio de SHA-256 invalida el permiso recordado y vuelve a preguntar');
  ok((await br2.request({ ...req, version: '2.0.0' })) === false && prompts === 3, 'un cambio de versión requiere autorización nueva');
  ok((await P.createPermissionBroker({ ask: async () => true }).request({ extensionId: 'a.b', permission: 'process.spawn' })) === false, 'identidad incompleta o sin SHA-256 = denegación por defecto');
  br2.forget('a.b', 'a'.repeat(64));
  ok(Object.keys(br2.snapshot()).every((k) => !k.includes('a'.repeat(64))), 'revoca los permisos recordados de una huella concreta');

  console.log('Servidor de lenguaje (LSP) de punta a punta');
  const srv = path.join(tmp, 'lsp-mock.js');
  fs.writeFileSync(srv, `let b=Buffer.alloc(0);const send=o=>{const s=Buffer.from(JSON.stringify(o));process.stdout.write('Content-Length: '+s.length+'\\r\\n\\r\\n');process.stdout.write(s)};
process.stdin.on('data',c=>{b=Buffer.concat([b,c]);for(;;){const h=b.indexOf('\\r\\n\\r\\n');if(h<0)return;const L=+/Content-Length: (\\d+)/.exec(b.slice(0,h))[1];if(b.length<h+4+L)return;const m=JSON.parse(b.slice(h+4,h+4+L));b=b.slice(h+4+L);
if(m.method==='initialize'){send({jsonrpc:'2.0',id:m.id,result:{capabilities:{hoverProvider:true}}});send({jsonrpc:'2.0',method:'window/logMessage',params:{message:'listo'}});send({jsonrpc:'2.0',id:900,method:'workspace/configuration',params:{items:[]}})}
else if(m.method==='textDocument/hover')send({jsonrpc:'2.0',id:m.id,result:{contents:'hover de '+m.params.word}});
else if(m.id===900)send({jsonrpc:'2.0',method:'test/echoConfig',params:m.result});}});`);
  const proc = await (async () => { const h = await P.createNodeProcessAdapter().spawn({ command: 'node', args: [srv], cwd: tmp, env: { PATH: process.env.PATH } }); const { EventEmitter } = require('events'); const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stdin = { write: (d) => h.write(d) }; p.kill = () => h.kill(); h.onStdout((d) => p.stdout.emit('data', d)); h.onExit((c) => p.emit('close', c)); return p; })();
  const rpc = new P.StdioJsonRpc(proc, { requestTimeout: 3000 }); const notes = []; rpc.onNotification('window/logMessage', (x) => notes.push(x.message)); rpc.onRequest('workspace/configuration', () => ['cfg']);
  const echo = new Promise((res) => rpc.onNotification('test/echoConfig', res));
  const init = await rpc.request('initialize', { processId: null });
  ok(init.capabilities.hoverProvider === true, 'initialize responde con las capacidades del servidor');
  ok(JSON.stringify(await echo) === '["cfg"]', 'el servidor puede pedirle datos al cliente y recibir respuesta');
  const hv = await rpc.request('textDocument/hover', { word: 'foo' }); ok(hv.contents === 'hover de foo', 'petición hover de ida y vuelta');
  ok(notes.includes('listo'), 'recibe notificaciones del servidor');
  rpc._data(Buffer.from('Content-Length: 5\r\n\r\n{mal}')); await new Promise((r) => setTimeout(r, 20)); ok(!rpc.disposed, 'JSON inválido del servidor no tumba la conexión');
  rpc.dispose();

  console.log('Compatibilidad de versión');
  const T = (v) => P.negotiateEngine({ engines: { vscode: v } }, '1.90.0');
  ok(T('^1.80.0').compatible, '^1.80.0 es compatible'); ok(!T('^1.95.0').compatible && /newer/.test(T('^1.95.0').reason), '^1.95.0 pide una API más nueva: se rechaza con motivo');
  ok(T('*').compatible && P.negotiateEngine({}).compatible, 'sin requisito = compatible'); ok(T('>=1.60.0').compatible, '>=1.60.0 compatible'); ok(!T('basura').compatible, 'rango ilegible: se rechaza');
  const cl = P.classifyExtension({ main: './x.js', contributes: { themes: [] } }); ok(cl.kind === 'node' && P.classifyExtension({ contributes: { themes: [] } }).kind === 'declarative' && P.classifyExtension({ browser: 'b.js' }).kind === 'web', 'clasifica node / declarativo / web');
  const both = P.classifyExtension({ main: './node.js', browser: './web.js' });
  ok(both.kind === 'node' && both.hasMain && both.hasBrowser, 'si existen main y browser, prioriza Node cuando el host está disponible');
  const fallback = P.classifyExtension({ main: './node.js', browser: './web.js' }, { node: false, web: true });
  ok(fallback.kind === 'web' && /fallback/.test(fallback.reason), 'si Node no está disponible, usa browser como alternativa');
  ok(P.classifyExtension({ main: './node.js' }, { node: false, web: true }).kind === 'unavailable', 'no declara compatibilidad falsa si falta el único host requerido');
  const deps = P.classifyExtension({ browser: './web.js', extensionDependencies: ['publisher.base'], extensionPack: ['publisher.extra'] });
  ok(deps.extensionDependencies[0] === 'publisher.base' && deps.extensionPack[0] === 'publisher.extra', 'conserva dependencias y packs como datos distintos');
  await runtime.dispose(); console.log(`\n${n - bad}/${n} pruebas correctas`); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('ERROR INESPERADO', e); process.exit(2); });
