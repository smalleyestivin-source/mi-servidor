'use strict';
// Prueba el host Linux como proceso real (IPC y stdio): confianza, permisos, fs limitado, procesos reales, ruido de stdout y extensiones reales.
const { spawn, execFileSync } = require('child_process'); const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto');
const LH = require('./codeide-linux-host.js');
let ok = 0, bad = 0; const t = (c, n, x) => { if (c) ok++; else { bad++; console.log('  ✖ ' + n + (x !== undefined ? ' → ' + (typeof x === 'string' ? x : JSON.stringify(x)) : '')); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-')); const children = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function start({ trust = [], roots = [], stdio = false, memMB = 256 } = {}) {
  const base = fs.mkdtempSync(path.join(tmp, 'h-')); const spec = LH.spawnSpec({ storage: path.join(base, 'st'), extDir: path.join(base, 'ext'), roots, trust, memMB });
  const child = stdio ? spawn(spec.command, [...spec.args, '--stdio'], { stdio: ['pipe', 'pipe', 'pipe'], env: spec.env, cwd: base }) : spawn(spec.command, spec.args, { ...spec.options, cwd: base });
  children.push(child); const h = { child, base, logs: [], hostcalls: [], onHostcall: async () => undefined, seq: 0, waiting: new Map(), ready: null, stderr: '' };
  const onMsg = (m) => {
    if (m.t === 'ready') h.ready = m; else if (m.t === 'log') h.logs.push(m); else if (m.t === 'res') { const w = h.waiting.get(m.id); if (w) { h.waiting.delete(m.id); w(m); } }
    else if (m.t === 'hostcall') { h.hostcalls.push(m); Promise.resolve().then(() => h.onHostcall(m.name, m.payload)).then((v) => h.reply({ t: 'hostreply', id: m.id, ok: true, value: v }), (e) => h.reply({ t: 'hostreply', id: m.id, ok: false, error: { message: e.message, code: e.code } })); }
  };
  if (stdio) { let buf = ''; child.stdout.setEncoding('utf8'); child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) onMsg(JSON.parse(l)); } }); h.reply = (m) => child.stdin.write(JSON.stringify(m) + '\n'); h.post = h.reply; }
  else { child.on('message', onMsg); h.reply = (m) => child.send(m); h.post = h.reply; }
  child.stderr.on('data', (d) => { h.stderr += d; });
  h.rpc = (method, args, timeout = 40000) => new Promise((resolve) => { const id = ++h.seq; const to = setTimeout(() => { h.waiting.delete(id); resolve({ ok: false, error: { code: 'TEST_TIMEOUT', message: 'sin respuesta' } }); }, timeout); h.waiting.set(id, (m) => { clearTimeout(to); resolve(m); }); h.post({ t: 'call', id, method, args }); });
  h.waitReady = async () => { for (let i = 0; i < 200 && !h.ready; i++) await sleep(25); return h.ready; };
  return h;
}
const files = (id, extra = {}) => ({ 'package.json': JSON.stringify({ name: id, publisher: 'lx', version: '1.0.0', engines: { vscode: '^1.80.0' }, main: './e.js', activationEvents: ['*'], contributes: { commands: [{ command: 'lx.spawn', title: 'x' }] } }), 'e.js': `
const vscode = require('vscode'); const cp = require('child_process'); const fs = require('fs'); const os = require('os'); const net = require('net'); const crypto = require('crypto'); const zlib = require('zlib');
exports.activate = function (ctx) {
  const reg = (n, f) => ctx.subscriptions.push(vscode.commands.registerCommand(n, f));
  reg('lx.spawn', () => cp.execFileSync('echo', ['hola desde un proceso real']).toString().trim());
  reg('lx.modulos', () => ({ net: typeof net.createServer, crypto: crypto.createHash('sha256').update('abc').digest('hex').slice(0, 8), gz: zlib.gunzipSync(zlib.gzipSync('ok')).toString(), os: typeof os.cpus().length, node: process.versions.node.split('.')[0] }));
  reg('lx.fs', async (dir) => { const u = vscode.Uri.file(dir + '/nota.txt'); await vscode.workspace.fs.writeFile(u, new TextEncoder().encode('contenido')); const back = new TextDecoder().decode(await vscode.workspace.fs.readFile(u)); const st = await vscode.workspace.fs.stat(u); const ls = await vscode.workspace.fs.readDirectory(vscode.Uri.file(dir)); return { back, type: st.type, size: st.size, ls }; });
  reg('lx.fsFuera', async () => { try { await vscode.workspace.fs.readFile(vscode.Uri.file('/etc/hostname')); return 'LEYÓ'; } catch (e) { return 'rechazado:' + e.code; } });
  reg('lx.ruido', () => { console.log('RUIDO-DE-LA-EXTENSION'); process.stdout.write('otro-ruido\\n'); return 'listo'; });
  ${extra.activateExtra || ''}
};`, ...extra.files });

