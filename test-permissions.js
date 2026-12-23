'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const C = require('./codeide-mobile-api.js');
const H = require('./codeide-web-host.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codeide-permissions-'));
let n = 0, bad = 0;
const ok = (c, name, extra) => {
  n++; if (!c) bad++;
  console.log((c ? '  ✔ ' : '  ✖ ') + name + (c || !extra ? '' : ' → ' + extra));
};
const digest = (ch) => ch.repeat(64);

(async () => {
  const dir = path.join(tmp, 'plugin');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'seguro', publisher: 'equipo', version: '1.0.0',
    main: 'extension.js', engines: { vscode: '^1.80.0' }
  }));
  fs.writeFileSync(path.join(dir, 'extension.js'), 'exports.activate = () => "activo";');

  console.log('Permission Broker obligatorio en ExtensionRuntime');
  const noBroker = new C.ExtensionRuntime({ storagePath: path.join(tmp, 'no-broker'), trustAllExtensions: true });
  const info0 = await noBroker.installFromDirectory(dir);
  let denied = false, activationDenied = false;
  try { await noBroker._permission('terminal.create', { extensionId: info0.id }); } catch (e) { denied = e && e.code === 'PERMISSION_DENIED'; }
  try { await noBroker.activate(info0.id); } catch (e) { activationDenied = e && e.code === 'PERMISSION_DENIED'; }
  ok(denied && activationDenied && !noBroker.extensions.get(info0.id).isActive,
    'trustAllExtensions no sustituye al Permission Broker y la ausencia del broker deniega');
  await noBroker.dispose();

  const requests = [];
  const rt = new C.ExtensionRuntime({
    storagePath: path.join(tmp, 'with-broker'),
    allowUnsafeInProcessExtensions: true,
    host: { permissions: { request: async (r) => { requests.push(r); return true; } } }
  });
  const info = await rt.installFromDirectory(dir);
  const activated = await rt.activate(info.id);
  const request = requests.find((r) => r.permission === 'extension.execute');
  ok(activated === 'activo' && request && request.extensionId === info.id &&
    request.packageSha256 === info.sha256 && request.version === '1.0.0' &&
    request.publisher === 'equipo',
    'el broker recibe ID, SHA-256, versión y publicador del paquete instalado');
  await rt.dispose();

  const terminalDir = path.join(tmp, 'terminal-plugin');
  fs.mkdirSync(terminalDir, { recursive: true });
  fs.writeFileSync(path.join(terminalDir, 'package.json'), JSON.stringify({
    name: 'terminal-seguro', publisher: 'equipo', version: '1.0.0',
    main: 'extension.js', engines: { vscode: '^1.80.0' }
  }));
  fs.writeFileSync(path.join(terminalDir, 'extension.js'),
    'exports.activate = () => { const t = require("vscode").window.createTerminal({ name: "No autorizado" }); return t.sendText("no debe ejecutarse"); };');
  const terminalRequests = [];
  const terminalRt = new C.ExtensionRuntime({
    storagePath: path.join(tmp, 'terminal-denied'),
    allowUnsafeInProcessExtensions: true,
    host: { permissions: { request: async (r) => { terminalRequests.push(r); return r.permission !== 'terminal.create'; } }, terminal: { create: async () => { throw new Error('terminal must not be created'); } } }
  });
  const terminalInfo = await terminalRt.installFromDirectory(terminalDir);
  let terminalDenied = false;
  try { await terminalRt.activate(terminalInfo.id); } catch (e) { terminalDenied = e && e.code === 'PERMISSION_DENIED'; }
  const terminalRequest = terminalRequests.find((r) => r.permission === 'terminal.create');
  ok(terminalDenied && terminalRequest && terminalRequest.packageSha256 === terminalInfo.sha256 &&
    terminalRequest.version === '1.0.0' && terminalRequest.publisher === 'equipo',
    'terminal.create se deniega si el broker no lo autoriza y la solicitud lleva identidad exacta');
  await terminalRt.dispose();

  console.log('Permisos del Web Host ligados al paquete');
  const asked = [];
  const host = H.createWebHost({
    sources: {}, spawn: async () => { throw new Error('no debe iniciar procesos'); },
    askPermission: async (r) => { asked.push(r); return 'always'; }
  });
  const plugin = { id: 'equipo.seguro', record: { sha256: digest('c'), version: '1.0.0', publisher: 'equipo' } };
  ok(await host._permission(plugin, { permission: 'terminal.create' }) === true &&
    asked[0].packageSha256 === digest('c') && asked[0].version === '1.0.0' &&
    asked[0].publisher === 'equipo',
    'la solicitud del Web Host identifica la huella, versión y publicador');
  plugin.record.sha256 = digest('d');
  ok(await host._permission(plugin, { permission: 'terminal.create' }) === true && asked.length === 2,
    'cambiar la huella obliga a pedir autorización otra vez');
  const noAsk = H.createWebHost({ sources: {}, spawn: async () => {} });
  ok(await noAsk._permission(plugin, { permission: 'terminal.create' }) === false,
    'el Web Host deniega si no existe una interfaz de autorización');
  await host.dispose();
  await noAsk.dispose();

  console.log(`\n${n - bad}/${n} pruebas correctas`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
