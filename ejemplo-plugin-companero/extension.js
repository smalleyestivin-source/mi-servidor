'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const FRASES = JSON.parse(fs.readFileSync(path.join(__dirname, 'media', 'frases.json'), 'utf8'));
const ROPAS = ['azul', 'rosa', 'verde', 'amarilla'];
let panel;

function html(ctx, panelWebview) {
  const cara = panelWebview.asWebviewUri(vscode.Uri.joinPath(ctx.extensionUri, 'media', 'cara.svg'));
  const script = fs.readFileSync(path.join(__dirname, 'media', 'companero.js'), 'utf8');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Compañero</title><style>
    html,body{margin:0;height:100%;background:#e7f1ff;font-family:system-ui,sans-serif;overflow:hidden}
    #cv{position:absolute;inset:0;width:100%;height:100%;touch-action:manipulation}
    #bubble{position:absolute;top:10px;left:50%;transform:translateX(-50%);max-width:80%;background:#fff;border-radius:14px;padding:8px 12px;box-shadow:0 2px 8px #0003;opacity:0;transition:opacity .3s;font-size:14px;text-align:center}
    #bar{position:absolute;left:0;right:0;bottom:calc(14px + var(--ci-safe-bottom,0px));display:flex;gap:8px;align-items:center;justify-content:center}
    button{border:0;border-radius:999px;background:#6d4fd1;color:#fff;padding:0 18px;font-size:14px}
    img{width:32px;height:32px}
  </style></head><body><canvas id="cv"></canvas><div id="bubble"></div>
  <div id="bar"><img alt="" src="${cara}"><button id="ropa">Cambiar de ropa</button></div>
  <script>${script}</script></body></html>`;
}

exports.activate = function (ctx) {
  const taps = () => ctx.globalState.get('taps', 0);
  const ropa = () => ctx.globalState.get('ropa', ROPAS[0]);
  const siguienteRopa = async () => {
    const nueva = ROPAS[(ROPAS.indexOf(ropa()) + 1) % ROPAS.length];
    await ctx.globalState.update('ropa', nueva);
    if (panel) panel.webview.postMessage({ type: 'ropa', ropa: nueva });
    return nueva;
  };
  const abrir = () => {
    if (panel) { panel.reveal(); return 'ya-abierto'; }
    panel = vscode.window.createWebviewPanel('companero', 'Compañero', vscode.ViewColumn.One, { enableScripts: true });
    panel.webview.html = html(ctx, panel.webview);
    panel.webview.onDidReceiveMessage(async (m) => {
      if (!m || typeof m.type !== 'string') return;
      if (m.type === 'listo') panel.webview.postMessage({ type: 'init', ropa: ropa(), taps: taps(), frase: FRASES[taps() % FRASES.length] });
      else if (m.type === 'tap') { const n = taps() + 1; await ctx.globalState.update('taps', n); panel.webview.postMessage({ type: 'say', text: FRASES[n % FRASES.length], taps: n }); }
      else if (m.type === 'cambiarRopa') await siguienteRopa();
    });
    panel.onDidDispose(() => { panel = undefined; });
    return 'creado';
  };
  ctx.subscriptions.push(
    vscode.commands.registerCommand('companero.mostrar', abrir),
    vscode.commands.registerCommand('companero.cambiarRopa', async () => { const r = await siguienteRopa(); vscode.window.showInformationMessage(`¡Me puse la ropa ${r}!`); return r; })
  );
  return { abrir };
};

exports.deactivate = function () { panel = undefined; };
