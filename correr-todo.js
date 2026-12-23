'use strict';
// Corre todas las pruebas y muestra un resumen. Uso: node correr-todo.js   (sale con código 1 si algo falla)
const { spawnSync } = require('child_process');
const suites = ['test-aislamiento', 'test-permissions', 'test-hash-fallback', 'test-compat-scan', 'test-node-shims', 'test-api-gaps', 'test-linux-host', 'test-power', 'test-lsp', 'test-device', 'test-api-completa', 'test-fuzz', 'test-web-core', 'test-web-host', 'ejemplo-integracion'];
let fallo = false;
const base = (() => { const a = require('./codeide-mobile-api.js'); const s = a.runSelfTests(); return a.runAsyncSelfTests().then((r) => { const t = s.passed + r.passed, f = s.failed + r.failed; console.log(`${'base (pruebas propias)'.padEnd(26)} ${f ? '✖' : '✔'} ${t}/${t + f}`); if (f) fallo = true; }); })();
base.then(() => {
  for (const s of suites) {
    const r = spawnSync(process.execPath, [`${s}.js`], { encoding: 'utf8', timeout: 180000 });
    const m = /(\d+)\/(\d+) pruebas correctas/.exec(r.stdout || ''); const good = r.status === 0 && (s === 'ejemplo-integracion' || (m && m[1] === m[2]));
    console.log(`${s.padEnd(26)} ${good ? '✔' : '✖'} ${m ? m[0] : r.status === 0 ? 'ejecuta sin errores' : 'FALLÓ: ' + String(r.stderr || r.stdout).slice(-200)}`); if (!good) fallo = true;
  }
  // Prueba en navegador real: solo se ejecuta si están instalados Playwright Y Chromium.
  // Tener el paquete Python no significa que el navegador binario esté disponible.
  const browserReady = spawnSync('python3', ['-c', 'from pathlib import Path; from playwright.sync_api import sync_playwright; p=sync_playwright().start(); ok=Path(p.chromium.executable_path).is_file(); p.stop(); raise SystemExit(0 if ok else 3)'], { encoding: 'utf8', timeout: 20000 });
  if (browserReady.status === 0) {
    const build = spawnSync(process.execPath, ['build-demo.js'], { encoding: 'utf8', timeout: 30000 });
    if (build.status !== 0) { console.log(`${'build-demo'.padEnd(26)} ✖ ${String(build.stderr || build.stdout).slice(-200)}`); fallo = true; }
    else {
      const r = spawnSync('python3', ['test-navegador.py'], { encoding: 'utf8', timeout: 180000 }); const m = /(\d+)\/(\d+) pruebas correctas/.exec(r.stdout || ''); const good = r.status === 0 && m && m[1] === m[2];
      console.log(`${'test-navegador (Chromium)'.padEnd(26)} ${good ? '✔' : '✖'} ${m ? m[0] : 'FALLÓ: ' + String(r.stderr || r.stdout).slice(-200)}`); if (!good) fallo = true;
    }
  } else console.log(`${'test-navegador (Chromium)'.padEnd(26)} – omitida (falta Playwright o su navegador Chromium)`);
  console.log(fallo ? '\nHAY FALLOS' : '\nTODO EN VERDE'); process.exit(fallo ? 1 : 0);
});