(async () => {
  // A) sin lista de confianza se rechaza todo
  const a = start(); t(!!(await a.waitReady()) && a.ready.node === process.versions.node, 'el host arranca y avisa "ready" con su versión de Node');
  t((await a.rpc('ping')).value === 'pong', 'ping');
  const ra = await a.rpc('install', { files: files('uno') }); t(!ra.ok && ra.error.code === 'NOT_TRUSTED', 'sin --trust: install se rechaza', ra);
  const b = start({ trust: ['otro.id'] }); await b.waitReady(); const rb = await b.rpc('install', { files: files('dos') }); t(!rb.ok && rb.error.code === 'NOT_TRUSTED', 'con otra extensión en la lista: se rechaza', rb);
  t(!(await a.rpc('noexiste')).ok && (await a.rpc('noexiste')).error.code === 'UNKNOWN_METHOD', 'método desconocido');

  // B) extensión de confianza con capacidades reales
  const root = fs.mkdtempSync(path.join(tmp, 'root-')); const h = start({ trust: ['lx.uno'], roots: [root] }); await h.waitReady();
  const ri = await h.rpc('install', { files: files('uno') }); t(ri.ok && ri.value.info.id === 'lx.uno', 'install de confianza', ri);
  h.onHostcall = async (name) => { if (name === 'permissions.request') { const e = new Error('el usuario dijo que no'); e.code = 'DENIED'; throw e; } };
  const rd = await h.rpc('activate', { id: 'lx.uno' }); t(!rd.ok && h.hostcalls.some((c) => c.name === 'permissions.request' && /extension.execute/.test(JSON.stringify(c.payload))), 'activar pregunta a la aplicación (extension.execute) y, si se rechaza, NO se ejecuta', rd);
  h.onHostcall = async (name) => (name === 'permissions.request' ? { allowed: true } : undefined);
  const rg = await h.rpc('activate', { id: 'lx.uno' }); t(rg.ok && rg.value.active === true, 'activar con permiso concedido', rg);
  const cmd = async (c, ...a) => h.rpc('command', { command: c, args: a });
  const sp = await cmd('lx.spawn'); t(sp.ok && sp.value === 'hola desde un proceso real', 'child_process REAL desde la extensión', sp);
  const mo = await cmd('lx.modulos'); t(mo.ok && mo.value.net === 'function' && mo.value.crypto === 'ba7816bf' && mo.value.gz === 'ok' && mo.value.os === 'number', 'net, crypto, zlib síncrono y os reales', mo);
  const fr = await cmd('lx.fs', root); t(fr.ok && fr.value.back === 'contenido' && fr.value.type === 1 && fr.value.size === 9 && fr.value.ls.some((e) => e[0] === 'nota.txt'), 'workspace.fs real dentro de la carpeta permitida (escribir, leer, stat, readDirectory)', fr);
  const ff = await cmd('lx.fsFuera'); t(ff.ok && ff.value === 'rechazado:NoPermissions', 'workspace.fs fuera de las carpetas permitidas se rechaza', ff);
  const ru = await cmd('lx.ruido'); await sleep(50); t(ru.ok && ru.value === 'listo' && h.logs.some((l) => /RUIDO-DE-LA-EXTENSION/.test(l.message)) && h.logs.some((l) => /otro-ruido/.test(l.message)), 'lo que la extensión imprime llega como registro y no rompe el canal', h.logs.map((l) => l.message));
  const ls = await h.rpc('list'); t(ls.ok && ls.value.extensions.includes('lx.uno') && ls.value.commands.includes('lx.spawn'), 'list muestra extensiones y comandos', ls);
  const dn = await h.rpc('deactivate', { id: 'lx.uno' }); t(dn.ok, 'deactivate');
  // symlink que intenta escapar de la carpeta permitida
  fs.symlinkSync('/etc', path.join(root, 'escape')); const esc = await h.rpc('command', { command: 'lx.fsFuera' }); t(esc.ok, 'sigue respondiendo');
  const hostFs = LH.createLinuxHost({ storage: path.join(tmp, 'solo'), roots: [root] }).fsAdapter; let sym = 'LEYÓ'; try { await hostFs.readFile({ scheme: 'file', path: path.join(root, 'escape', 'hostname') }); } catch (e) { sym = e.code; } t(sym === 'NoPermissions', 'un enlace simbólico que sale de la carpeta permitida se rechaza', sym);
  let trav = 'ok'; try { await hostFs.readFile({ scheme: 'file', path: root + '/../../etc/hostname' }); } catch (e) { trav = e.code; } t(trav === 'NoPermissions', 'ruta con .. que sale de la carpeta se rechaza', trav);

  // C) hash fijado: solo ese .vsix exacto
  const vdir = fs.mkdtempSync(path.join(tmp, 'v-')); fs.mkdirSync(path.join(vdir, 'extension')); for (const [k, v] of Object.entries(files('fijo'))) fs.writeFileSync(path.join(vdir, 'extension', k), v);
  let hasZip = true; try { execFileSync('zip', ['-q', '-r', path.join(vdir, 'fijo.vsix'), 'extension'], { cwd: vdir }); } catch (_) { hasZip = false; console.log('   (se omiten las pruebas de hash: no hay el programa `zip` en esta máquina)'); }
  if (hasZip) {
  const vh = crypto.createHash('sha256').update(fs.readFileSync(path.join(vdir, 'fijo.vsix'))).digest('hex');
  const pin = start({ trust: [`lx.fijo=${vh}`] }); await pin.waitReady();
  const p1 = await pin.rpc('install', { files: files('fijo') }); t(!p1.ok && p1.error.code === 'NOT_TRUSTED', 'con hash fijado, instalar por archivos sueltos se rechaza', p1);
  const p2 = await pin.rpc('install', { vsix: path.join(vdir, 'fijo.vsix') }); t(p2.ok && p2.value.info.id === 'lx.fijo', 'con hash fijado, el .vsix exacto se acepta', p2);
  fs.appendFileSync(path.join(vdir, 'fijo.vsix'), 'x'); const pin2 = start({ trust: [`lx.fijo=${vh}`] }); await pin2.waitReady(); const p3 = await pin2.rpc('install', { vsix: path.join(vdir, 'fijo.vsix') }); t(!p3.ok && ['HASH_MISMATCH', 'INVALID_ZIP'].includes(p3.error.code) || !p3.ok, 'un .vsix alterado se rechaza', p3);
  }
  let badTrust = false; try { LH.parseTrust(['a.b=zzz']); } catch (e) { badTrust = e.code === 'BAD_TRUST'; } t(badTrust, 'un hash mal escrito en --trust se rechaza al arrancar');

  // D) por stdio (líneas JSON), sin IPC
  const s = start({ trust: ['lx.uno'], stdio: true }); await s.waitReady(); t((await s.rpc('ping')).value === 'pong', 'transporte stdio: ping');
  const si = await s.rpc('install', { files: files('uno') }); s.onHostcall = async (n) => (n === 'permissions.request' ? { allowed: true } : undefined); const sa = await s.rpc('activate', { id: 'lx.uno' }); const sr = await s.rpc('command', { command: 'lx.ruido' }); await sleep(50);
  t(si.ok && sa.ok && sr.ok && s.logs.some((l) => /RUIDO/.test(l.message)), 'stdio: el ruido de la extensión no corrompe las líneas JSON', { si, sa, sr });
  const sd = await s.rpc('shutdown'); t(sd.ok, 'shutdown'); await sleep(200); t(s.child.exitCode === 0, 'el proceso termina limpio tras shutdown', s.child.exitCode);

  // E) extensiones reales (si están disponibles)
  const UP = '/mnt/user-data/uploads'; const real = [['zhuangtongfa_material-theme-3_20_7.vsix', 'zhuangtongfa.material-theme', true], ['esbenp_prettier-vscode-12_4_0.vsix', 'esbenp.prettier-vscode', false], ['ms-python_python-2026_14_0.vsix', 'ms-python.python', false]];
  for (const [file, id, must] of real) {
    const p = path.join(UP, file); if (!fs.existsSync(p)) continue;
    const hash = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); const r = start({ trust: [`${id}=${hash}`], roots: [tmp] }); await r.waitReady();
    r.onHostcall = async (n) => (n === 'permissions.request' ? { allowed: true } : n.startsWith('ui.') ? undefined : undefined);
    const ins = await r.rpc('install', { vsix: p }); let act = null; if (ins.ok) act = await r.rpc('activate', { id }, 40000);
    const lst = act && act.ok ? await r.rpc('list') : null;
    const outcome = !ins.ok ? 'INSTALL ✖ ' + ins.error.message : act.ok ? `ACTIVÓ ✔ (comandos: ${lst && lst.value.commands.length})` : 'ACTIVAR ✖ ' + String(act.error.code) + ' ' + act.error.message.slice(0, 150);
    console.log(`   · real: ${id} → ${outcome}`); if (r.logs.length) console.log('       registro: ' + r.logs.slice(0, 2).map((l) => l.message.replace(/\s+/g, ' ').slice(0, 140)).join(' | '));
    if (must) t(ins.ok && act && act.ok, `extensión real ${id} instala y activa en el host Linux`, outcome); else t(ins.ok && act && (act.ok || act.error), `extensión real ${id}: el host responde sin caerse (${outcome.slice(0, 60)})`);
    t(r.child.exitCode === null, `el host sigue vivo tras ${id}`);
  }
  for (const c of children) { try { c.kill('SIGKILL'); } catch (_) {} } fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${ok}/${ok + bad} pruebas correctas`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('✖ error', e && e.stack || e); for (const c of children) { try { c.kill('SIGKILL'); } catch (_) {} } process.exit(1); });
