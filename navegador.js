/**
 * navegador.js — "Vista completa": muestra un sitio web CON SU DISEÑO (su CSS, imágenes, fuentes y distribución)
 * dentro de tu app, sin ejecutar el JavaScript del sitio. Reemplaza al modo lectura como vista principal;
 * lector.js sigue disponible como respaldo.
 *
 * CÓMO FUNCIONA
 *  1. El servidor descarga el HTML de la página (como lo haría un navegador, con versión móvil por defecto).
 *  2. Lo "desarma" etiqueta por etiqueta: quita TODO el JavaScript del sitio (<script>, on*, javascript:, iframes,
 *     objetos), y reescribe cada imagen, hoja de estilo y fuente para que pase por este servidor con un enlace FIRMADO.
 *  3. Las hojas de estilo se descargan y se meten dentro de la página (con sus @import resueltos), así la página
 *     llega completa en una sola respuesta.
 *  4. Los enlaces del sitio se convierten en enlaces firmados a esta misma vista: el usuario navega sin salir de tu app.
 *
 * SEGURIDAD (varias capas, por si una falla):
 *  - Igual que lector.js: solo se abren enlaces FIRMADOS por este servidor (nada de proxy abierto), con la misma
 *    protección contra SSRF (sin IPs privadas, ni puertos raros, comprobado al conectar y en cada redirección).
 *  - La página se entrega con la cabecera CSP "sandbox": el navegador la trata como un origen aislado, sin acceso a
 *    tu dominio, cookies ni almacenamiento. Los formularios no se pueden enviar.
 *  - CSP "script-src 'nonce-…'": aunque se escapara algún script del sitio, el navegador no lo ejecuta. Solo corre
 *    el pequeño script propio (para avisarle a tu app qué página está abierta y mostrar la barra de carga).
 *  - Las imágenes y fuentes solo pueden venir de este servidor (img-src/font-src): ninguna petición sale directo
 *    del teléfono del usuario hacia el sitio (protege su IP; tu público incluye menores).
 *  - Límites: 3 MB de HTML, 2.5 MB de CSS en total, 6 MB por imagen, 12 s por descarga, 5 redirecciones.
 *  - Modo seguro (BUSQUEDA_SEGURA): se bloquean páginas con palabras prohibidas en el título o dominio, y las que se
 *    declaran a sí mismas "solo adultos" (etiqueta RTA o meta rating=adult).
 *
 * LÍMITES HONESTOS (no se pueden resolver sin un navegador completo en el servidor):
 *  - Sitios que se dibujan 100 % con JavaScript (apps hechas con React/Angular sin renderizado en servidor, Play Store,
 *    YouTube, Instagram…) no muestran contenido: en ese caso se muestra un aviso con el botón "Abrir en el sitio original".
 *  - Menús desplegables, carruseles y pestañas que dependen de JS quedan quietos.
 *  - Los videos no se reproducen dentro de la vista: se muestra su portada con un botón para abrirlos en el sitio.
 *  - Algunos sitios con protección anti-bots (p. ej. Cloudflare en modo estricto) rechazan al servidor.
 *
 * VARIABLES EN RENDER
 *  - NAVEGADOR_SECRETO (recomendada): frase larga al azar. Si no está, usa LECTOR_SECRETO; si tampoco, una al azar
 *    (y los enlaces dejan de valer cada vez que el servidor se reinicia).
 *  - PUBLIC_URL (opcional): p. ej. https://mi-servidor-v2.onrender.com — si no, se toma del propio pedido.
 */
'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const path = require('node:path');
const { validarUrl, lookupSeguro } = require('./lector');

// ───────────────────────── Configuración ─────────────────────────
const LIM = {
  html: 3 * 1024 * 1024,
  hoja: 1024 * 1024,
  cssTotal: 2.5 * 1024 * 1024,
  hojas: 30,
  profundidadImport: 3,
  recurso: 6 * 1024 * 1024,
  ms: 12000,
  msRecurso: 15000,
  redirecciones: 5,
  vigenciaPaginaSeg: 6 * 3600,
  bloqueRecursoSeg: 6 * 3600,     // los recursos se firman por "bloques" de 6 h → la misma URL se repite y el navegador la guarda en caché
  renderSimultaneos: 4,           // plan gratis de Render: 512 MB de RAM; no armar demasiadas páginas a la vez
  cachePaginas: 40,
  cacheBytes: 40 * 1024 * 1024,
  cacheMs: 5 * 60 * 1000,
};
const SECRETO = process.env.NAVEGADOR_SECRETO || process.env.LECTOR_SECRETO || crypto.randomBytes(32).toString('hex');
if (!process.env.NAVEGADOR_SECRETO && !process.env.LECTOR_SECRETO) console.log('[navegador] NAVEGADOR_SECRETO no está puesto: los enlaces dejarán de valer al reiniciar el servidor');

const AGENTES = {
  movil: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  escritorio: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

// ───────────────────────── Firmas ─────────────────────────
// "tipo" separa las firmas de páginas y de recursos: una firma de imagen no sirve para abrir una página.
const hmac = (...partes) => crypto.createHmac('sha256', SECRETO).update(partes.join('|')).digest('hex').slice(0, 32);
function firmaValida(esperada, recibida) {
  if (typeof recibida !== 'string' || recibida.length !== esperada.length) return false;
  return crypto.timingSafeEqual(Buffer.from(esperada), Buffer.from(recibida));
}
const ahoraSeg = () => Math.floor(Date.now() / 1000);
const vigente = (e) => /^\d{9,12}$/.test(String(e)) && Number(e) >= ahoraSeg();

function enlacePagina(url, { origen = '', escritorio = false } = {}) {
  const e = ahoraSeg() + LIM.vigenciaPaginaSeg;
  return origen + '/api/navegar?u=' + encodeURIComponent(url) + '&e=' + e + '&f=' + hmac('p', url, e) + (escritorio ? '&v=d' : '');
}
function enlaceRecurso(url, ref, origen = '') {
  const b = LIM.bloqueRecursoSeg;
  const e = Math.ceil(ahoraSeg() / b) * b + b;   // mismo valor durante todo el bloque → URL estable y cacheable
  return origen + '/api/navegar/recurso?u=' + encodeURIComponent(url) + '&r=' + encodeURIComponent(ref) + '&e=' + e + '&f=' + hmac('r', url, ref, e);
}
const firmaPaginaOk = (q) => typeof q.u === 'string' && vigente(q.e) && firmaValida(hmac('p', q.u, q.e), q.f);
const firmaRecursoOk = (q) => typeof q.u === 'string' && typeof q.r === 'string' && vigente(q.e) && firmaValida(hmac('r', q.u, q.r, q.e), q.f);

// Añade "navegar_api" a los resultados de búsqueda (relativo, tu app lo une con la dirección del servidor)
function agregarEnlacesNavegador(resultados) {
  return (resultados || []).map((r) => {
    if (!r || typeof r.url !== 'string' || !/^https?:\/\//i.test(r.url)) return r;
    return Object.assign({}, r, { navegar_api: enlacePagina(r.url) });
  });
}

// ───────────────────────── Descarga segura (una sola implementación para páginas, CSS e imágenes) ─────────────────────────
// Resuelve con la respuesta abierta (flujo ya descomprimido) después de seguir y validar cada redirección.
function abrirFlujo(urlTexto, opc, saltos = 0) {
  const o = Object.assign({ timeoutMs: LIM.ms, permitirPrivadas: false, cabeceras: {}, aceptar: null }, opc || {});
  return new Promise((resolve, reject) => {
    const v = validarUrl(urlTexto, o.permitirPrivadas);
    if (!v.ok) return reject(new Error(v.motivo));
    const u = v.url;
    const modulo = u.protocol === 'https:' ? https : http;
    let listo = false;
    const fin = (err, r) => { if (listo) return; listo = true; clearTimeout(timer); err ? reject(err) : resolve(r); };
    const req = modulo.request(u, {
      method: 'GET', lookup: o.permitirPrivadas ? undefined : lookupSeguro, agent: false,
      headers: Object.fromEntries(Object.entries(Object.assign({ 'Accept-Encoding': 'gzip, deflate, br', 'Accept-Language': 'es-ES,es;q=0.9,en;q=0.7' }, o.cabeceras)).filter(([, x]) => x !== undefined && x !== null)),
    }, (res) => {
      const s = res.statusCode;
      if ([301, 302, 303, 307, 308].includes(s) && res.headers.location) {
        res.resume();
        if (saltos >= LIM.redirecciones) return fin(new Error('Demasiadas redirecciones'));
        let siguiente;
        try { siguiente = new URL(res.headers.location, u).toString(); } catch (_) { return fin(new Error('Redirección no válida')); }
        clearTimeout(timer); listo = true;
        return abrirFlujo(siguiente, o, saltos + 1).then(resolve, reject);   // cada salto se vuelve a validar
      }
      if (s < 200 || s >= 300) { res.resume(); return fin(new Error('El sitio respondió con error ' + s)); }
      const tipo = String(res.headers['content-type'] || '').toLowerCase();
      if (o.aceptar && !o.aceptar(tipo, u)) { res.resume(); return fin(new Error('TIPO_NO_ACEPTADO:' + (tipo || 'desconocido'))); }
      const enc = String(res.headers['content-encoding'] || '').toLowerCase().trim();
      let flujo = res;
      if (enc === 'gzip' || enc === 'x-gzip') flujo = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') flujo = res.pipe(zlib.createInflate());
      else if (enc === 'br') flujo = res.pipe(zlib.createBrotliDecompress());
      else if (enc && enc !== 'identity') { res.resume(); return fin(new Error('Compresión no soportada')); }
      if (flujo !== res) res.on('error', (e) => flujo.destroy(e));
      clearTimeout(timer);
      // a partir de aquí, el tiempo lo controla quien lee el flujo
      fin(null, { url: u.toString(), tipo, flujo, cerrar: () => { req.destroy(); flujo.destroy(); } });
    });
    const timer = setTimeout(() => { req.destroy(); fin(new Error('El sitio tardó demasiado en responder')); }, o.timeoutMs);
    req.on('error', (e) => fin(new Error(e.message === 'Destino no permitido' ? 'Destino no permitido' : 'No se pudo conectar: ' + e.message)));
    req.end();
  });
}

// Lee todo el cuerpo con límite de tamaño y de tiempo
async function traer(url, opc) {
  const o = Object.assign({ maxBytes: LIM.html, timeoutMs: LIM.ms }, opc || {});
  const inicio = Date.now();
  const r = await abrirFlujo(url, o);
  if (o.soloCabeceras && o.soloCabeceras(r.tipo)) { r.cerrar(); return { url: r.url, tipo: r.tipo, cuerpo: Buffer.alloc(0) }; }
  return new Promise((resolve, reject) => {
    const trozos = []; let total = 0; let listo = false;
    const fin = (err, v) => { if (listo) return; listo = true; clearTimeout(t); err ? (r.cerrar(), reject(err)) : resolve(v); };
    const t = setTimeout(() => fin(new Error('El sitio tardó demasiado en responder')), Math.max(1000, o.timeoutMs - (Date.now() - inicio)));
    r.flujo.on('data', (d) => { total += d.length; if (total > o.maxBytes) return fin(new Error('DEMASIADO_GRANDE')); trozos.push(d); });
    r.flujo.on('end', () => fin(null, { url: r.url, tipo: r.tipo, cuerpo: Buffer.concat(trozos) }));
    r.flujo.on('error', (e) => fin(new Error('No se pudo leer: ' + e.message)));
  });
}

function decodificarTexto(buf, tipo, esHtml) {
  let cs = (String(tipo).match(/charset=["']?([\w-]+)/i) || [])[1];
  if (!cs && esHtml) cs = (buf.subarray(0, 4096).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1];
  if (!cs && !esHtml) cs = (buf.subarray(0, 200).toString('latin1').match(/^@charset\s+["']([\w-]+)["']/i) || [])[1];
  try { return new TextDecoder(cs || 'utf-8').decode(buf); } catch (_) { return buf.toString('utf8'); }
}

// ───────────────────────── Utilidades de texto ─────────────────────────
const decodificarAttr = (v) => String(v).replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|#39);?/gi, (m, e) => {
  const k = e.toLowerCase();
  if (k[0] === '#') { const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' }[k] || m;
});
const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const escHtml = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jsonEnScript = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function resolver(raw, base) {
  const s = String(raw || '').trim().replace(/[\t\n\r]/g, '');
  if (!s) return null;
  try { return new URL(s, base); } catch (_) { return null; }
}

// ───────────────────────── Reescritura de CSS ─────────────────────────
function reescribirUrlsCss(css, base, ctx) {
  return css
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*?))\s*\)/gi, (m, a, b, c) => {
      const raw = (a !== undefined ? a : b !== undefined ? b : c || '').trim();
      if (!raw || raw[0] === '#') return m;                  // referencias internas de SVG (filtros, máscaras)
      if (/^data:/i.test(raw)) return /^data:(image|font|application\/(font|x-font))/i.test(raw) ? m : 'url("")';
      const u = resolver(raw, base);
      if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return 'url("")';
      return 'url("' + ctx.recurso(u.toString()).replace(/"/g, '%22') + '")';
    })
    .replace(/(?:behavior|-moz-binding)\s*:[^;}]*;?/gi, '')   // restos de IE/Firefox antiguo que podían ejecutar código
    .replace(/expression\s*\(/gi, 'x-bloqueado(');
}

async function procesarCss(css, base, ctx, profundidad) {
  css = css.replace(/\u0000/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@charset\s+[^;]+;/gi, '');
  const imports = [];
  css = css.replace(/@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*))\s*\)|"([^"]*)"|'([^']*)')\s*([^;]*);/gi,
    (m, a, b, c, d, e, resto) => { imports.push({ url: (a || b || c || d || e || '').trim(), resto: resto.trim() }); return '\u0000IMP' + (imports.length - 1) + '\u0000'; });
  css = reescribirUrlsCss(css, base, ctx);
  if (!imports.length) return css;
  const contenidos = await Promise.all(imports.map(async (imp) => {
    const u = resolver(imp.url, base);
    if (!u || profundidad >= LIM.profundidadImport) return '';
    let dentro = await descargarHoja(u.toString(), ctx, profundidad + 1);
    if (!dentro) return '';
    // @import url(x) layer(nombre) supports(cond) media → se envuelve en las reglas equivalentes
    let resto = imp.resto;
    const capa = resto.match(/^layer(?:\(([^)]*)\))?/i);
    if (capa) { resto = resto.slice(capa[0].length).trim(); dentro = '@layer' + (capa[1] ? ' ' + capa[1] : '') + '{' + dentro + '}'; }
    const sup = resto.match(/^supports\(((?:[^()]|\([^()]*\))*)\)/i);
    if (sup) { resto = resto.slice(sup[0].length).trim(); dentro = '@supports (' + sup[1] + '){' + dentro + '}'; }
    if (resto) dentro = '@media ' + resto + '{' + dentro + '}';
    return dentro;
  }));
  return css.replace(/\u0000IMP(\d+)\u0000/g, (m, i) => contenidos[Number(i)] || '');
}

