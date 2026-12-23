'use strict';
// Compara los módulos de codeide-node-shims.js con los de Node de verdad, y los prueba dentro del runtime.
const nodeCrypto = require('crypto'), nodeQs = require('querystring'), nodeSD = require('string_decoder'), nodeZlib = require('zlib'), nodeStream = require('stream'), nodeRl = require('readline');
const SH = require('./codeide-node-shims.js'); const A = require('./codeide-mobile-api.js');
let ok = 0, bad = 0; const t = (c, n, x) => { if (c) ok++; else { bad++; console.log('  ✖ ' + n + (x !== undefined ? ' → ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 300) : '')); } };
const builtin = (n) => ({ events: require('events'), buffer: require('buffer'), path: require('path'), util: require('util'), assert: require('assert') })[n];
const mods = SH.create({ builtin }); const RT = {}; const M = (n) => mods[n]({ runtime: RT, builtin });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  // 1) hashes y hmac contra Node
  const crypto = M('crypto'); let all = true;
  for (const alg of ['md5', 'sha1', 'sha256', 'sha384', 'sha512']) {
    for (const n of [0, 1, 3, 55, 56, 63, 64, 65, 111, 112, 119, 120, 127, 128, 129, 200, 1000]) { const b = nodeCrypto.randomBytes(n); if (crypto.createHash(alg).update(b).digest('hex') !== nodeCrypto.createHash(alg).update(b).digest('hex')) { all = false; t(false, `${alg} longitud ${n}`); } }
    const big = nodeCrypto.randomBytes(300000); t(crypto.createHash(alg).update(big).digest('hex') === nodeCrypto.createHash(alg).update(big).digest('hex'), `${alg} con 300 KB`);
    for (const kl of [0, 5, 64, 100, 200]) { const key = nodeCrypto.randomBytes(kl), msg = nodeCrypto.randomBytes(77); if (crypto.createHmac(alg, key).update(msg).digest('hex') !== nodeCrypto.createHmac(alg, key).update(msg).digest('hex')) { all = false; t(false, `hmac-${alg} clave ${kl}`); } }
  }
  t(all, 'md5/sha1/sha256/sha384/sha512 y HMAC coinciden con Node en todas las longitudes de borde');
  const h = crypto.createHash('sha256'); t(h.update('a').update('bc').digest('hex') === nodeCrypto.createHash('sha256').update('abc').digest('hex'), 'update encadenado');
  t(crypto.createHash('sha1').update('x').digest('base64') === nodeCrypto.createHash('sha1').update('x').digest('base64') && crypto.createHash('md5').update('x').digest('base64url') === nodeCrypto.createHash('md5').update('x').digest('base64url'), 'digest en base64 y base64url');
  t(Buffer.isBuffer(crypto.createHash('md5').update('x').digest()), 'digest sin codificación devuelve Buffer');
  const hh = crypto.createHash('sha256'); hh.update('x'); hh.digest(); let threw = false; try { hh.digest(); } catch (e) { threw = e.code === 'ERR_CRYPTO_HASH_FINALIZED'; } t(threw, 'digest dos veces lanza error');
  const c1 = crypto.createHash('sha256').update('ab'); const c2 = c1.copy(); t(c1.update('c').digest('hex') === nodeCrypto.createHash('sha256').update('abc').digest('hex') && c2.digest('hex') === nodeCrypto.createHash('sha256').update('ab').digest('hex'), 'copy() independiente');
  let bad1 = false; try { crypto.createHash('whirlpool'); } catch (e) { bad1 = /not supported/.test(e.message); } t(bad1, 'algoritmo desconocido lanza error');
  t(crypto.randomBytes(16).length === 16 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(crypto.randomUUID()), 'randomBytes y randomUUID tienen el formato correcto');
  let inRange = true; for (let i = 0; i < 500; i++) { const v = crypto.randomInt(5, 9); if (v < 5 || v >= 9 || !Number.isInteger(v)) inRange = false; } t(inRange, 'randomInt dentro del rango');
  t(crypto.timingSafeEqual(Buffer.from('ab'), Buffer.from('ab')) === true && crypto.timingSafeEqual(Buffer.from('ab'), Buffer.from('ac')) === false, 'timingSafeEqual');

  // 2) querystring
  const qs = M('querystring');
  for (const s of ['a=1&b=2', 'a=1&a=2&a=3', 'x=%20y+z&k', 'a=%E2%82%AC&b=%ZZ', '', '&&a=1&&', 'a=b=c', 'é=ñ']) t(JSON.stringify(qs.parse(s)) === JSON.stringify(nodeQs.parse(s)), 'querystring.parse ' + JSON.stringify(s), [qs.parse(s), nodeQs.parse(s)]);
  for (const o of [{ a: 1, b: 'x y' }, { a: [1, 2], b: true }, { 'é': '€', n: null, u: undefined }, {}]) t(qs.stringify(o) === nodeQs.stringify(o), 'querystring.stringify ' + JSON.stringify(o), [qs.stringify(o), nodeQs.stringify(o)]);

  // 3) string_decoder
  const { StringDecoder } = M('string_decoder'); let sdOk = true;
  for (let i = 0; i < 200; i++) { const text = ['hola €uro 😀 ñandú', 'a€b😀c', '日本語テキスト'][i % 3]; const b = Buffer.from(text); const cut = [1 + (i % (b.length - 1)), 1 + ((i * 7) % (b.length - 1))].sort((x, y) => x - y); const parts = [b.slice(0, cut[0]), b.slice(cut[0], cut[1]), b.slice(cut[1])]; for (const e of ['utf8', 'hex', 'base64']) { const a = new StringDecoder(e), r = new nodeSD.StringDecoder(e); let x = '', y = ''; for (const p of parts) { x += a.write(p); y += r.write(p); } x += a.end(); y += r.end(); if (x !== y) { sdOk = false; t(false, `StringDecoder ${e} corte ${cut}`, [x, y]); } } }
  t(sdOk, 'StringDecoder coincide con Node (utf8, hex, base64) con cortes en medio de caracteres');

  // 4) timers y util/types
  const T = M('timers'); const tm = T.setTimeout(() => {}, 1000); t(typeof tm.unref === 'function' && tm.unref() === tm && typeof tm.hasRef === 'function', 'setTimeout devuelve un objeto con unref/ref'); T.clearTimeout(tm);
  const TP = M('timers/promises'); t((await TP.setTimeout(5, 'v')) === 'v', 'timers/promises.setTimeout resuelve el valor');
  const ac = new AbortController(); const pr = TP.setTimeout(500, 'v', { signal: ac.signal }); ac.abort(); let aborted = false; try { await pr; } catch (e) { aborted = e.code === 'ABORT_ERR'; } t(aborted, 'timers/promises respeta AbortSignal');
  const U = M('util/types'); t(U.isPromise(Promise.resolve()) && U.isRegExp(/a/) && U.isDate(new Date()) && U.isMap(new Map()) && U.isUint8Array(new Uint8Array(1)) && U.isAsyncFunction(async () => {}) && !U.isRegExp({}), 'util/types');
  t(M('path/posix').join('a', 'b') === 'a/b' && M('sys') === builtin('util') && M('assert/strict') === builtin('assert'), 'alias path/posix, sys y assert/strict');

  // 5) stream: el mismo escenario contra Node y contra el shim, se comparan los registros
  const S = M('stream');
  const collect = (R) => new Promise((ok) => { const out = []; R.on('data', (c) => out.push(typeof c === 'string' ? c : Buffer.isBuffer(c) ? c.toString() : c)); R.on('end', () => ok(out)); });
  const scenarios = {
    'Readable.from objetos': async (X) => collect(X.Readable.from([1, 2, 3])),
    'Readable.from async': async (X) => collect(X.Readable.from((async function* () { yield 'a'; await sleep(2); yield 'b'; })())),
    'Readable con read()': async (X) => { let n = 0; const r = new X.Readable({ read() { n++; this.push(n <= 3 ? 'x' + n : null); } }); return collect(r); },
    'push manual y end': async (X) => { const r = new X.Readable({ read() {} }); const p = collect(r); r.push('a'); r.push('b'); r.push(null); return p; },
    'setEncoding': async (X) => { const r = new X.PassThrough(); r.setEncoding('utf8'); const p = collect(r); r.write(Buffer.from([0xe2, 0x82])); r.write(Buffer.from([0xac])); r.end(); return p; },
    'Transform en pipeline': async (X) => { const out = []; const up = new X.Transform({ transform(c, e, cb) { cb(null, c.toString().toUpperCase()); } }); const w = new X.Writable({ write(c, e, cb) { out.push(c.toString()); cb(); } }); await new Promise((ok, no) => X.pipeline(X.Readable.from(['a', 'b', 'c']), up, w, (e) => (e ? no(e) : ok()))); return out; },
    'Transform con flush': async (X) => { const out = []; const t2 = new X.Transform({ transform(c, e, cb) { out.push('t:' + c); cb(); }, flush(cb) { out.push('flush'); cb(null, 'tail'); } }); const col = collect(t2); t2.write('1'); t2.write('2'); t2.end(); out.push(...(await col)); return out; },
    'error en pipeline': async (X) => { const bad = new X.Transform({ transform(c, e, cb) { cb(new Error('boom')); } }); const sink = new X.Writable({ write(c, e, cb) { cb(); } }); return new Promise((ok) => X.pipeline(X.Readable.from(['a']), bad, sink, (e) => ok([e && e.message]))); },
    'finished en Writable': async (X) => { const w = new X.Writable({ write(c, e, cb) { cb(); } }); const p = new Promise((ok) => X.finished(w, (e) => ok([e ? e.message : 'ok']))); w.end('x'); return p; },
    'iteración asíncrona': async (X) => { const r = X.Readable.from(['p', 'q', 'r']); const out = []; for await (const c of r) out.push(c); return out; },
    'Writable cuenta eventos': async (X) => { const ev = []; const w = new X.Writable({ write(c, e, cb) { setTimeout(cb, 1); } }); w.on('finish', () => ev.push('finish')); w.on('close', () => ev.push('close')); w.write('a'); w.end('b'); await sleep(40); return ev; },
    'write tras end': async (X) => { const w = new X.Writable({ write(c, e, cb) { cb(); } }); w.end(); return new Promise((ok) => { w.on('error', (e) => ok([e.code])); w.write('x'); }); },
    'strings llegan como Buffer': async (X) => { const types = []; const w = new X.Writable({ write(c, e, cb) { types.push(Buffer.isBuffer(c)); cb(); } }); w.write('hola'); w.end(); await new Promise((r) => w.on('finish', r)); return types; },
    'pipe con Readable manual': async (X) => { const chunks = []; const r = new X.Readable({ read() {} }); const w = new X.Writable({ write(c, e, cb) { chunks.push(c.toString()); cb(); } }); r.pipe(w); r.push('uno'); r.push('dos'); r.push(null); await new Promise((ok) => w.on('finish', ok)); return chunks; },
    'drain tras backpressure': async (X) => { const ev = []; const w = new X.Writable({ highWaterMark: 4, write(c, e, cb) { setTimeout(cb, 2); } }); ev.push(w.write('abcdef')); w.on('drain', () => ev.push('drain')); await sleep(30); return ev; },
  };
  for (const [name, fn] of Object.entries(scenarios)) {
    let a, b; try { a = await Promise.race([fn(nodeStream), sleep(3000).then(() => 'TIMEOUT')]); } catch (e) { a = 'ERR ' + e.message; } try { b = await Promise.race([fn(S), sleep(3000).then(() => 'TIMEOUT')]); } catch (e) { b = 'ERR ' + e.message; }
    t(JSON.stringify(a) === JSON.stringify(b), 'stream: ' + name, { node: a, shim: b });
  }
  t((await S.promises.pipeline(S.Readable.from(['a']), new S.PassThrough(), new S.Writable({ write(c, e, cb) { cb(); } }))) === undefined, 'stream/promises.pipeline');
  t(M('stream/promises') === S.promises && S.Stream === S && S.Readable.prototype instanceof require('events'), 'estructura: stream/promises, Stream y herencia de EventEmitter');

  // 6) zlib
  const Z = M('zlib'); const data = Buffer.from('hola mundo '.repeat(500));
  const call = (f, ...a) => new Promise((ok) => f(...a, (e, r) => ok([e, r])));
  for (const [c, d, nc, nd] of [['gzip', 'gunzip', 'gzipSync', 'gunzipSync'], ['deflate', 'inflate', 'deflateSync', 'inflateSync'], ['deflateRaw', 'inflateRaw', 'deflateRawSync', 'inflateRawSync']]) {
    const [e1, comp] = await call(Z[c], data); t(!e1 && comp.length < data.length && nodeZlib[nd](comp).equals(data), `zlib.${c}: Node descomprime lo que comprimimos`, e1 && e1.message);
    const [e2, back] = await call(Z[d], nodeZlib[nc](data)); t(!e2 && back.equals(data), `zlib.${d}: descomprimimos lo que Node comprimió`, e2 && e2.message);
  }
  const [eu, bu] = await call(Z.unzip, nodeZlib.gzipSync(data)); t(!eu && bu.equals(data), 'zlib.unzip detecta gzip');
  const [eb] = await call(Z.gunzip, Buffer.from('no es gzip')); t(eb && eb.code === 'Z_DATA_ERROR', 'datos corruptos dan Z_DATA_ERROR', eb && eb.code);
  let sy = false; try { Z.gzipSync(data); } catch (e) { sy = e.code === 'ERR_SYNC_UNSUPPORTED'; } t(sy, 'las versiones Sync avisan con un error claro');
  const gz = Z.createGzip(); const outc = []; gz.on('data', (c) => outc.push(c)); const done = new Promise((r) => gz.on('end', r)); gz.write('abc'); gz.end('def'); await done; t(nodeZlib.gunzipSync(Buffer.concat(outc)).toString() === 'abcdef', 'createGzip() como stream');
  t((await require('util').promisify(Z.gzip)(data)).length > 0, 'util.promisify funciona con zlib');

  // 7) readline
  const rl = M('readline'); const lines = async (R, chunks) => { const inp = new nodeStream.PassThrough(); const it = R.createInterface({ input: inp }); const out = []; it.on('line', (l) => out.push(l)); const closed = new Promise((r) => it.on('close', r)); for (const c of chunks) inp.write(c); inp.end(); await closed; return out; };
  for (const ch of [['a\nb\r\nc'], ['uno\ndo', 's\ntres\n'], ['x\r', '\ny'], ['', 'solo']]) { const a = await lines(nodeRl, ch), b = await lines(rl, ch); t(JSON.stringify(a) === JSON.stringify(b), 'readline líneas ' + JSON.stringify(ch), { node: a, shim: b }); }
  const inp2 = new nodeStream.PassThrough(); const it2 = rl.createInterface({ input: inp2 }); inp2.end('1\n2\n3'); const got = []; for await (const l of it2) got.push(l); t(got.join() === '1,2,3', 'readline: for await sobre las líneas');

  // 8) dentro del runtime: se entregan por host.modules y ya no están bloqueados
  const files = { 'package.json': JSON.stringify({ name: 'u', publisher: 'p', version: '1.0.0', engines: { vscode: '^1.80.0' }, main: './e.js', activationEvents: ['*'] }), 'e.js': `exports.activate=async function(){const c=require('crypto'),qs=require('querystring'),z=require('zlib'),s=require('stream'),{StringDecoder:SD}=require('string_decoder'),rl=require('readline'),tm=require('timers');return {h:c.createHash('sha256').update('abc').digest('hex'),q:qs.stringify({a:[1,2]}),dec:new SD('utf8').write(Buffer.from('ok')),st:typeof s.Transform,rl:typeof rl.createInterface,zz:typeof z.gzip,un:typeof tm.setTimeout(()=>{},1).unref}}` };
  const mk = (modules) => new A.ExtensionRuntime({ host: { permissions: { request: async () => true }, modules }, isolation: 'vm', availableHosts: { node: true } });
  const rt = mk(SH.create()); await rt.installFromFiles(files, {}); const r = await rt.activate('p.u');
  t(r && r.h === nodeCrypto.createHash('sha256').update('abc').digest('hex') && r.q === 'a=1&a=2' && r.dec === 'ok' && r.st === 'function' && r.rl === 'function' && r.zz === 'function' && r.un === 'function', 'una extensión dentro del runtime usa crypto, querystring, string_decoder, stream, readline, zlib y timers', r);
  const rt0 = mk({}); await rt0.installFromFiles(files, {}); let blocked = false; try { await rt0.activate('p.u'); } catch (e) { blocked = true; } t(blocked, 'sin los shims esos módulos siguen bloqueados (comportamiento anterior intacto)');
  const evil = { 'package.json': files['package.json'], 'e.js': `exports.activate=async function(){let r={};for(const m of ['child_process','net','http','https','worker_threads','vm','tls']){try{require(m);r[m]='ABIERTO'}catch(e){r[m]='bloqueado'}}return r}` };
  const rt2 = mk(SH.create()); await rt2.installFromFiles(evil, {}); const er = await rt2.activate('p.u'); t(Object.values(er || {}).every((v) => v === 'bloqueado'), 'con los shims, child_process/net/http/https/worker_threads/vm/tls siguen bloqueados', er);
  // 9) constants y global propio
  const realC = require('constants'); const cm = M('constants'); t(Object.keys(cm).length > 100 && Object.keys(cm).every((k) => cm[k] === realC[k]), 'constants coincide con el de Node (valores de Linux x64)');
  const gfiles = { 'package.json': files['package.json'], 'e.js': `exports.activate=async function(){const s=Symbol.for('q');global[s]=[1];return {mismo:global[s][0]===1,esGlobalReal:typeof global.fetch!=='undefined'||typeof global.importScripts!=='undefined',proc:typeof global.process.platform,aut:global.global===global,timers:typeof global.setTimeout}}` };
  const rtg = mk(SH.create()); await rtg.installFromFiles(gfiles, {}); const gr = await rtg.activate('p.u');
  t(gr && gr.mismo === true && gr.esGlobalReal === false && gr.proc === 'string' && gr.aut === true && gr.timers === 'function', '`global` es un objeto propio y seguro: guarda estado, tiene process/timers y NO expone fetch ni importScripts', gr);
  console.log(`\n${ok}/${ok + bad} pruebas correctas`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('✖ error', e && e.stack || e); process.exit(1); });
