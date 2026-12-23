'use strict';
// Ejemplo: las 3 capas juntas. Uso: node ejemplo-integracion.js
const fs = require('fs'), os = require('os'), path = require('path');
const API = require('./codeide-mobile-api.js'), Power = require('./codeide-power-layer.js'), Device = require('./codeide-device-adapter.js');

// ── Tu pantalla real reemplaza esto. Aquí solo registramos lo que el IDE recibiría ──
const recibido = [];
const pantalla = { width: 393, height: 851, dpr: 3, pointer: 'coarse', insets: { top: 47, bottom: 34 } }; // ← en la app: browserMetrics()/attachBrowser()

// Capa 2: poderes controlados. Pregunta al usuario (aquí: acepta todo lo que sea process.spawn de node)
const power = Power.createPowerLayer({
  adapter: Power.createNodeProcessAdapter(),            // en tu app: un adaptador que lance el proceso dentro de tu Linux/PRoot
  policy: { allow: ['node'], path: process.env.PATH, maxProcesses: 2 },
  askUser: async (req) => { recibido.push(`permiso pedido: ${req.permission}${req.command ? ' (' + req.command + ')' : ''}`); return true; }
});

const runtime = new API.ExtensionRuntime({                // Capa 1: aislamiento por defecto (isolation: 'vm')
  storagePath: path.join(os.tmpdir(), 'ci-demo-data'),
  host: {
    modules: power.modules, permissions: power.permissions,
    ui: {
      // Capa 3: todo panel web de un plugin pasa por el adaptador antes de mostrarse
      webviewSetHtml: ({ id, html }) => { const adaptado = Device.adaptWebviewHtml(html, Device.classifyDevice(pantalla)); recibido.push(`panel ${id.split('-').pop()}: HTML adaptado (${html.length} → ${adaptado.length} bytes, viewport=${adaptado.includes('viewport-fit=cover')})`); },
      log: ({ extensionId, message }) => recibido.push(`log de ${extensionId}: ${message}`)
    }
  }
});
Device.installDeviceAdapter(runtime, { read: () => pantalla });

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-ejemplo-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo', publisher: 'yo', version: '1.0.0', main: 'extension.js', engines: { vscode: '^1.80.0' }, contributes: { views: { explorer: [{ id: 'demo.vista', name: 'Mi vista' }] } } }));
  fs.writeFileSync(path.join(dir, 'extension.js'), `
    const vscode = require('vscode'), cp = require('child_process');
    exports.activate = function (ctx) {
      console.log('activado');
      const panel = vscode.window.createWebviewPanel('demo', 'Demo', 1, { enableScripts: true });
      panel.webview.html = '<html><body><button>Tocar</button></body></html>';
      const p = cp.spawn('node', ['-e', 'console.log("hola desde un proceso permitido")']);
      p.stdout.on('data', (d) => console.log('proceso dice:', String(d).trim()));
      try { require('net'); } catch (e) { console.log('net bloqueado: sí'); }
    };`);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  recibido.push('compatibilidad: ' + JSON.stringify(Power.negotiateEngine(manifest)));
  recibido.push('clase: ' + Power.classifyExtension(manifest).kind);
  await runtime.installFromDirectory(dir);
  await runtime.activate('yo.demo');
  await new Promise((r) => setTimeout(r, 400));
  const t = runtime.layoutTranslator.translateContributions(manifest.contributes, pantalla);
  recibido.push('diseño en este teléfono: ' + JSON.stringify(t.surfaces.map((s) => s.entries[0].mobilePresentation)));
  console.log(recibido.join('\n')); await runtime.dispose(); fs.rmSync(dir, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });
