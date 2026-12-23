/*
 * CodeIDE Node Shims v0.1.0
 * ---------------------------------------------------------------------------
 * Módulos de Node escritos en JavaScript puro para la jaula (Worker) y el ejecutor del servidor. No tocan red, disco ni procesos:
 * solo calculan. Se entregan al runtime con `host.modules = CodeIDENodeShims.create()` (el runtime ya sabe leer `host.modules`).
 *
 * Qué ofrece:  crypto (hash md5/sha1/sha256/sha384/sha512, hmac, aleatorios), stream (+ stream/promises), zlib (asíncrono, vía
 *              CompressionStream), readline, querystring, string_decoder, timers (+ timers/promises), util/types, perf_hooks,
 *              console, path/posix, assert/strict, sys.
 * Qué NO ofrece (a propósito): child_process, net, http(s), worker_threads, vm, async_hooks, cifrado simétrico/asimétrico,
 *              zlib síncrono, brotli. Si una extensión los pide, el escáner lo reporta y el runtime sigue bloqueándolos.
 *
 * Orden de carga en el Worker:  codeide-mobile-api.js  →  codeide-node-shims.js  →  codeide-web-worker.js
 */
(function (root) {
  'use strict';
  const VERSION = '0.1.0';
  const enc = new TextEncoder();
  const err = (msg, code, Ctor = Error) => Object.assign(new Ctor(msg), { code });

  // ── bytes ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const b64chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 3) { const n = (u8[i] << 16) | ((u8[i + 1] || 0) << 8) | (u8[i + 2] || 0); s += b64chars[(n >> 18) & 63] + b64chars[(n >> 12) & 63] + (i + 1 < u8.length ? b64chars[(n >> 6) & 63] : '=') + (i + 2 < u8.length ? b64chars[n & 63] : '='); } return s; };
  const fromB64 = (s) => { s = String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, ''); const out = []; let acc = 0, bits = 0; for (const ch of s) { acc = (acc << 6) | b64chars.indexOf(ch); bits += 6; if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } } return Uint8Array.from(out); };
  const toHex = (u8) => { let s = ''; for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16); return s; };
  const fromHex = (s) => { const o = new Uint8Array(String(s).length >> 1); for (let i = 0; i < o.length; i++) o[i] = parseInt(s.substr(i * 2, 2), 16); return o; };
  function toBytes(d, e) {
    if (typeof d === 'string') { e = (e || 'utf8').toLowerCase(); if (e === 'hex') return fromHex(d); if (e === 'base64' || e === 'base64url') return fromB64(d); if (e === 'latin1' || e === 'binary' || e === 'ascii') { const o = new Uint8Array(d.length); for (let i = 0; i < d.length; i++) o[i] = d.charCodeAt(i) & 255; return o; } return enc.encode(d); }
    if (d instanceof Uint8Array) return d; if (d instanceof ArrayBuffer) return new Uint8Array(d); if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
    throw err('The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView.', 'ERR_INVALID_ARG_TYPE', TypeError);
  }
  const concat = (list) => { let n = 0; for (const b of list) n += b.length; const o = new Uint8Array(n); let i = 0; for (const b of list) { o.set(b, i); i += b.length; } return o; };
  function encodeOut(u8, e, Buf) {
    if (!e || e === 'buffer') return Buf ? Buf.from(u8) : u8; e = String(e).toLowerCase();
    if (e === 'hex') return toHex(u8); if (e === 'base64') return toB64(u8); if (e === 'base64url') return toB64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (e === 'latin1' || e === 'binary') { let s = ''; for (const b of u8) s += String.fromCharCode(b); return s; }
    if (e === 'utf8' || e === 'utf-8') return new TextDecoder().decode(u8);
    throw err('Unknown encoding: ' + e, 'ERR_UNKNOWN_ENCODING', TypeError);
  }

  // ── hashes (puros) ───────────────────────────────────────────────────────────────────────────────────────────────
  const rotl32 = (x, n) => (x << n) | (x >>> (32 - n));
  const rotr32 = (x, n) => (x >>> n) | (x << (32 - n));
  const PRIMES = (() => { const p = []; for (let n = 2; p.length < 80; n++) { let ok = true; for (const q of p) { if (q * q > n) break; if (n % q === 0) { ok = false; break; } } if (ok) p.push(n); } return p; })();
  const iroot = (n, k) => { const K = BigInt(k); let x = 1n << BigInt(Math.ceil(n.toString(2).length / k)); for (;;) { const y = ((K - 1n) * x + n / (x ** (K - 1n))) / K; if (y >= x) return x; x = y; } };
  let CONST = null;
  const consts = () => CONST || (CONST = {
    // constantes derivadas de la definición (raíces de primos), para no depender de tablas copiadas a mano
    k256: Uint32Array.from(PRIMES.slice(0, 64), (p) => Number(iroot(BigInt(p) << 96n, 3) & 0xffffffffn)),
    h256: Uint32Array.from(PRIMES.slice(0, 8), (p) => Number(iroot(BigInt(p) << 64n, 2) & 0xffffffffn)),
    k512: PRIMES.slice(0, 80).map((p) => iroot(BigInt(p) << 192n, 3) & 0xffffffffffffffffn),
    h512: PRIMES.slice(0, 8).map((p) => iroot(BigInt(p) << 128n, 2) & 0xffffffffffffffffn),
    h384: PRIMES.slice(8, 16).map((p) => iroot(BigInt(p) << 128n, 2) & 0xffffffffffffffffn),
  });
  function pad(data, block, lenBytes, little) {
    const n = data.length; const total = Math.ceil((n + 1 + lenBytes) / block) * block; const out = new Uint8Array(total); out.set(data); out[n] = 0x80;
    const dv = new DataView(out.buffer); const bits = BigInt(n) * 8n;
    if (little) { dv.setUint32(total - 8, Number(bits & 0xffffffffn), true); dv.setUint32(total - 4, Number(bits >> 32n), true); }
    else { dv.setUint32(total - 4, Number(bits & 0xffffffffn), false); dv.setUint32(total - 8, Number((bits >> 32n) & 0xffffffffn), false); }
    return { out, dv };
  }
  function sha256(data) {
    const { k256, h256 } = consts(); const { out, dv } = pad(data, 64, 8, false); const H = Uint32Array.from(h256); const w = new Uint32Array(64);
    for (let off = 0; off < out.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) { const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3); const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0; }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) { const t1 = (h + (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) + ((e & f) ^ (~e & g)) + k256[i] + w[i]) >>> 0; const t2 = ((rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0; h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0; }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    const o = new Uint8Array(32); const ov = new DataView(o.buffer); H.forEach((x, i) => ov.setUint32(i * 4, x >>> 0, false)); return o;
  }
  function sha1(data) {
    const { out, dv } = pad(data, 64, 8, false); let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0; const w = new Uint32Array(80);
    for (let off = 0; off < out.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false); for (let i = 16; i < 80; i++) w[i] = rotl32(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let i = 0; i < 80; i++) { let f, k; if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; } else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; } else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; } else { f = b ^ c ^ d; k = 0xca62c1d6; } const t = (rotl32(a, 5) + f + e + k + w[i]) >>> 0; e = d; d = c; c = rotl32(b, 30) >>> 0; b = a; a = t; }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
    }
    const o = new Uint8Array(20); const ov = new DataView(o.buffer); [h0, h1, h2, h3, h4].forEach((x, i) => ov.setUint32(i * 4, x, false)); return o;
  }
  let MD5K = null;
  function md5(data) {
    const K = MD5K || (MD5K = Uint32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0));
    const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]; const { out, dv } = pad(data, 64, 8, true); let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476; const M = new Uint32Array(16);
    for (let off = 0; off < out.length; off += 64) {
      for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true); let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) { let F, g; if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; } const s = S[(i >> 4) * 4 + (i % 4)]; F = (F + A + K[i] + M[g]) >>> 0; A = D; D = C; C = B; B = (B + rotl32(F, s)) >>> 0; }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    const o = new Uint8Array(16); const ov = new DataView(o.buffer); [a0, b0, c0, d0].forEach((x, i) => ov.setUint32(i * 4, x, true)); return o;
  }
  const M64 = 0xffffffffffffffffn; const rotr64 = (x, n) => ((x >> n) | (x << (64n - n))) & M64;
  function sha512core(data, H0, outLen) {
    const { k512 } = consts(); const { out, dv } = pad(data, 128, 16, false); const H = H0.slice(); const w = new Array(80);
    for (let off = 0; off < out.length; off += 128) {
      for (let i = 0; i < 16; i++) w[i] = (BigInt(dv.getUint32(off + i * 8, false)) << 32n) | BigInt(dv.getUint32(off + i * 8 + 4, false));
      for (let i = 16; i < 80; i++) { const s0 = rotr64(w[i - 15], 1n) ^ rotr64(w[i - 15], 8n) ^ (w[i - 15] >> 7n); const s1 = rotr64(w[i - 2], 19n) ^ rotr64(w[i - 2], 61n) ^ (w[i - 2] >> 6n); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & M64; }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 80; i++) { const t1 = (h + (rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n)) + ((e & f) ^ (~e & M64 & g)) + k512[i] + w[i]) & M64; const t2 = ((rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n)) + ((a & b) ^ (a & c) ^ (b & c))) & M64; h = g; g = f; f = e; e = (d + t1) & M64; d = c; c = b; b = a; a = (t1 + t2) & M64; }
      [a, b, c, d, e, f, g, h].forEach((x, i) => { H[i] = (H[i] + x) & M64; });
    }
    const o = new Uint8Array(64); const ov = new DataView(o.buffer); H.forEach((x, i) => { ov.setUint32(i * 8, Number(x >> 32n), false); ov.setUint32(i * 8 + 4, Number(x & 0xffffffffn), false); }); return o.slice(0, outLen);
  }
  const ALGOS = {
    md5: { fn: md5, block: 64 }, sha1: { fn: sha1, block: 64 }, sha256: { fn: sha256, block: 64 },
    sha384: { fn: (d) => sha512core(d, consts().h384, 48), block: 128 }, sha512: { fn: (d) => sha512core(d, consts().h512, 64), block: 128 },
  };
  const algoOf = (name) => { const a = ALGOS[String(name).toLowerCase().replace(/-/g, '')]; if (!a) throw err('Digest method not supported', 'ERR_CRYPTO_INVALID_DIGEST'); return a; };
  function hmac(a, key, msg) {
    if (key.length > a.block) key = a.fn(key); const k = new Uint8Array(a.block); k.set(key); const ip = k.map((x) => x ^ 0x36); const op = k.map((x) => x ^ 0x5c);
    return a.fn(concat([op, a.fn(concat([ip, msg]))]));
  }

  // ── EventEmitter mínimo (solo si el runtime no entrega el suyo) ───────────────────────────────────────────────
  class MiniEE {
    constructor() { this._ev = {}; }
    on(n, f) { (this._ev[n] = this._ev[n] || []).push(f); return this; } addListener(n, f) { return this.on(n, f); }
    prependListener(n, f) { (this._ev[n] = this._ev[n] || []).unshift(f); return this; }
    once(n, f) { const w = (...a) => { this.off(n, w); f.apply(this, a); }; w.listener = f; return this.on(n, w); }
    off(n, f) { const l = this._ev[n]; if (l) { const i = l.findIndex((x) => x === f || x.listener === f); if (i >= 0) l.splice(i, 1); } return this; } removeListener(n, f) { return this.off(n, f); }
    removeAllListeners(n) { if (n === undefined) this._ev = {}; else delete this._ev[n]; return this; }
    emit(n, ...a) { const l = (this._ev[n] || []).slice(); if (!l.length) { if (n === 'error') throw (a[0] instanceof Error ? a[0] : new Error('Unhandled error: ' + a[0])); return false; } for (const f of l) f.apply(this, a); return true; }
    listenerCount(n) { return (this._ev[n] || []).length; } listeners(n) { return (this._ev[n] || []).slice(); } setMaxListeners() { return this; }
  }

  const LINUX_X64_CONSTANTS = {"RTLD_LAZY":1,"RTLD_NOW":2,"RTLD_GLOBAL":256,"RTLD_LOCAL":0,"RTLD_DEEPBIND":8,"E2BIG":7,"EACCES":13,"EADDRINUSE":98,"EADDRNOTAVAIL":99,"EAFNOSUPPORT":97,"EAGAIN":11,"EALREADY":114,"EBADF":9,"EBADMSG":74,"EBUSY":16,"ECANCELED":125,"ECHILD":10,"ECONNABORTED":103,"ECONNREFUSED":111,"ECONNRESET":104,"EDEADLK":35,"EDESTADDRREQ":89,"EDOM":33,"EDQUOT":122,"EEXIST":17,"EFAULT":14,"EFBIG":27,"EHOSTUNREACH":113,"EIDRM":43,"EILSEQ":84,"EINPROGRESS":115,"EINTR":4,"EINVAL":22,"EIO":5,"EISCONN":106,"EISDIR":21,"ELOOP":40,"EMFILE":24,"EMLINK":31,"EMSGSIZE":90,"EMULTIHOP":72,"ENAMETOOLONG":36,"ENETDOWN":100,"ENETRESET":102,"ENETUNREACH":101,"ENFILE":23,"ENOBUFS":105,"ENODATA":61,"ENODEV":19,"ENOENT":2,"ENOEXEC":8,"ENOLCK":37,"ENOLINK":67,"ENOMEM":12,"ENOMSG":42,"ENOPROTOOPT":92,"ENOSPC":28,"ENOSR":63,"ENOSTR":60,"ENOSYS":38,"ENOTCONN":107,"ENOTDIR":20,"ENOTEMPTY":39,"ENOTSOCK":88,"ENOTSUP":95,"ENOTTY":25,"ENXIO":6,"EOPNOTSUPP":95,"EOVERFLOW":75,"EPERM":1,"EPIPE":32,"EPROTO":71,"EPROTONOSUPPORT":93,"EPROTOTYPE":91,"ERANGE":34,"EROFS":30,"ESPIPE":29,"ESRCH":3,"ESTALE":116,"ETIME":62,"ETIMEDOUT":110,"ETXTBSY":26,"EWOULDBLOCK":11,"EXDEV":18,"PRIORITY_LOW":19,"PRIORITY_BELOW_NORMAL":10,"PRIORITY_NORMAL":0,"PRIORITY_ABOVE_NORMAL":-7,"PRIORITY_HIGH":-14,"PRIORITY_HIGHEST":-20,"SIGHUP":1,"SIGINT":2,"SIGQUIT":3,"SIGILL":4,"SIGTRAP":5,"SIGABRT":6,"SIGIOT":6,"SIGBUS":7,"SIGFPE":8,"SIGKILL":9,"SIGUSR1":10,"SIGSEGV":11,"SIGUSR2":12,"SIGPIPE":13,"SIGALRM":14,"SIGTERM":15,"SIGCHLD":17,"SIGSTKFLT":16,"SIGCONT":18,"SIGSTOP":19,"SIGTSTP":20,"SIGTTIN":21,"SIGTTOU":22,"SIGURG":23,"SIGXCPU":24,"SIGXFSZ":25,"SIGVTALRM":26,"SIGPROF":27,"SIGWINCH":28,"SIGIO":29,"SIGPOLL":29,"SIGPWR":30,"SIGSYS":31,"UV_FS_SYMLINK_DIR":1,"UV_FS_SYMLINK_JUNCTION":2,"O_RDONLY":0,"O_WRONLY":1,"O_RDWR":2,"UV_DIRENT_UNKNOWN":0,"UV_DIRENT_FILE":1,"UV_DIRENT_DIR":2,"UV_DIRENT_LINK":3,"UV_DIRENT_FIFO":4,"UV_DIRENT_SOCKET":5,"UV_DIRENT_CHAR":6,"UV_DIRENT_BLOCK":7,"S_IFMT":61440,"S_IFREG":32768,"S_IFDIR":16384,"S_IFCHR":8192,"S_IFBLK":24576,"S_IFIFO":4096,"S_IFLNK":40960,"S_IFSOCK":49152,"O_CREAT":64,"O_EXCL":128,"UV_FS_O_FILEMAP":0,"O_NOCTTY":256,"O_TRUNC":512,"O_APPEND":1024,"O_DIRECTORY":65536,"O_NOATIME":262144,"O_NOFOLLOW":131072,"O_SYNC":1052672,"O_DSYNC":4096,"O_DIRECT":16384,"O_NONBLOCK":2048,"S_IRWXU":448,"S_IRUSR":256,"S_IWUSR":128,"S_IXUSR":64,"S_IRWXG":56,"S_IRGRP":32,"S_IWGRP":16,"S_IXGRP":8,"S_IRWXO":7,"S_IROTH":4,"S_IWOTH":2,"S_IXOTH":1,"F_OK":0,"R_OK":4,"W_OK":2,"X_OK":1,"UV_FS_COPYFILE_EXCL":1,"COPYFILE_EXCL":1,"UV_FS_COPYFILE_FICLONE":2,"COPYFILE_FICLONE":2,"UV_FS_COPYFILE_FICLONE_FORCE":4,"COPYFILE_FICLONE_FORCE":4,"OPENSSL_VERSION_NUMBER":810549392,"SSL_OP_ALL":2147485776,"SSL_OP_ALLOW_NO_DHE_KEX":1024,"SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION":262144,"SSL_OP_CIPHER_SERVER_PREFERENCE":4194304,"SSL_OP_CISCO_ANYCONNECT":32768,"SSL_OP_COOKIE_EXCHANGE":8192,"SSL_OP_CRYPTOPRO_TLSEXT_BUG":2147483648,"SSL_OP_DONT_INSERT_EMPTY_FRAGMENTS":2048,"SSL_OP_LEGACY_SERVER_CONNECT":4,"SSL_OP_NO_COMPRESSION":131072,"SSL_OP_NO_ENCRYPT_THEN_MAC":524288,"SSL_OP_NO_QUERY_MTU":4096,"SSL_OP_NO_RENEGOTIATION":1073741824,"SSL_OP_NO_SESSION_RESUMPTION_ON_RENEGOTIATION":65536,"SSL_OP_NO_SSLv2":0,"SSL_OP_NO_SSLv3":33554432,"SSL_OP_NO_TICKET":16384,"SSL_OP_NO_TLSv1":67108864,"SSL_OP_NO_TLSv1_1":268435456,"SSL_OP_NO_TLSv1_2":134217728,"SSL_OP_NO_TLSv1_3":536870912,"SSL_OP_PRIORITIZE_CHACHA":2097152,"SSL_OP_TLS_ROLLBACK_BUG":8388608,"ENGINE_METHOD_RSA":1,"ENGINE_METHOD_DSA":2,"ENGINE_METHOD_DH":4,"ENGINE_METHOD_RAND":8,"ENGINE_METHOD_EC":2048,"ENGINE_METHOD_CIPHERS":64,"ENGINE_METHOD_DIGESTS":128,"ENGINE_METHOD_PKEY_METHS":512,"ENGINE_METHOD_PKEY_ASN1_METHS":1024,"ENGINE_METHOD_ALL":65535,"ENGINE_METHOD_NONE":0,"DH_CHECK_P_NOT_SAFE_PRIME":2,"DH_CHECK_P_NOT_PRIME":1,"DH_UNABLE_TO_CHECK_GENERATOR":4,"DH_NOT_SUITABLE_GENERATOR":8,"RSA_PKCS1_PADDING":1,"RSA_NO_PADDING":3,"RSA_PKCS1_OAEP_PADDING":4,"RSA_X931_PADDING":5,"RSA_PKCS1_PSS_PADDING":6,"RSA_PSS_SALTLEN_DIGEST":-1,"RSA_PSS_SALTLEN_MAX_SIGN":-2,"RSA_PSS_SALTLEN_AUTO":-2,"TLS1_VERSION":769,"TLS1_1_VERSION":770,"TLS1_2_VERSION":771,"TLS1_3_VERSION":772,"POINT_CONVERSION_COMPRESSED":2,"POINT_CONVERSION_UNCOMPRESSED":4,"POINT_CONVERSION_HYBRID":6};

  function create(opts = {}) {
    const mods = {}; const memo = new WeakMap(); const DEFAULT = {};
    const def = (name, build) => {
      mods[name] = (ctx) => {
        const key = (ctx && ctx.runtime) || DEFAULT; let m = memo.get(key); if (!m) { m = {}; memo.set(key, m); }
        if (!(name in m)) {
          const builtin = (ctx && ctx.builtin) || opts.builtin || (() => undefined); const get = (n) => (n in mods && !builtin(n) ? mods[n](ctx) : builtin(n));
          m[name] = build({ builtin, get, ctx });
        }
        return m[name];
      };
    };
    const bufOf = (g) => { const b = g('buffer'); return b && b.Buffer; };

    // ── querystring ──
    def('querystring', () => {
      const dec = (s) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch (_) { return s; } };
      const escape = (s) => encodeURIComponent(String(s)); const unescape = dec;
      const prim = (v) => (typeof v === 'string' ? v : typeof v === 'number' && isFinite(v) ? '' + v : typeof v === 'bigint' ? '' + v : typeof v === 'boolean' ? (v ? 'true' : 'false') : '');
      const parse = (str, sep = '&', eq = '=', o = {}) => {
        const out = Object.create(null); if (typeof str !== 'string' || !str.length) return out; const max = o.maxKeys === undefined ? 1000 : o.maxKeys; const d = o.decodeURIComponent || dec; let parts = str.split(sep); if (max > 0 && parts.length > max) parts = parts.slice(0, max);
        for (const p of parts) { if (!p) continue; const i = p.indexOf(eq); const k = d(i >= 0 ? p.slice(0, i) : p); const v = i >= 0 ? d(p.slice(i + eq.length)) : ''; if (k in out) { if (Array.isArray(out[k])) out[k].push(v); else out[k] = [out[k], v]; } else out[k] = v; }
        return out;
      };
      const stringify = (obj, sep = '&', eq = '=', o = {}) => {
        if (obj === null || typeof obj !== 'object') return ''; const e = (o && o.encodeURIComponent) || escape; const out = [];
        for (const k of Object.keys(obj)) { const v = obj[k]; const ks = e(prim(k)) + eq; if (Array.isArray(v)) for (const x of v) out.push(ks + e(prim(x))); else out.push(ks + e(prim(v))); }
        return out.join(sep);
      };
      return { parse, stringify, decode: parse, encode: stringify, escape, unescape };
    });

    // ── string_decoder ──
    def('string_decoder', ({ get }) => {
      const Buf = bufOf(get);
      class StringDecoder {
        constructor(encoding = 'utf8') {
          const e = String(encoding).toLowerCase().replace('-', ''); if (!['utf8', 'utf16le', 'ucs2', 'latin1', 'binary', 'ascii', 'hex', 'base64', 'base64url'].includes(e)) throw err('Unknown encoding: ' + encoding, 'ERR_UNKNOWN_ENCODING', TypeError);
          this.encoding = e === 'ucs2' ? 'utf16le' : e; this._rest = new Uint8Array(0);
          if (this.encoding === 'utf8' || this.encoding === 'utf16le') this._td = new TextDecoder(this.encoding === 'utf8' ? 'utf-8' : 'utf-16le');
        }
        write(b) {
          if (typeof b === 'string') return b; const u = toBytes(b);
          if (this._td) return this._td.decode(u, { stream: true });
          let all = concat([this._rest, u]); let keep = 0; if (this.encoding.startsWith('base64')) { keep = all.length % 3; }
          this._rest = all.slice(all.length - keep); all = all.slice(0, all.length - keep); return this._fmt(all);
        }
        end(b) { let out = b === undefined ? '' : this.write(b); if (this._td) out += this._td.decode(); else if (this._rest.length) { out += this._fmt(this._rest); this._rest = new Uint8Array(0); } return out; }
        _fmt(u) { if (this.encoding === 'ascii') { u = u.map((x) => x & 127); return encodeOut(u, 'latin1'); } return encodeOut(u, this.encoding === 'binary' ? 'latin1' : this.encoding, Buf); }
      }
      return { StringDecoder };
    });

    // ── timers ──
    def('timers', () => {
      const g = globalThis; const raw = { st: g.setTimeout.bind(g), ct: g.clearTimeout.bind(g), si: g.setInterval.bind(g), ci: g.clearInterval.bind(g) };
      class Timeout { constructor(h, clear) { this._h = h; this._clear = clear; } ref() { return this; } unref() { return this; } hasRef() { return true; } refresh() { return this; } close() { this._clear(this._h); return this; } [Symbol.toPrimitive]() { return typeof this._h === 'number' ? this._h : 0; } }
      const handle = (t) => (t instanceof Timeout ? t._h : t);
      const setTimeout_ = (fn, ms, ...a) => new Timeout(raw.st(fn, ms, ...a), raw.ct);
      const setInterval_ = (fn, ms, ...a) => new Timeout(raw.si(fn, ms, ...a), raw.ci);
      const setImmediate_ = (fn, ...a) => new Timeout(raw.st(fn, 0, ...a), raw.ct);
      return { setTimeout: setTimeout_, setInterval: setInterval_, setImmediate: setImmediate_, clearTimeout: (t) => raw.ct(handle(t)), clearInterval: (t) => raw.ci(handle(t)), clearImmediate: (t) => raw.ct(handle(t)) };
    });
    def('timers/promises', ({ get }) => {
      const T = get('timers'); const abortErr = () => err('The operation was aborted', 'ABORT_ERR', Error);
      const wait = (ms, value, o = {}) => new Promise((ok, no) => { const s = o.signal; if (s && s.aborted) return no(abortErr()); const t = T.setTimeout(() => ok(value), ms); if (s) s.addEventListener('abort', () => { T.clearTimeout(t); no(abortErr()); }, { once: true }); });
      async function* interval(ms, value, o) { for (;;) { await wait(ms, undefined, o); yield value; } }
      return { setTimeout: wait, setImmediate: (value, o) => wait(0, value, o), setInterval: interval, scheduler: { wait: (ms, o) => wait(ms, undefined, o), yield: () => wait(0) } };
    });

    // ── pequeños ──
    def('console', () => globalThis.console);
    def('perf_hooks', () => ({ performance: globalThis.performance }));
    def('sys', ({ get }) => get('util'));
    def('path/posix', ({ get }) => { const p = get('path'); return (p && p.posix) || p; });
    def('assert/strict', ({ get }) => get('assert'));
    def('util/types', () => {
      const tag = (v) => Object.prototype.toString.call(v).slice(8, -1);
      const T = { isPromise: (v) => !!v && typeof v.then === 'function' && typeof v.catch === 'function', isRegExp: (v) => tag(v) === 'RegExp', isDate: (v) => tag(v) === 'Date', isMap: (v) => v instanceof Map, isSet: (v) => v instanceof Set, isWeakMap: (v) => v instanceof WeakMap, isWeakSet: (v) => v instanceof WeakSet, isNativeError: (v) => v instanceof Error, isArrayBuffer: (v) => v instanceof ArrayBuffer, isAnyArrayBuffer: (v) => v instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && v instanceof SharedArrayBuffer), isTypedArray: (v) => ArrayBuffer.isView(v) && !(v instanceof DataView), isUint8Array: (v) => v instanceof Uint8Array, isDataView: (v) => v instanceof DataView, isAsyncFunction: (v) => tag(v) === 'AsyncFunction', isGeneratorFunction: (v) => /GeneratorFunction$/.test(tag(v)), isGeneratorObject: (v) => tag(v) === 'Generator', isBoxedPrimitive: (v) => v instanceof Number || v instanceof String || v instanceof Boolean, isProxy: () => false, isSymbolObject: (v) => typeof v === 'object' && v instanceof Symbol };
      return T;
    });

    // ── constants (valores de Linux x64; en arm64 algunas banderas de open(2) como O_DIRECTORY/O_NOFOLLOW difieren: en un host Linux real se usa el módulo real) ──
    def('constants', () => Object.assign({}, LINUX_X64_CONSTANTS));

    // ── crypto ──
    def('crypto', ({ get }) => {
      const Buf = bufOf(get); const web = globalThis.crypto;
      const rnd = (u8) => { if (!web || typeof web.getRandomValues !== 'function') throw err('No hay fuente de aleatoriedad segura en este entorno', 'ERR_CRYPTO_UNAVAILABLE'); for (let i = 0; i < u8.length; i += 65536) web.getRandomValues(u8.subarray(i, Math.min(u8.length, i + 65536))); return u8; };
      class Hash { constructor(a, key) { this._a = a; this._key = key; this._chunks = []; this._done = false; } update(d, e) { if (this._done) throw err('Digest already called', 'ERR_CRYPTO_HASH_FINALIZED'); this._chunks.push(toBytes(d, e)); return this; } digest(e) { if (this._done) throw err('Digest already called', 'ERR_CRYPTO_HASH_FINALIZED'); this._done = true; const msg = concat(this._chunks); return encodeOut(this._key ? hmac(this._a, this._key, msg) : this._a.fn(msg), e, Buf); } copy() { const h = new Hash(this._a, this._key); h._chunks = this._chunks.slice(); return h; } }
      const randomBytes = (n, cb) => { const out = Buf ? Buf.from(rnd(new Uint8Array(n))) : rnd(new Uint8Array(n)); if (typeof cb === 'function') { Promise.resolve().then(() => cb(null, out)); return undefined; } return out; };
      return {
        createHash: (alg) => new Hash(algoOf(alg)), createHmac: (alg, key) => new Hash(algoOf(alg), toBytes(key)),
        getHashes: () => Object.keys(ALGOS),
        randomBytes, randomFillSync: (b) => { rnd(b instanceof Uint8Array ? b : new Uint8Array(b)); return b; }, getRandomValues: (a) => rnd(a),
        randomUUID: () => { const b = rnd(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; const h = toHex(b); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; },
        randomInt: (min, max, cb) => { if (max === undefined || typeof max === 'function') { cb = max; max = min; min = 0; } const range = max - min; if (!(range > 0) || range > 2 ** 48) throw err('The value of "max" is out of range.', 'ERR_OUT_OF_RANGE', RangeError); const lim = Math.floor(2 ** 48 / range) * range; let v; do { const b = rnd(new Uint8Array(6)); v = 0; for (const x of b) v = v * 256 + x; } while (v >= lim); const r = min + (v % range); if (typeof cb === 'function') { Promise.resolve().then(() => cb(null, r)); return undefined; } return r; },
        timingSafeEqual: (a, b) => { a = toBytes(a); b = toBytes(b); if (a.length !== b.length) throw err('Input buffers must have the same byte length', 'ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH', RangeError); let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; },
        webcrypto: web, subtle: web && web.subtle,
      };
    });

    // ── stream ──
    def('stream', ({ get }) => {
      const EE = get('events') || MiniEE; const Buf = bufOf(get); const SD = get('string_decoder').StringDecoder;
      const tick = (f) => queueMicrotask(f);
      const sizeOf = (c, om) => (om ? 1 : c.length || 0);
      const asBytes = (c, e) => { const u = toBytes(c, e === 'buffer' ? undefined : e); return Buf ? Buf.from(u) : u; };
      const premature = () => err('Premature close', 'ERR_STREAM_PREMATURE_CLOSE');

      class Stream extends EE {
        pipe(dest, o) {
          const src = this; const onData = (c) => { if (dest.write(c) === false) { src.pause(); dest.once('drain', () => src.resume()); } };
          src.on('data', onData); if (!o || o.end !== false) src.once('end', () => dest.end());
          dest.emit('pipe', src); return dest;
        }
      }

      // estado y métodos de lectura / escritura compartidos por Readable, Writable y Duplex
      const initR = (s, o) => { s.readable = true; s._rbuf = []; s._rlen = 0; s._rended = false; s._rendEmitted = false; s._flowing = null; s._rlistening = false; s._rsched = false; s._readCalled = false; s._rom = !!(o.objectMode || o.readableObjectMode); s._renc = o.encoding || null; s._rdec = null; s.readableHighWaterMark = o.readableHighWaterMark || o.highWaterMark || (s._rom ? 16 : 16384); if (s._renc) s._rdec = new SD(s._renc); if (typeof o.read === 'function') s._read = o.read; };
      const initW = (s, o) => { s.writable = true; s._wq = []; s._wlen = 0; s._writing = false; s._ending = false; s._wfinished = false; s._needDrain = false; s._wom = !!(o.objectMode || o.writableObjectMode); s._decodeStrings = o.decodeStrings !== false; s.writableHighWaterMark = o.writableHighWaterMark || o.highWaterMark || (s._wom ? 16 : 16384); s._finalCbs = []; if (typeof o.write === 'function') s._write = o.write; if (typeof o.final === 'function') s._final = o.final; };
      const initCommon = (s, o) => { s.destroyed = false; s._closed = false; s._autoDestroy = o.autoDestroy !== false; if (typeof o.destroy === 'function') s._destroy = o.destroy; };
      const R = {
        _read() {}, readableFlowing: undefined,
        push(chunk, e) {
          this._readCalled = false; if (this._rended) { if (chunk !== null) this.destroy(err('stream.push() after EOF', 'ERR_STREAM_PUSH_AFTER_EOF')); return false; }
          if (chunk === null) { this._rended = true; this._rsched || this._rschedule(); return false; }
          if (!this._rom) { chunk = typeof chunk === 'string' && this._renc ? asBytes(chunk, e) : typeof chunk === 'string' ? asBytes(chunk, e) : chunk; }
          this._rbuf.push(chunk); this._rlen += sizeOf(chunk, this._rom); this._rschedule(); return this._rlen < this.readableHighWaterMark;
        },
        _rschedule() { if (this._rsched) return; this._rsched = true; tick(() => { this._rsched = false; this._rflow(); }); },
        _rtext(c) { if (this._rdec && !this._rom) return this._rdec.write(c); return c; },
        _rflow() {
          if (this.destroyed) return;
          if (this._flowing === true) { while (this._flowing === true && this._rbuf.length && !this.destroyed) { const c = this._rbuf.shift(); this._rlen -= sizeOf(c, this._rom); const t = this._rtext(c); if (t !== '') this.emit('data', t); } }
          else if (this._rlistening && this._rbuf.length) this.emit('readable');
          if (!this._rended && !this._readCalled && (this._flowing === true || this._rlistening) && this._rlen < this.readableHighWaterMark) { this._readCalled = true; tick(() => { if (this.destroyed || this._rended) return; try { this._read(this.readableHighWaterMark); } catch (e) { this.destroy(e); } }); }
          if (this._rended && !this._rbuf.length && !this._rendEmitted && (this._flowing === true || this._rlistening || this._reader)) { this._rendEmitted = true; this.readable = false; if (this._rdec) { const t = this._rdec.end(); if (t) this.emit('data', t); } this.emit('end'); this._maybeClose(); }
        },
        on(ev, fn) { EE.prototype.on.call(this, ev, fn); if (ev === 'data' && this._flowing !== false) this.resume(); else if (ev === 'readable') { this._rlistening = true; this._rschedule(); } return this; },
        resume() { this._flowing = true; this._rschedule(); return this; }, pause() { this._flowing = false; return this; }, isPaused() { return this._flowing === false; },
        read(n) {
          this._reader = true; if (!this._rbuf.length) { this._rschedule(); return null; }
          if (this._rom) { const c = this._rbuf.shift(); this._rlen -= 1; this._rschedule(); return c; }
          let all = this._rbuf.length === 1 && typeof this._rbuf[0] !== 'string' ? this._rbuf[0] : concat(this._rbuf.map((x) => toBytes(x))); if (Buf && !(all instanceof Buf)) all = Buf.from(all);
          if (n !== undefined && n < all.length) { const head = all.slice(0, n); const tail = all.slice(n); this._rbuf = [tail]; this._rlen = tail.length; this._rschedule(); return this._rtext(head); }
          this._rbuf = []; this._rlen = 0; this._rschedule(); return this._rtext(all);
        },
        setEncoding(e) { this._renc = e; this._rdec = new SD(e); return this; },
        unshift(c) { this._rbuf.unshift(c); this._rlen += sizeOf(c, this._rom); },
        [Symbol.asyncIterator]() {
          const q = []; let waiting = null; let done = false; let failure = null; this._reader = true; const self = this;
          const wake = () => { if (waiting) { const w = waiting; waiting = null; w(); } };
          this.on('data', (c) => { q.push(c); wake(); }); this.once('end', () => { done = true; wake(); }); this.once('error', (e) => { failure = e; wake(); }); this.once('close', () => { done = true; wake(); });
          return { async next() { for (;;) { if (q.length) return { value: q.shift(), done: false }; if (failure) throw failure; if (done) return { value: undefined, done: true }; await new Promise((r) => { waiting = r; }); } }, async return() { self.destroy(); return { value: undefined, done: true }; }, [Symbol.asyncIterator]() { return this; } };
        },
      };
      const W = {
        _write(c, e, cb) { cb(err('The _write() method is not implemented', 'ERR_METHOD_NOT_IMPLEMENTED')); },
        write(chunk, e, cb) {
          if (typeof e === 'function') { cb = e; e = undefined; }
          if (this._ending || this.destroyed) { const er = err('write after end', 'ERR_STREAM_WRITE_AFTER_END'); tick(() => { if (cb) cb(er); this.emit('error', er); }); return false; }
          if (!this._wom && typeof chunk === 'string' && this._decodeStrings) { chunk = asBytes(chunk, e); e = 'buffer'; } else if (!this._wom && typeof chunk !== 'string') chunk = Buf && !(chunk instanceof Buf) ? Buf.from(toBytes(chunk)) : chunk;
          this._wq.push({ chunk, e: e || (this._wom ? 'utf8' : 'buffer'), cb }); this._wlen += sizeOf(chunk, this._wom); const room = this._wlen < this.writableHighWaterMark; if (!room) this._needDrain = true; this._wprocess(); return room;
        },
        _wprocess() {
          if (this._writing || this.destroyed) return; const it = this._wq.shift();
          if (!it) { if (this._ending && !this._wfinished && !this._finalizing) this._wfinish(); return; }
          this._writing = true; let called = false;
          const done = (er) => { if (called) return; called = true; this._writing = false; this._wlen -= sizeOf(it.chunk, this._wom); if (er) { if (it.cb) it.cb(er); this.destroy(er); return; } if (it.cb) it.cb(); tick(() => { if (!this._wq.length && this._needDrain && !this._ending) { this._needDrain = false; this.emit('drain'); } this._wprocess(); }); };
          try { this._write(it.chunk, it.e, done); } catch (e) { done(e); }
        },
        end(chunk, e, cb) {
          if (typeof chunk === 'function') { cb = chunk; chunk = undefined; } else if (typeof e === 'function') { cb = e; e = undefined; }
          if (chunk !== undefined && chunk !== null) this.write(chunk, e); if (cb) { if (this._wfinished) tick(cb); else this.once('finish', cb); }
          if (!this._ending) { this._ending = true; this._wprocess(); } return this;
        },
        _wfinish() {
          this._finalizing = true; const fin = () => { this._wfinished = true; this.writable = false; this.emit('prefinish'); this.emit('finish'); this._maybeClose(); };
          if (typeof this._final === 'function') { let called = false; try { this._final((er) => { if (called) return; called = true; if (er) this.destroy(er); else fin(); }); } catch (er) { this.destroy(er); } } else tick(fin);
        },
        cork() {}, uncork() {}, setDefaultEncoding() { return this; },
      };
      const C = {
        _maybeClose() { if (this._closed || !this._autoDestroy) return; const rOk = !this.readable || this._rendEmitted || !this._hasR; const wOk = !this._hasW || this._wfinished; if ((!this._hasR || this._rendEmitted) && (!this._hasW || this._wfinished) && rOk && wOk) this.destroy(); },
        destroy(er) {
          if (this.destroyed) return this; this.destroyed = true; this.readable = false; this.writable = false;
          const fin = (e2) => { const e = er || e2; tick(() => { if (e) this.emit('error', e); this._closed = true; this.emit('close'); }); };
          if (typeof this._destroy === 'function') { try { this._destroy(er || null, fin); } catch (e) { fin(e); } } else fin();
          return this;
        },
        _destroy(er, cb) { cb(er); },
      };
      const install = (proto, src) => { for (const k of Reflect.ownKeys(src)) Object.defineProperty(proto, k, Object.getOwnPropertyDescriptor(src, k)); };

      class Readable extends Stream {
        constructor(o = {}) { super(); initCommon(this, o); initR(this, o); this._hasR = true; this._hasW = false; }
        static from(it, o = {}) {
          if (typeof it === 'string' || (Buf && Buf.isBuffer && Buf.isBuffer(it))) { const r = new Readable({ objectMode: true, ...o, read() { this.push(it); this.push(null); } }); return r; }
          const iter = it[Symbol.asyncIterator] ? it[Symbol.asyncIterator]() : it[Symbol.iterator]();
          return new Readable({ objectMode: true, ...o, read() { Promise.resolve().then(() => iter.next()).then(async (r) => { if (r.done) this.push(null); else { const v = await r.value; if (v === null) this.destroy(err('May not write null values to stream', 'ERR_STREAM_NULL_VALUES', TypeError)); else this.push(v); } }, (e) => this.destroy(e)); } });
        }
      }
      install(Readable.prototype, R); install(Readable.prototype, C);
      class Writable extends Stream { constructor(o = {}) { super(); initCommon(this, o); initW(this, o); this._hasR = false; this._hasW = true; } }
      install(Writable.prototype, W); install(Writable.prototype, C);
      class Duplex extends Readable { constructor(o = {}) { super(o); initW(this, o); this._hasW = true; this.allowHalfOpen = o.allowHalfOpen !== false; } }
      for (const k of ['_write', 'write', '_wprocess', 'end', '_wfinish', 'cork', 'uncork', 'setDefaultEncoding']) Object.defineProperty(Duplex.prototype, k, Object.getOwnPropertyDescriptor(W, k));
      class Transform extends Duplex {
        constructor(o = {}) { super(o); if (typeof o.transform === 'function') this._transform = o.transform; if (typeof o.flush === 'function') this._flush = o.flush; }
        _transform(c, e, cb) { cb(err('The _transform() method is not implemented', 'ERR_METHOD_NOT_IMPLEMENTED')); }
        _write(c, e, cb) { this._transform(c, e, (er, data) => { if (er) return cb(er); if (data !== undefined && data !== null) this.push(data); cb(); }); }
        _final(cb) { const end = (er, data) => { if (er) return cb(er); if (data !== undefined && data !== null) this.push(data); this.push(null); cb(); }; if (typeof this._flush === 'function') this._flush(end); else end(); }
      }
      class PassThrough extends Transform { _transform(c, e, cb) { cb(null, c); } }
      Stream.Stream = Stream; Stream.Readable = Readable; Stream.Writable = Writable; Stream.Duplex = Duplex; Stream.Transform = Transform; Stream.PassThrough = PassThrough;

      const isR = (s) => s && typeof s.on === 'function' && (s._hasR || s.readable === true || typeof s.read === 'function');
      const isW = (s) => s && typeof s.write === 'function' && (s._hasW || s.writable === true);
      function finished(s, o, cb) {
        if (typeof o === 'function') { cb = o; o = {}; } o = o || {}; const needR = o.readable !== false && isR(s) && !(s._hasW === false && false); const needW = o.writable !== false && isW(s);
        let r = !needR || !!s._rendEmitted, w = !needW || !!s._wfinished, done = false; const fin = (e) => { if (done) return; done = true; off(); cb(e); };
        const chk = () => { if (r && w) fin(); }; const onEnd = () => { r = true; chk(); }; const onFin = () => { w = true; chk(); }; const onErr = (e) => fin(e); const onClose = () => { if (!(r && w)) fin(premature()); else fin(); };
        const off = () => { for (const [n, f] of [['end', onEnd], ['finish', onFin], ['error', onErr], ['close', onClose]]) s.removeListener(n, f); };
        s.on('end', onEnd); s.on('finish', onFin); s.on('error', onErr); s.on('close', onClose); if (s._closed) tick(onClose); else chk(); return off;
      }
      function pipeline(...args) {
        const cb = typeof args[args.length - 1] === 'function' ? args.pop() : () => {}; let streams = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
        streams = streams.map((s, i) => (i === 0 && s && !s.on && (s[Symbol.asyncIterator] || s[Symbol.iterator]) ? Readable.from(s) : s));
        if (streams.length < 2) throw err('The "streams" argument must be specified', 'ERR_MISSING_ARGS', TypeError);
        let called = false; const fail = (e) => { if (called) return; called = true; for (const s of streams) { try { s.destroy && s.destroy(); } catch (_) {} } cb(e); };
        for (let i = 0; i < streams.length - 1; i++) { streams[i].on('error', fail); streams[i].pipe(streams[i + 1]); }
        const last = streams[streams.length - 1]; last.on('error', fail); finished(last, (e) => { if (e) fail(e); else if (!called) { called = true; cb(); } });
        return last;
      }
      Stream.finished = finished; Stream.pipeline = pipeline;
      Stream.promises = { pipeline: (...a) => new Promise((ok, no) => pipeline(...a, (e) => (e ? no(e) : ok()))), finished: (s, o) => new Promise((ok, no) => finished(s, o || {}, (e) => (e ? no(e) : ok()))) };
      return Stream;
    });
    def('stream/promises', ({ get }) => get('stream').promises);

    // ── readline ──
    def('readline', ({ get }) => {
      const EE = get('events') || MiniEE; const SD = get('string_decoder').StringDecoder;
      class Interface extends EE {
        constructor(input, output) {
          super(); if (input && !input.on && input.input) { output = input.output; input = input.input; } this.input = input; this.output = output; this.closed = false; this._buf = ''; this._dec = new SD('utf8'); this._prompt = '> '; this._q = null; this._lines = []; this._waiters = [];
          this._onData = (c) => this._feed(this._dec.write(c)); this._onEnd = () => { this._feed(this._dec.end()); if (this._buf.length) this._emitLine(this._buf); this._buf = ''; this.close(); };
          if (input) { input.on('data', this._onData); input.on('end', this._onEnd); }
        }
        _feed(s) { this._buf += s; for (;;) { const m = /\r\n|\n|\r/.exec(this._buf); if (!m || (m[0] === '\r' && m.index === this._buf.length - 1)) break; const line = this._buf.slice(0, m.index); this._buf = this._buf.slice(m.index + m[0].length); this._emitLine(line); } }
        _emitLine(line) { if (this._q) { const q = this._q; this._q = null; q(line); return; } this.emit('line', line); this._lines.push(line); const w = this._waiters.shift(); if (w) w(); }
        setPrompt(p) { this._prompt = String(p); } getPrompt() { return this._prompt; } prompt() { if (this.output && this.output.write) this.output.write(this._prompt); }
        question(q, o, cb) { if (typeof o === 'function') cb = o; if (this.output && this.output.write) this.output.write(String(q)); this._q = cb; }
        write(d) { if (d !== undefined) this._feed(String(d)); } pause() { if (this.input && this.input.pause) this.input.pause(); return this; } resume() { if (this.input && this.input.resume) this.input.resume(); return this; }
        close() { if (this.closed) return; this.closed = true; if (this.input) { this.input.removeListener('data', this._onData); this.input.removeListener('end', this._onEnd); } this.emit('close'); for (const w of this._waiters.splice(0)) w(); }
        [Symbol.asyncIterator]() { const self = this; return { async next() { for (;;) { if (self._lines.length) return { value: self._lines.shift(), done: false }; if (self.closed) return { value: undefined, done: true }; await new Promise((r) => self._waiters.push(r)); } }, async return() { self.close(); return { value: undefined, done: true }; }, [Symbol.asyncIterator]() { return this; } }; }
      }
      return { Interface, createInterface: (i, o) => new Interface(i, o), clearLine: () => true, clearScreenDown: () => true, cursorTo: () => true, moveCursor: () => true };
    });

    // ── zlib (asíncrono, con CompressionStream) ──
    def('zlib', ({ get }) => {
      const Buf = bufOf(get); const S = get('stream'); const FMT = { gzip: 'gzip', gunzip: 'gzip', deflate: 'deflate', inflate: 'deflate', deflateRaw: 'deflate-raw', inflateRaw: 'deflate-raw' };
      const run = async (name, input) => {
        const comp = /^(gzip|deflate|deflateRaw)$/.test(name); let fmt = name === 'unzip' ? null : FMT[name]; const data = toBytes(input);
        if (name === 'unzip') fmt = data[0] === 0x1f && data[1] === 0x8b ? 'gzip' : 'deflate';
        const C = comp ? globalThis.CompressionStream : globalThis.DecompressionStream; if (!C) throw err('CompressionStream no está disponible en este entorno', 'ERR_FEATURE_UNAVAILABLE');
        const cs = new C(fmt); const w = cs.writable.getWriter(); const rd = cs.readable.getReader(); const out = []; const reading = (async () => { for (;;) { const { value, done } = await rd.read(); if (done) break; out.push(value); } })();
        try { await Promise.all([(async () => { await w.write(data); await w.close(); })(), reading]); } catch (e) { throw err(comp ? String(e && e.message) : 'incorrect header check', comp ? 'ERR_ZLIB' : 'Z_DATA_ERROR'); }
        const u = concat(out); return Buf ? Buf.from(u) : u;
      };
      const mod = { constants: { Z_NO_COMPRESSION: 0, Z_BEST_SPEED: 1, Z_BEST_COMPRESSION: 9, Z_DEFAULT_COMPRESSION: -1 } };
      for (const name of ['gzip', 'gunzip', 'deflate', 'inflate', 'deflateRaw', 'inflateRaw', 'unzip']) {
        mod[name] = (buf, o, cb) => { if (typeof o === 'function') cb = o; run(name, buf).then((r) => cb(null, r), (e) => cb(e)); };
        mod[name + 'Sync'] = () => { throw err(`zlib.${name}Sync no está disponible aquí (la jaula es asíncrona); usa zlib.${name}() con callback o promisify`, 'ERR_SYNC_UNSUPPORTED'); };
        const cap = 'create' + name[0].toUpperCase() + name.slice(1);
        mod[cap] = () => { const chunks = []; return new S.Transform({ transform(c, e, cb) { chunks.push(toBytes(c)); cb(); }, flush(cb) { run(name, concat(chunks)).then((r) => cb(null, r), (e) => cb(e)); } }); };
      }
      return mod;
    });

    return mods;
  }

  const api = { create, version: VERSION, modules: ['constants', 'querystring', 'string_decoder', 'timers', 'timers/promises', 'console', 'perf_hooks', 'sys', 'path/posix', 'assert/strict', 'util/types', 'crypto', 'stream', 'stream/promises', 'readline', 'zlib'], _internals: { sha256, sha1, md5, sha512: (d) => ALGOS.sha512.fn(d), sha384: (d) => ALGOS.sha384.fn(d), hmac, toBytes } };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CodeIDENodeShims = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
