'use strict';
// Genera dos archivos: companero-0.1.0.vsix (el plugin de ejemplo) y demo-companero.html (UN solo archivo con todo adentro).
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const H = require('./codeide-web-host.js');
function zip(entries) { const locals = [], cds = []; let off = 0; for (const [name, data0] of entries) { const data = Buffer.from(data0), nm = Buffer.from(name), comp = zlib.deflateRawSync(data), crc = H.crc32(new Uint8Array(data));
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nm.length, 28); cd.writeUInt32LE(off, 42);
  locals.push(lh, nm, comp); cds.push(cd, nm); off += 30 + nm.length + comp.length; }
  const cdb = Buffer.concat(cds), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cdb.length, 12); end.writeUInt32LE(off, 16); return Buffer.concat([...locals, cdb, end]); }
const folder = (dir, prefix) => { const out = []; const walk = (d, rel) => { for (const f of fs.readdirSync(d).sort()) { const p = path.join(d, f), r = rel ? `${rel}/${f}` : f; if (fs.statSync(p).isDirectory()) walk(p, r); else out.push([prefix + r, fs.readFileSync(p)]); } }; walk(dir, ''); return out; };
const probe = [['extension/package.json', JSON.stringify({ name: 'sonda', publisher: 'codeide', version: '0.1.0', displayName: 'Sonda de aislamiento', engines: { vscode: '^1.80.0' }, main: './e.js', contributes: { commands: [{ command: 'sonda.probar', title: 'Probar aislamiento' }] } })],
  ['extension/e.js', `const v=require('vscode');
const espera=(f)=>new Promise((ok)=>{let done=false;const fin=(x)=>{if(!done){done=true;ok(x)}};setTimeout(()=>fin('bloqueado (sin respuesta)'),1800);try{f(fin)}catch(e){fin('bloqueado')}});
exports.activate=function(ctx){ctx.subscriptions.push(v.commands.registerCommand('sonda.probar',async()=>{const r={};
 try{await fetch('https://example.com/',{mode:'no-cors'});r.fetch='¡PERMITIDO!'}catch(e){r.fetch='bloqueado'}
 r.xhr=await espera((fin)=>{const x=new XMLHttpRequest();x.onload=()=>fin('¡RESPONDIÓ!');x.onerror=()=>fin('bloqueado');x.open('GET','https://example.com/');x.send()});
 r.websocket=await espera((fin)=>{const w=new WebSocket('wss://echo.websocket.events');w.onopen=()=>fin('¡ABIERTO!');w.onerror=()=>fin('bloqueado')});
 r.documento=typeof document==='undefined'?'no existe':'¡existe!';r.cookies=typeof document==='undefined'?'no accesibles':'¡accesibles!';
 r.localStorage=typeof localStorage==='undefined'?'no existe':'¡existe!';
 r.baseDeDatosDeLaApp=await espera((fin)=>{const q=indexedDB.open('codeide-demo-plugins');q.onerror=()=>fin('bloqueado');q.onblocked=()=>fin('bloqueado');q.onsuccess=()=>{const db=q.result;const ve=[...db.objectStoreNames].includes('plugins');db.close();fin(ve?'¡VE LOS PLUGINS DE LA APP!':'bloqueado (la base es otra, vacía)')}});
 r.hablarConLaPagina=typeof postMessage==='function'?'¡posible!':'no (retirado)';
 try{importScripts('https://example.com/x.js');r.cargarCodigoDeInternet='¡PERMITIDO!'}catch(e){r.cargarCodigoDeInternet='bloqueado'}
 r.modulosDeNodeNuevos=(()=>{try{const c=require('crypto'),z=require('zlib'),st=require('stream');return c.createHash('sha256').update('abc').digest('hex').slice(0,8)+'/'+typeof z.gzip+'/'+typeof st.Transform}catch(e){return 'error: '+e.message}})();
 r.childProcess=(()=>{try{require('child_process');return '¡ABIERTO!'}catch(e){return 'bloqueado'}})();
 return r}))}`]];
const vsix = zip(folder(path.join(__dirname, 'ejemplo-plugin-companero'), 'extension/')); fs.writeFileSync('companero-0.1.0.vsix', vsix);
const b64 = (b) => Buffer.from(b).toString('base64'); const src = (f) => fs.readFileSync(path.join(__dirname, f));
const tpl = fs.readFileSync(path.join(__dirname, 'demo-companero.template.html'), 'utf8');
const data = { 'b-base': src('codeide-mobile-api.js') + '\n;\n' + src('codeide-node-shims.js'), 'b-glue': src('codeide-web-worker.js'), 'b-host': src('codeide-web-host.js'), 'b-dev': src('codeide-device-adapter.js'), 'b-vsix': vsix, 'b-probe': zip(probe) };
let blocks = ''; for (const [id, buf] of Object.entries(data)) blocks += `<script type="text/plain" id="${id}">${b64(buf)}</script>\n`;
fs.writeFileSync('demo-companero.html', tpl.replace('<!--DATOS-->', blocks));
console.log('vsix', vsix.length, 'bytes; demo', fs.statSync('demo-companero.html').size, 'bytes');