async function descargarHoja(url, ctx, profundidad = 0) {
  if (ctx.hojasUsadas >= LIM.hojas || ctx.bytesCss >= LIM.cssTotal) return '';
  ctx.hojasUsadas++;
  try {
    const d = await traer(url, {
      maxBytes: Math.min(LIM.hoja, LIM.cssTotal - ctx.bytesCss), timeoutMs: 8000, permitirPrivadas: ctx.permitirPrivadas,
      cabeceras: { 'User-Agent': ctx.agente, Accept: 'text/css,*/*;q=0.1', Referer: ctx.paginaUrl },
      aceptar: (t) => !/^(text\/html|application\/xhtml|image\/|video\/|audio\/)/.test(t),   // páginas de error HTML no son CSS
    });
    ctx.bytesCss += d.cuerpo.length;
    return await procesarCss(decodificarTexto(d.cuerpo, d.tipo, false), d.url, ctx, profundidad);
  } catch (_) { return ''; }
}

// ───────────────────────── Reescritura de HTML ─────────────────────────
// Analizador propio, tolerante y SIN dependencias: recorre etiqueta por etiqueta respetando comillas en atributos.
// No necesita ser perfecto para ser seguro: la CSP sandbox + nonce es la barrera final.
const VACIAS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const QUITAR_CON_CONTENIDO = new Set(['script', 'object', 'applet', 'frameset', 'frame', 'noembed', 'noframes', 'template', 'portal']);
const QUITAR_SOLO_ETIQUETA = new Set(['base', 'embed', 'param', 'noscript', 'track']);
const TEXTO_CRUDO = new Set(['textarea', 'title', 'xmp']);
const ATTR_PROHIBIDOS = new Set(['srcdoc', 'formaction', 'ping', 'nonce', 'integrity', 'crossorigin', 'target', 'download', 'http-equiv-x', 'autofocus']);
const ATTR_LAZY_SRC = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-url', 'data-hi-res-src'];
const ATTR_LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset'];
const EXT_ARCHIVO = /\.(pdf|zip|rar|7z|gz|tar|apk|ipa|exe|msi|dmg|deb|mp3|mp4|m4a|webm|mov|avi|mkv|wav|ogg|docx?|xlsx?|pptx?|csv|epub)(?:$|[?#])/i;
const VIDEO_EMBED = /^(?:https?:)?\/\/(?:www\.|m\.)?(youtube(?:-nocookie)?\.com|youtu\.be|player\.vimeo\.com|vimeo\.com|dailymotion\.com|geo\.dailymotion\.com)\//i;

function leerAtributos(s, k) {
  const attrs = []; const n = s.length;
  const esp = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';
  while (k < n) {
    while (k < n && (esp(s[k]) || s[k] === '/')) { if (s[k] === '/' && s[k + 1] === '>') return { attrs, fin: k + 2, auto: true }; k++; }
    if (k >= n) break;
    if (s[k] === '>') return { attrs, fin: k + 1 };
    const ini = k;
    k++;   // el primer carácter del nombre puede ser cualquiera (incluso "="), como en el estándar HTML
    while (k < n && !esp(s[k]) && s[k] !== '/' && s[k] !== '>' && s[k] !== '=') k++;
    const nombre = s.slice(ini, k).toLowerCase();
    while (k < n && esp(s[k])) k++;
    let valor = null;
    if (s[k] === '=') {
      k++;
      while (k < n && esp(s[k])) k++;
      if (s[k] === '"' || s[k] === "'") { const q = s[k]; const e = s.indexOf(q, k + 1); valor = s.slice(k + 1, e < 0 ? n : e); k = e < 0 ? n : e + 1; }
      else { const i2 = k; while (k < n && !esp(s[k]) && s[k] !== '>') k++; valor = s.slice(i2, k); }
    }
    attrs.push([nombre, valor]);
  }
  return { attrs, fin: n };
}

function reescribirSrcset(valor, base, ctx) {
  const s = decodificarAttr(valor); const out = []; let i = 0; const n = s.length;
  while (i < n) {
    while (i < n && (/\s/.test(s[i]) || s[i] === ',')) i++;
    if (i >= n) break;
    let j = i; while (j < n && !/\s/.test(s[j])) j++;
    let url = s.slice(i, j); let desc = '';
    if (/,+$/.test(url)) url = url.replace(/,+$/, '');
    else { let k = j; while (k < n && s[k] !== ',') k++; desc = s.slice(j, k).trim(); j = k; }
    i = j;
    const u = resolver(url, base);
    if (u && (u.protocol === 'http:' || u.protocol === 'https:')) out.push(ctx.recurso(u.toString()) + (desc ? ' ' + desc : ''));
  }
  return out.join(', ');
}

const esMarcador = (v) => !v || /^data:/i.test(v) || /(placeholder|blank|spacer|lazy|transparent|loading|1x1|pixel)\.(gif|png|svg|jpg)/i.test(v);

function placeholderMedia(texto, enlace, poster) {
  return '<a class="__nv-media" href="' + escAttr(enlace) + '" target="_blank" rel="noopener noreferrer"' + (poster ? ' style="background-image:url(&quot;' + escAttr(poster) + '&quot;)"' : '') + '>'
    + '<span class="__nv-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14z"/></svg></span>'
    + '<span class="__nv-media-txt">' + escHtml(texto) + '</span></a>';
}

function urlVideo(src) {
  try {
    const u = new URL(src.startsWith('//') ? 'https:' + src : src);
    const id = u.pathname.match(/\/embed\/([\w-]{6,})/);
    if (/youtube|youtu\.be/.test(u.hostname) && id) return { nombre: 'YouTube', url: 'https://www.youtube.com/watch?v=' + id[1] };
    if (/vimeo/.test(u.hostname)) { const v = u.pathname.match(/\/video\/(\d+)/); return { nombre: 'Vimeo', url: v ? 'https://vimeo.com/' + v[1] : u.toString() }; }
    if (/dailymotion/.test(u.hostname)) return { nombre: 'Dailymotion', url: u.toString() };
    return { nombre: 'video', url: u.toString() };
  } catch (_) { return null; }
}

function reescribirHtml(html, ctx) {
  html = html.replace(/\u0000/g, '');
  const out = []; const tareas = []; const n = html.length;
  const meta = { titulo: '', descripcion: '', imagen: '', icono: '', viewport: false, rating: '', scripts: 0, lang: '' };
  let i = 0;
  const finDe = (etq, desde) => {
    const re = new RegExp('</' + etq + '\\s*>', 'ig'); re.lastIndex = desde;
    const m = re.exec(html);
    return m ? { ini: m.index, fin: m.index + m[0].length } : { ini: n, fin: n };
  };
  const recurso = (raw) => { const u = resolver(decodificarAttr(raw), ctx.base); if (!u) return null; if (u.protocol === 'data:') return /^data:image\//i.test(u.href) ? u.href : null; return (u.protocol === 'http:' || u.protocol === 'https:') ? ctx.recurso(u.toString()) : null; };

  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { out.push(html.slice(i)); break; }
    if (lt > i) out.push(html.slice(i, lt));
    if (html.startsWith('<!--', lt)) { const e = html.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const e = html.indexOf('>', lt); const decl = html.slice(lt, e < 0 ? n : e + 1);
      if (/^<!doctype/i.test(decl)) out.push('<!DOCTYPE html>');
      i = e < 0 ? n : e + 1; continue;
    }
    const mt = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt, lt + 80));
    if (!mt) { out.push('&lt;'); i = lt + 1; continue; }
    const cierre = mt[1] === '/'; const etq = mt[2].toLowerCase();
    const { attrs, fin, auto } = leerAtributos(html, lt + mt[0].length);
    i = fin;

    if (cierre) {
      if (!QUITAR_SOLO_ETIQUETA.has(etq) && !VACIAS.has(etq) && !['iframe', 'video', 'audio', 'link'].includes(etq)) out.push('</' + etq + '>');
      continue;
    }
    const A = new Map(attrs.filter(([k]) => /^[a-z_:][a-z0-9_:.-]*$/.test(k)));
    const get = (k) => (A.has(k) && A.get(k) !== null ? A.get(k) : null);

    // ── Etiquetas que se eliminan con todo su contenido ──
    if (QUITAR_CON_CONTENIDO.has(etq)) { if (etq === 'script') meta.scripts++; i = finDe(etq, i).fin; continue; }
    if (etq === 'iframe' || etq === 'video' || etq === 'audio') {
      i = finDe(etq, i).fin;
      if (etq === 'iframe') {
        const src = decodificarAttr(get('src') || get('data-src') || '');
        if (VIDEO_EMBED.test(src)) { const v = urlVideo(src); if (v) out.push(placeholderMedia('Ver ' + (v.nombre === 'video' ? 'video' : 'en ' + v.nombre), v.url)); }
      } else {
        const poster = get('poster') ? recurso(get('poster')) : null;
        out.push(placeholderMedia(etq === 'video' ? 'Ver video en el sitio original' : 'Escuchar en el sitio original', ctx.paginaUrl, poster));
      }
      continue;
    }
    if (etq === 'noscript') {
      // <noscript> que solo trae una imagen = respaldo de "carga perezosa": ya mostramos la imagen original, se quita
      const f = finDe('noscript', i);
      const dentro = html.slice(i, f.ini);
      if (/^\s*(<(img|picture|source|\/picture)\b[^>]*>\s*)+$/i.test(dentro)) i = f.fin;
      continue;   // si no, se muestra su contenido (sin JS, es justo lo que el sitio quería mostrar)
    }
    if (etq === 'base') { const h = get('href'); if (h && !ctx.baseFijada) { const u = resolver(decodificarAttr(h), ctx.base); if (u) { ctx.base = u.toString(); ctx.baseFijada = true; } } continue; }
    if (QUITAR_SOLO_ETIQUETA.has(etq)) continue;

    if (etq === 'style') {
      const f = finDe('style', i); const css = html.slice(i, f.ini); i = f.fin;
      const id = tareas.length; tareas.push(procesarCss(css, ctx.base, ctx, 0));
      out.push('<style' + (get('media') ? ' media="' + escAttr(get('media')) + '"' : '') + '>\u0000T' + id + '\u0000</style>');
      continue;
    }
    if (etq === 'link') {
      const rel = String(get('rel') || '').toLowerCase().split(/\s+/);
      const href = get('href');
      if (rel.includes('stylesheet') && !rel.includes('alternate') && href) {
        const u = resolver(decodificarAttr(href), ctx.base);
        if (u && (u.protocol === 'http:' || u.protocol === 'https:')) {
          const id = tareas.length; tareas.push(descargarHoja(u.toString(), ctx));
          out.push('<style' + (get('media') ? ' media="' + escAttr(get('media')) + '"' : '') + '>\u0000T' + id + '\u0000</style>');
        }
      } else if ((rel.includes('icon') || rel.includes('apple-touch-icon')) && href && !meta.icono) {
        const u = resolver(decodificarAttr(href), ctx.base); if (u && /^https?:$/.test(u.protocol)) meta.icono = u.toString();
      }
      continue;
    }
    if (etq === 'meta') {
      const he = String(get('http-equiv') || '').toLowerCase();
      if (he) continue;                                  // refresh, CSP del sitio, set-cookie… nada de eso aplica aquí
      if (A.has('charset')) continue;                    // se pone uno propio (todo sale en UTF-8)
      const nombre = String(get('name') || get('property') || '').toLowerCase();
      const contenido = decodificarAttr(get('content') || '');
      if (nombre === 'viewport') meta.viewport = true;
      if (nombre === 'og:title' && !meta.titulo) meta.titulo = contenido.trim();
      if ((nombre === 'og:description' || nombre === 'description') && !meta.descripcion) meta.descripcion = contenido.trim().slice(0, 300);
      if (nombre === 'og:image' && !meta.imagen) { const u = resolver(contenido, ctx.base); if (u && /^https?:$/.test(u.protocol)) meta.imagen = u.toString(); }
      if (nombre === 'rating' || nombre === 'rta') meta.rating += ' ' + contenido.toLowerCase();
      if (/^(twitter|og|fb|al|apple-itunes|google-site)/.test(nombre)) continue;   // se quitan metadatos que no sirven para pintar
    }
    if (TEXTO_CRUDO.has(etq)) {
      const f = finDe(etq, i); const texto = html.slice(i, f.ini); i = f.fin;
      if (etq === 'title') { const t = decodificarAttr(texto.replace(/\s+/g, ' ').trim()); if (!meta.tituloDoc) meta.tituloDoc = t; out.push('<title>' + escHtml(t) + '</title>'); }
      else out.push(abrirEtiqueta(etq, limpiarAttrs(etq, A, ctx, recurso, meta)) + texto.replace(/<\//g, '&lt;/') + '</' + etq + '>');
      continue;
    }
    if (etq === 'html' && get('lang')) meta.lang = get('lang');
    out.push(abrirEtiqueta(etq, limpiarAttrs(etq, A, ctx, recurso, meta), auto));   // "/>" se conserva: en SVG cierra la etiqueta
    if (etq === 'head') out.push('\u0000CABEZA\u0000');
  }
  return { partes: out, tareas, meta };
}

const abrirEtiqueta = (etq, attrs, auto) => '<' + etq + attrs.map(([k, v]) => (v === null ? ' ' + k : ' ' + k + '="' + v + '"')).join('') + (auto ? ' />' : '>');

// Devuelve [[nombre, valorYaEscapado|null], …]
function limpiarAttrs(etq, A, ctx, recurso, meta) {
  const res = [];
  const raw = (k) => (A.has(k) && A.get(k) !== null ? A.get(k) : null);
  // Carga perezosa: si la imagen real está en data-src, se pasa a src (sin JS, nadie más lo haría)
  if (etq === 'img' || etq === 'source') {
    if (esMarcador(raw('src'))) for (const k of ATTR_LAZY_SRC) if (raw(k)) { A.set('src', raw(k)); break; }
    if (!raw('srcset')) for (const k of ATTR_LAZY_SRCSET) if (raw(k)) { A.set('srcset', raw(k)); break; }
  }
  for (const [k, v] of A) {
    if (k.startsWith('on') || ATTR_PROHIBIDOS.has(k)) continue;
    if (ATTR_LAZY_SRC.includes(k) || ATTR_LAZY_SRCSET.includes(k)) continue;
    if (v === null) { res.push([k, null]); continue; }
    const dv = decodificarAttr(v);
    if (k === 'style') { res.push([k, escAttr(reescribirUrlsCss(dv, ctx.base, ctx))]); continue; }
    if (k === 'srcset' || k === 'imagesrcset') { const s = reescribirSrcset(v, ctx.base, ctx); if (s) res.push([k, escAttr(s)]); continue; }
    if (k === 'href' || k === 'xlink:href') {
      if (etq === 'a' || etq === 'area') { const h = enlaceNavegable(dv, ctx); if (h) { res.push(['href', escAttr(h.href)]); if (h.original) res.push(['data-nv-original', escAttr(h.original)]); if (h.externo) { res.push(['target', '_blank']); res.push(['rel', 'noopener noreferrer']); } } continue; }
      if (etq === 'image' || etq === 'feimage') { const r = recurso(v); if (r) res.push([k, escAttr(r)]); continue; }
      if (etq === 'use') { if (dv.trim().startsWith('#')) res.push([k, escAttr(dv)]); continue; }
      continue;   // otros href (link ya tratado arriba) no se necesitan
    }
    if (k === 'src') {
      if (['img', 'source', 'input'].includes(etq)) { const r = recurso(v); if (r) res.push([k, escAttr(r)]); }
      continue;
    }
    if (k === 'background' || k === 'poster') { const r = recurso(v); if (r) res.push([k, escAttr(r)]); continue; }
    if (k === 'action' || k === 'cite' || k === 'longdesc' || k === 'manifest' || k === 'codebase' || k === 'data') continue;
    if (k === 'rel' && (etq === 'a' || etq === 'area')) continue;
    res.push([k, v.replace(/"/g, '&quot;').replace(/</g, '&lt;')]);
  }
  if (etq === 'img' && !A.has('loading')) res.push(['loading', 'lazy']);
  if (etq === 'img' && !A.has('decoding')) res.push(['decoding', 'async']);
  return res;
}

function enlaceNavegable(dv, ctx) {
  const s = dv.trim();
  if (!s) return null;
  if (s[0] === '#') return { href: s };
  if (/^(mailto|tel|sms):/i.test(s)) return { href: s, externo: true };
  const u = resolver(s, ctx.base);
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null;
  const sinHash = (x) => x.toString().split('#')[0];
  if (u.hash && sinHash(u) === sinHash(ctx.paginaUrl)) return { href: u.hash };   // ancla en la misma página: no recargar
  if (EXT_ARCHIVO.test(u.pathname)) return { href: u.toString(), externo: true, original: u.toString() };   // archivos: se abren fuera
  return { href: ctx.pagina(u.toString()), original: u.toString() };
}

// ───────────────────────── Diseño de lo que se inyecta ─────────────────────────
const CSS_INYECTADO = `
img.lazy,img.lazyload,img.lazyloading,img[data-src],img[data-lazy-src],.lazyload,.lazy{opacity:1!important}
html,body{visibility:visible!important;opacity:1!important}
#__nv-barra{position:fixed;top:0;left:0;height:3px;width:0;z-index:2147483647;pointer-events:none;
  background:linear-gradient(90deg,#7c5cff,#22d3ee);box-shadow:0 0 10px rgba(124,92,255,.7);opacity:0;
  transition:width 2.5s cubic-bezier(.1,.7,.2,1),opacity .25s ease}
.__nv-media{position:relative;display:flex!important;align-items:center;justify-content:center;gap:10px;flex-direction:column;
  width:100%;max-width:100%;aspect-ratio:16/9;min-height:120px;margin:12px 0;border-radius:14px;overflow:hidden;
  background:#0f1020 center/cover no-repeat;color:#fff!important;text-decoration:none!important;
  font:600 15px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.25)}
.__nv-media::before{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(10,10,25,.15),rgba(10,10,25,.75))}
.__nv-play{position:relative;display:grid;place-items:center;width:58px;height:58px;border-radius:50%;
  background:linear-gradient(135deg,#7c5cff,#22d3ee);box-shadow:0 6px 24px rgba(124,92,255,.55);transition:transform .2s ease}
.__nv-media:hover .__nv-play,.__nv-media:focus-visible .__nv-play{transform:scale(1.08)}
.__nv-media-txt{position:relative;padding:0 16px;text-align:center;text-shadow:0 1px 6px rgba(0,0,0,.6)}`;

const SCRIPT_INYECTADO = `(function(){var M=__NV_META__,P=window.parent,d=document;
function e(t,x){try{if(P&&P!==window)P.postMessage(Object.assign({fuente:"mi-navegador",tipo:t},x||{}),"*")}catch(_){}}
e("cargada",M);var b=d.getElementById("__nv-barra");
d.addEventListener("click",function(v){var a=v.target&&v.target.closest&&v.target.closest("a[href]");
if(!a||v.defaultPrevented||v.button!==0||v.metaKey||v.ctrlKey||v.shiftKey)return;var h=a.getAttribute("href")||"";
if(h.charAt(0)==="#"||a.target==="_blank")return;if(b){b.style.opacity="1";b.style.width="85%"}
e("navegando",{destino:a.getAttribute("data-nv-original")||null})},true);
addEventListener("pageshow",function(){if(b){b.style.opacity="0";b.style.width="0"}});
var s=d.getElementById("__nv-volver");if(s)s.addEventListener("click",function(){history.length>1?history.back():e("volver")});})();`;

// ───────────────────────── Armar una página ─────────────────────────
let _seg;
function seguridad() {
  if (_seg === undefined) { try { const b = require('./buscar-web'); _seg = { activa: b.busquedaSegura, bloqueado: b.terminoBloqueado }; } catch (_) { _seg = null; } }
  return _seg;
}
const ETIQUETA_ADULTOS = /rta-5042-1996-1400-1577-rta|\badult\b|\bmature\b|\brestricted\b/;

const cache = new Map(); let cacheBytes = 0;
function cacheGuardar(clave, valor) {
  const tam = valor.html ? valor.html.length * 2 : 1000;
  if (tam > LIM.cacheBytes / 4) return;
  if (cache.has(clave)) { cacheBytes -= cache.get(clave).tam; cache.delete(clave); }
  while (cache.size >= LIM.cachePaginas || cacheBytes + tam > LIM.cacheBytes) { const [k, v] = cache.entries().next().value; cache.delete(k); cacheBytes -= v.tam; }
  cache.set(clave, { t: Date.now(), tam, valor }); cacheBytes += tam;
}
function cacheLeer(clave) {
  const c = cache.get(clave);
  if (!c) return null;
  if (Date.now() - c.t > LIM.cacheMs) { cache.delete(clave); cacheBytes -= c.tam; return null; }
  cache.delete(clave); cache.set(clave, c);   // LRU: lo usado sube al final
  return c.valor;
}

// Semáforo sencillo: como mucho N páginas armándose a la vez (protege la RAM del plan gratis)
let enCurso = 0; const espera = [];
async function turno(fn) {
  if (enCurso >= LIM.renderSimultaneos) await new Promise((r) => espera.push(r));
  enCurso++;
  try { return await fn(); } finally { enCurso--; const sig = espera.shift(); if (sig) sig(); }
}

const APPS_JS = /(^|\.)(chatgpt\.com|openai\.com|claude\.ai|x\.com|twitter\.com|instagram\.com|facebook\.com|tiktok\.com|roblox\.com|netflix\.com|spotify\.com|discord\.com|whatsapp\.com|mail\.google\.com|docs\.google\.com|drive\.google\.com|maps\.google\.com|canva\.com|figma\.com|notion\.so|twitch\.tv|reddit\.com|linkedin\.com|pinterest\.com|snapchat\.com|youtube\.com)$/i;
const textoVisible = (html) => html.replace(/<style\b[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[#\w]+;/g, ' ').replace(/\s+/g, ' ').trim().length;

/**
 * Devuelve { exito, tipo:'pagina'|'imagen'|'aviso', html (con marcadores __NV_NONCE__ y __NV_VISTA__), meta… }
 * opc: { origen, escritorio, permitirPrivadas }
 */
async function armarPagina(urlTexto, opc) {
  const o = Object.assign({ origen: '', escritorio: false, permitirPrivadas: false }, opc || {});
  const v = validarUrl(urlTexto, o.permitirPrivadas);
  if (!v.ok) return { exito: false, error: v.motivo, url_original: urlTexto };
  const clave = (o.escritorio ? 'd|' : 'm|') + o.origen + '|' + v.url.toString();
  const c = cacheLeer(clave);
  if (c) return Object.assign({}, c, { deCache: true });

  return turno(async () => {
    const agente = o.escritorio ? AGENTES.escritorio : AGENTES.movil;
    let d;
    try {
      d = await traer(v.url.toString(), {
        maxBytes: LIM.html, permitirPrivadas: o.permitirPrivadas,
        cabeceras: { 'User-Agent': agente, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8', 'Upgrade-Insecure-Requests': '1' },
        aceptar: (t) => /^(text\/html|application\/xhtml\+xml)/.test(t) || /^image\//.test(t) || t === '',
        soloCabeceras: (t) => /^image\//.test(t),   // una imagen no se descarga aquí: el visor la pide por /recurso
      });
    } catch (e) {
      const m = String(e.message);
      if (m.startsWith('TIPO_NO_ACEPTADO')) return { exito: false, tipo: 'archivo', error: 'Esto no es una página web (es un archivo). Ábrelo en el sitio original.', url_original: v.url.toString() };
      if (m === 'DEMASIADO_GRANDE') return { exito: false, error: 'La página es demasiado grande para mostrarla aquí.', url_original: v.url.toString() };
      return { exito: false, error: m, url_original: v.url.toString() };
    }
    const final = new URL(d.url);
    const dominio = final.hostname.replace(/^www\./, '');
    const seg = seguridad();
    const bloqueada = (texto) => seg && seg.activa() && seg.bloqueado(texto);
    if (bloqueada(final.hostname.replace(/[.-]/g, ' '))) return { exito: true, tipo: 'aviso', modo_seguro: true, error: 'Esta página no está permitida en el modo seguro.', url_original: d.url, dominio };

    // Si la dirección es una imagen, se muestra en un visor limpio
    if (/^image\//.test(d.tipo)) {
      const r = { exito: true, tipo: 'imagen', titulo: path.basename(final.pathname) || dominio, dominio, url_original: d.url,
        html: paginaImagen(enlaceRecurso(d.url, final.origin, o.origen), dominio) };
      cacheGuardar(clave, r); return r;
    }

    const ctx = {
      base: d.url, paginaUrl: d.url, agente, permitirPrivadas: o.permitirPrivadas, hojasUsadas: 0, bytesCss: 0,
      recurso: (u) => enlaceRecurso(u, final.origin, o.origen),
      pagina: (u) => enlacePagina(u, { origen: o.origen, escritorio: o.escritorio }),
    };
    const { partes, tareas, meta } = reescribirHtml(decodificarTexto(d.cuerpo, d.tipo, true), ctx);
    const titulo = (meta.tituloDoc || meta.titulo || dominio).slice(0, 200);
    if (bloqueada(titulo + ' ' + final.hostname.replace(/[.-]/g, ' ')) || (seg && seg.activa() && ETIQUETA_ADULTOS.test(meta.rating))) {
      return { exito: true, tipo: 'aviso', modo_seguro: true, error: 'Esta página no está permitida en el modo seguro.', url_original: d.url, dominio };
    }
    const css = await Promise.all(tareas);
    let html = partes.join('').replace(/\u0000T(\d+)\u0000/g, (m, k) => (css[Number(k)] || '').replace(/<\/style/gi, '<\\/style'));

    // Apps que se arman con JavaScript: sin ejecutarlo se ven rotas (texto encimado, sin diseño). Mejor avisar con claridad.
    const texto = textoVisible(html);
    const esApp = APPS_JS.test(final.hostname.replace(/^www\./, '')) || (meta.scripts >= 10 && texto < 600);
    if (meta.scripts > 0 && (texto < 200 || esApp)) {
      return { exito: false, tipo: 'requiere_js', titulo, dominio, url_original: d.url,
        error: 'Este sitio es una aplicación que se dibuja con JavaScript, por eso no se puede mostrar en la vista completa.' };
    }

    const cabeza = '<meta charset="utf-8">' + (meta.viewport ? '' : '<meta name="viewport" content="width=device-width,initial-scale=1">')
      + '<meta name="referrer" content="no-referrer"><style id="__nv-estilos">' + CSS_INYECTADO + '</style>';
    if (html.includes('\u0000CABEZA\u0000')) html = html.replace('\u0000CABEZA\u0000', () => cabeza);
    else html = '<!DOCTYPE html><head>' + cabeza + '</head>' + html.replace(/^<!DOCTYPE html>/i, '');
    const metaCliente = { url_original: d.url, titulo, dominio, vista_url: '__NV_VISTA__', escritorio: o.escritorio };
    const cola = '<div id="__nv-barra" aria-hidden="true"></div><script nonce="__NV_NONCE__">'
      + SCRIPT_INYECTADO.replace('__NV_META__', () => jsonEnScript(metaCliente)) + '</script>';
    const finBody = html.lastIndexOf('</body>');   // el analizador escribe todas las etiquetas de cierre en minúsculas
    html = finBody >= 0 ? html.slice(0, finBody) + cola + html.slice(finBody) : html + cola;

    const r = {
      exito: true, tipo: 'pagina', titulo, dominio, url_original: d.url, descripcion: meta.descripcion || '',
      icono: meta.icono ? enlaceRecurso(meta.icono, final.origin, o.origen) : enlaceRecurso(final.origin + '/favicon.ico', final.origin, o.origen),
      imagen: meta.imagen ? enlaceRecurso(meta.imagen, final.origin, o.origen) : null,
      idioma: meta.lang || null, html,
      atribucion: 'Contenido y diseño de ' + dominio + ' · vista sin JavaScript',
    };
    cacheGuardar(clave, r);
    return r;
  });
}

// ───────────────────────── Páginas propias (avisos y visor de imágenes) ─────────────────────────
const ESTILO_PROPIO = `:root{--bg:#f6f7fb;--card:#fff;--txt:#14152a;--sub:#5d6178;--borde:rgba(20,21,42,.08);--acento1:#7c5cff;--acento2:#22d3ee}
@media (prefers-color-scheme:dark){:root{--bg:#0b0c18;--card:#151629;--txt:#eef0ff;--sub:#9aa0c3;--borde:rgba(255,255,255,.08)}}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{background:var(--bg);color:var(--txt);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:grid;place-items:center;padding:24px 16px}
.c{width:100%;max-width:440px;background:var(--card);border:1px solid var(--borde);border-radius:22px;padding:32px 26px;text-align:center;
box-shadow:0 20px 60px rgba(20,21,42,.10);animation:in .45s cubic-bezier(.2,.8,.2,1)}
@keyframes in{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}
.i{width:64px;height:64px;margin:0 auto 18px;border-radius:18px;display:grid;place-items:center;color:#fff;
background:linear-gradient(135deg,var(--acento1),var(--acento2));box-shadow:0 10px 30px rgba(124,92,255,.35)}
h1{font-size:20px;margin:0 0 8px;letter-spacing:-.01em}p{margin:0 0 22px;color:var(--sub);font-size:15px}
.d{font-size:13px;color:var(--sub);margin:-12px 0 22px;word-break:break-all}
.b{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
a.btn,button.btn{appearance:none;border:0;cursor:pointer;display:inline-flex;align-items:center;gap:8px;padding:12px 18px;border-radius:12px;
font:600 15px system-ui,-apple-system,sans-serif;text-decoration:none;transition:transform .15s ease,box-shadow .2s ease}
.p{color:#fff;background:linear-gradient(135deg,var(--acento1),var(--acento2));box-shadow:0 8px 22px rgba(124,92,255,.35)}
.s{color:var(--txt);background:transparent;border:1px solid var(--borde)!important}
.btn:active{transform:scale(.97)}`;
const ICONOS = {
  alerta: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>',
  escudo: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  codigo: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/></svg>',
  archivo: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
};
const EXTERNO = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>';

function paginaAviso({ titulo, mensaje, urlOriginal, icono = 'alerta', permitirAbrir = true, meta = {} }) {
  let dom = ''; try { dom = new URL(urlOriginal).hostname.replace(/^www\./, ''); } catch (_) {}
  return '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="referrer" content="no-referrer"><title>' + escHtml(titulo) + '</title><style>' + ESTILO_PROPIO + '</style></head><body>'
    + '<main class="c" role="alert"><div class="i">' + (ICONOS[icono] || ICONOS.alerta) + '</div><h1>' + escHtml(titulo) + '</h1>'
    + '<p>' + escHtml(mensaje) + '</p>' + (dom ? '<div class="d">' + escHtml(dom) + '</div>' : '') + '<div class="b">'
    + '<button class="btn s" id="__nv-volver" type="button">Volver</button>'
    + (permitirAbrir && urlOriginal && /^https?:/i.test(urlOriginal) ? '<a class="btn p" href="' + escAttr(urlOriginal) + '" target="_blank" rel="noopener noreferrer">Abrir en el sitio original ' + EXTERNO + '</a>' : '')
    + '</div></main><script nonce="__NV_NONCE__">' + SCRIPT_INYECTADO.replace('__NV_META__', () => jsonEnScript(Object.assign({ vista_url: '__NV_VISTA__', aviso: true }, meta))) + '</script></body></html>';
}

function paginaImagen(src, dominio) {
  return '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="referrer" content="no-referrer"><title>' + escHtml(dominio) + '</title><style>html,body{margin:0;height:100%;background:#0b0c18}'
    + 'body{display:grid;place-items:center}img{max-width:100%;max-height:100vh;object-fit:contain;animation:f .35s ease}@keyframes f{from{opacity:0}}</style></head>'
    + '<body><img src="' + escAttr(src) + '" alt=""><script nonce="__NV_NONCE__">' + SCRIPT_INYECTADO.replace('__NV_META__', () => jsonEnScript({ vista_url: '__NV_VISTA__', dominio })) + '</script></body></html>';
}

// ───────────────────────── Respuestas HTTP ─────────────────────────
function origenDe(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  return req.protocol + '://' + req.get('host');
}

function enviarHtml(req, res, estado, html) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const origen = origenDe(req);
  const vista = origen + req.originalUrl;
  res.status(estado);
  res.set({
    'Content-Type': 'text/html; charset=utf-8',
    // sandbox SIN allow-same-origin: la página vive en un origen aislado (no toca tu dominio, cookies ni almacenamiento)
    // sandbox SIN allow-forms: los formularios del sitio no se pueden enviar
    'Content-Security-Policy': [
      'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox',
      "default-src 'none'", "script-src 'nonce-" + nonce + "'", "style-src 'unsafe-inline'",
      'img-src ' + origen + ' data:', 'font-src ' + origen + ' data:', "connect-src 'none'", "media-src 'none'",
      "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
    ].join('; '),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  res.send(html.replace(/__NV_NONCE__/g, nonce).replace(/__NV_VISTA__/g, () => vista.replace(/"/g, '%22').replace(/</g, '%3C').replace(/\\/g, '%5C')));
}

function responderResultado(req, res, r) {
  if (r.exito && (r.tipo === 'pagina' || r.tipo === 'imagen')) return enviarHtml(req, res, 200, r.html);
  const meta = { url_original: r.url_original, titulo: r.titulo || r.dominio || '', dominio: r.dominio || '' };
  if (r.modo_seguro) return enviarHtml(req, res, 451, paginaAviso({ titulo: 'Página bloqueada', mensaje: r.error, urlOriginal: r.url_original, icono: 'escudo', permitirAbrir: false, meta }));
  if (r.tipo === 'requiere_js') return enviarHtml(req, res, 200, paginaAviso({ titulo: 'Este sitio necesita su propia app', mensaje: r.error, urlOriginal: r.url_original, icono: 'codigo', meta }));
  if (r.tipo === 'archivo') return enviarHtml(req, res, 200, paginaAviso({ titulo: 'Es un archivo', mensaje: r.error, urlOriginal: r.url_original, icono: 'archivo', meta }));
  return enviarHtml(req, res, 502, paginaAviso({ titulo: 'No se pudo abrir la página', mensaje: r.error || 'Error desconocido', urlOriginal: r.url_original, meta }));
}

// Tipos de recurso permitidos (imágenes y fuentes). Si el servidor dice "octet-stream", se decide por la extensión.
const MIME_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml',
  ico: 'image/x-icon', bmp: 'image/bmp', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject' };
const extDe = (u) => (u.pathname.match(/\.([a-z0-9]{2,5})$/i) || [])[1];
function tipoRecurso(tipo, u) {
  const t = tipo.split(';')[0].trim();
  if (/^image\//.test(t) || /^font\//.test(t) || /^application\/(x-)?font/.test(t) || t === 'application/vnd.ms-fontobject') return t;
  if (t === '' || t === 'application/octet-stream' || t === 'binary/octet-stream' || t === 'text/plain') { const e = extDe(u); return e && MIME_EXT[e.toLowerCase()] ? MIME_EXT[e.toLowerCase()] : null; }
  return null;
}

async function servirRecurso(req, res, permitirPrivadas) {
  const q = req.query;
  if (!firmaRecursoOk(q)) return res.status(403).type('text/plain').send('Enlace no válido o vencido');
  let r;
  try {
    r = await abrirFlujo(q.u, {
      permitirPrivadas, timeoutMs: LIM.msRecurso,
      cabeceras: { 'User-Agent': AGENTES.movil, Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,font/*,*/*;q=0.8', Referer: /^https?:\/\//.test(q.r) ? q.r + '/' : undefined },
      aceptar: (t, u) => tipoRecurso(t, u) !== null,
    });
  } catch (e) {
    return res.status(String(e.message).startsWith('TIPO_NO_ACEPTADO') ? 415 : 502).type('text/plain').send('No disponible');
  }
  const tipo = tipoRecurso(r.tipo, new URL(r.url));
  res.status(200).set({
    'Content-Type': tipo,
    'Cache-Control': 'public, max-age=21600, immutable',
    'Access-Control-Allow-Origin': '*',               // las fuentes las pide una página en origen aislado: necesitan CORS
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",   // un SVG abierto directo no puede ejecutar nada
  });
  let total = 0;
  const corte = setTimeout(() => { r.cerrar(); res.destroy(); }, LIM.msRecurso);
  r.flujo.on('data', (d) => { total += d.length; if (total > LIM.recurso) { r.cerrar(); res.destroy(); } });
  r.flujo.on('error', () => { clearTimeout(corte); res.destroy(); });
  r.flujo.on('end', () => clearTimeout(corte));
  res.on('close', () => { clearTimeout(corte); r.cerrar(); });
  r.flujo.pipe(res);
}

// Interpreta lo que el usuario escribe en la barra: dirección o búsqueda
function interpretarEntrada(texto) {
  const s = String(texto || '').trim().slice(0, 2000);
  if (!s) return { tipo: 'vacio' };
  if (/^https?:\/\//i.test(s)) return { tipo: 'url', url: s };
  if (!/\s/.test(s) && /^[\w.-]+\.[a-z]{2,24}(:\d+)?([/?#].*)?$/i.test(s)) return { tipo: 'url', url: 'https://' + s };
  return { tipo: 'busqueda', termino: s };
}

// ───────────────────────── Rutas ─────────────────────────
/**
 * GET /api/navegar?u&e&f[&v=d]        → la página con su diseño (HTML aislado). Ponla en un <iframe> o WebView.
 * GET /api/navegar/abrir?url=…[&escritorio=1] → JSON { tipo:'pagina', vista_url, titulo, dominio, icono… } o { tipo:'busqueda', termino }
 * GET /api/navegar/recurso?u&r&e&f    → imágenes y fuentes (solo firmadas)
 */
function attachNavegador(app, { rateLimit, verificarAppKey, permitirPrivadas = false } = {}) {
  const lim = (max, ventanaMin, msg) => rateLimit({ windowMs: ventanaMin * 60 * 1000, max, standardHeaders: true, legacyHeaders: false, message: { exito: false, error: msg } });
  const limPaginas = lim(120, 10, 'Demasiadas páginas abiertas, espera unos minutos');
  const limAbrir = lim(60, 10, 'Demasiadas direcciones abiertas, espera unos minutos');
  const limRecursos = lim(4000, 10, 'Demasiadas imágenes, espera unos minutos');
  const clave = typeof verificarAppKey === 'function' ? verificarAppKey : (req, res, next) => next();

  // Interfaz lista para usar (y de referencia para tu app): /navegador  →  public/navegador.html
  app.get('/navegador', (req, res) => res.sendFile(path.join(__dirname, 'public', 'navegador.html')));

  app.get('/api/navegar/recurso', limRecursos, (req, res) => {
    servirRecurso(req, res, permitirPrivadas).catch(() => { if (!res.headersSent) res.status(500).end(); else res.destroy(); });
  });

  app.get('/api/navegar/abrir', clave, limAbrir, async (req, res) => {
    try {
      const ent = interpretarEntrada(req.query.url || req.query.q);
      if (ent.tipo === 'vacio') return res.status(400).json({ exito: false, error: 'Falta el parámetro ?url=' });
      if (ent.tipo === 'busqueda') return res.json({ exito: true, tipo: 'busqueda', termino: ent.termino, buscar_api: '/api/buscar-web?q=' + encodeURIComponent(ent.termino) });
      const seg = seguridad();
      if (seg && seg.activa() && seg.bloqueado(ent.url.replace(/[^a-z0-9]+/gi, ' '))) return res.json({ exito: true, tipo: 'bloqueada', modo_seguro: true, aviso: 'Esta página no está permitida en el modo seguro.' });
      const v = validarUrl(ent.url, permitirPrivadas);
      if (!v.ok) return res.status(400).json({ exito: false, error: v.motivo });
      const escritorio = req.query.escritorio === '1';
      const origen = origenDe(req);
      const r = await armarPagina(v.url.toString(), { origen, escritorio, permitirPrivadas });
      const urlFinal = r.url_original || v.url.toString();
      // Siempre se devuelve vista_url: aunque falle, la vista muestra un aviso bonito con el botón "Abrir en el sitio original"
      res.json({
        exito: !!r.exito, tipo: r.tipo || 'error', error: r.exito ? undefined : r.error, modo_seguro: r.modo_seguro || undefined,
        vista_url: enlacePagina(v.url.toString(), { origen, escritorio }),
        url_original: urlFinal, titulo: r.titulo || r.dominio || '', dominio: r.dominio || '', icono: r.icono || null,
        descripcion: r.descripcion || '', imagen: r.imagen || null, idioma: r.idioma || null, deCache: !!r.deCache,
      });
    } catch (e) {
      console.error('[navegador] abrir: ' + e.message);
      res.status(500).json({ exito: false, error: 'Error interno del navegador' });
    }
  });

  app.get('/api/navegar', limPaginas, async (req, res) => {
    if (!firmaPaginaOk(req.query)) {
      return enviarHtml(req, res, 403, paginaAviso({ titulo: 'Enlace vencido', mensaje: 'Este enlace ya no es válido. Vuelve a abrir la página desde la barra de direcciones o la búsqueda.', urlOriginal: null }));
    }
    try {
      const r = await armarPagina(req.query.u, { origen: origenDe(req), escritorio: req.query.v === 'd', permitirPrivadas });
      responderResultado(req, res, r);
    } catch (e) {
      console.error('[navegador] ' + e.message);
      enviarHtml(req, res, 500, paginaAviso({ titulo: 'Algo salió mal', mensaje: 'No se pudo preparar esta página.', urlOriginal: req.query.u }));
    }
  });
}

module.exports = {
  attachNavegador, agregarEnlacesNavegador, enlacePagina, enlaceRecurso, armarPagina, interpretarEntrada,
  // exportados para pruebas
  reescribirHtml, procesarCss, reescribirUrlsCss, reescribirSrcset, leerAtributos, firmaPaginaOk, firmaRecursoOk, tipoRecurso, LIM,
};
