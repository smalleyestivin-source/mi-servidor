/**
 * CodeIDE · Worker de la Comunidad
 * Guarda y sirve los conectores que publican los usuarios. Siempre despierto (Cloudflare), gratis.
 *
 * Datos:   D1 (binding DB)            Archivos pesados: R2 (binding FILES, opcional)
 * Secretos: ADMIN_KEY (panel de administrador), SUPABASE_JWT_SECRET (verifica quién publica), SALT (opcional)
 *
 * Rutas (compatibles con la app):
 *   GET    /conectores               lista LIVIANA (sin el contenido pesado)
 *   GET    /conectores/:id           conector completo
 *   POST   /conectores               publicar            (sesión)
 *   PUT    /conectores/:id           actualizar          (sesión, solo el autor)
 *   DELETE /conectores/:id           quitar              (sesión, autor)
 *   POST   /conectores/:id/uso       cuenta una descarga (1 por persona y día)
 *   GET    /conectores/:id/resenas   reseñas
 *   POST   /conectores/:id/resenas   dejar reseña        (1 por persona; se puede editar)
 *   POST   /conectores/:id/reportar  denunciar           (con 5 personas distintas se oculta solo)
 *   PUT    /conectores/:id/archivo   subir archivo (R2)  (sesión, autor)
 *   GET    /conectores/:id/archivo   descargar archivo
 *   GET    /logo/:id                 logo como imagen (para que la lista pese poco)
 *   GET    /admin                    panel de administrador (pide ADMIN_KEY)
 */
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Nombre, X-Tipo',
  'Access-Control-Max-Age': '86400',
};
const KINDS = new Set(['zip', 'api', 'html', 'mod', 'otro']);
const CATS = new Set(['', 'juegos', 'sitios', 'apps', 'herr', 'dis', 'otros']);
const MAX_BODY = 1_200_000, MAX_HTML = 300_000, MAX_LOGO = 60_000, MAX_SHOT = 200_000;
const MAX_ARCHIVO = 5 * 1024 * 1024 * 1024;
const LITE_HTML = 8000; // los diseños pequeños (colores) viajan en la lista; lo demás se pide al instalar

const json = (s, o, h) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...(h || {}) } });
const fail = (s, m) => json(s, { error: m });
const txt = (v, n) => String(v == null ? '' : v).slice(0, n);
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function sha(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const quien = (req, env) => sha((req.headers.get('CF-Connecting-IP') || 'x') + (env.SALT || 'codeide'));

/** Verifica el token de sesión (JWT HS256 de Supabase). Devuelve { id, nombre } o null. */
async function usuario(req, env) {
  const h = req.headers.get('Authorization') || '';
  const t = /^Bearer (.+)$/.exec(h);
  if (!t || !env.SUPABASE_JWT_SECRET) return null;
  const p = t[1].split('.');
  if (p.length !== 3) return null;
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SUPABASE_JWT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('HMAC', key, b64u(p[2]), new TextEncoder().encode(p[0] + '.' + p[1]));
    if (!ok) return null;
    const c = JSON.parse(new TextDecoder().decode(b64u(p[1])));
    if (!c.sub || (c.exp && c.exp < Date.now() / 1000)) return null;
    const m = c.user_metadata || {};
    return { id: String(c.sub), nombre: txt(m.full_name || m.name || (c.email || '').split('@')[0] || 'anónimo', 60) };
  } catch (_) { return null; }
}
const esAdmin = (req, env) => {
  const t = /^Bearer (.+)$/.exec(req.headers.get('Authorization') || '');
  return !!(t && env.ADMIN_KEY && t[1].length === env.ADMIN_KEY.length && t[1] === env.ADMIN_KEY);
};

/* ---------- formato ---------- */
const prom = (r) => (r.rating_n ? Math.round((r.rating_sum / r.rating_n) * 10) / 10 : 0);
function base(r, origin) {
  return {
    id: r.id, kind: r.kind, name: r.name, description: r.description, category: r.category, author_name: r.author_name,
    logo_url: /^data:/.test(r.logo || '') ? origin + '/logo/' + r.id : r.logo || '',
    requires_auth: !!r.requires_auth, ad_cost: r.ad_cost || 0, reviewed: r.reviewed === 1, downloads: r.downloads || 0,
    rating_avg: prom(r), rating_n: r.rating_n || 0, created_at: r.created, file_name: r.file_name || null, file_size: r.file_size || 0,
  };
}
function lite(r, origin) {
  const o = base(r, origin);
  o.endpoint_url = r.endpoint_url || '';
  if (r.kind === 'mod' && (r.html || '').length <= LITE_HTML) o.html = r.html; // para ver los colores en la lista
  else if (r.html) { o.html_len = r.html.length; o.lite = true; }
  o.shots = [];
  return o;
}
function full(r, origin) {
  const o = base(r, origin);
  o.endpoint_url = r.endpoint_url || '';
  o.html = r.html || null;
  try { o.config = r.config ? JSON.parse(r.config) : null; } catch (_) { o.config = null; }
  try { o.shots = JSON.parse(r.shots || '[]'); } catch (_) { o.shots = []; }
  return o;
}

/* ---------- validar lo que se publica ---------- */
function limpiar(b) {
  if (!b || typeof b !== 'object') return { e: 'Datos inválidos' };
  const kind = String(b.kind || '');
  if (!KINDS.has(kind)) return { e: 'Tipo no válido' };
  const name = txt(b.name, 80).trim();
  if (!name) return { e: 'Falta el nombre' };
  const description = txt(b.description, 4000).trim();
  if (kind === 'otro' && description.length < 10) return { e: 'Cuenta un poco más qué hiciste' };
  const category = CATS.has(String(b.category || '')) ? String(b.category || '') : '';
  const url = txt(b.endpoint_url, 600);
  if ((kind === 'api' || kind === 'zip') && !/^https:\/\//i.test(url)) return { e: 'La dirección debe empezar con https://' };
  let html = null;
  if (kind === 'html' || kind === 'mod') {
    html = String(b.html || '');
    if (!html.trim()) return { e: 'Falta el contenido' };
    if (html.length > MAX_HTML) return { e: 'El contenido es muy grande (máx. 300 KB)' };
    if (kind === 'mod') { try { if (JSON.parse(html).cide_mod !== 1) throw 0; } catch (_) { return { e: 'El complemento no es válido' }; } }
  }
  const logo = String(b.logo_url || '');
  if (logo && !/^(https:\/\/|data:image\/(png|jpeg|webp|gif);base64,)/i.test(logo)) return { e: 'Logo no válido' };
  if (logo.length > MAX_LOGO) return { e: 'El logo es muy pesado' };
  const shots = (Array.isArray(b.shots) ? b.shots : []).filter((s) => typeof s === 'string' && /^(https:\/\/|data:image\/)/i.test(s) && s.length <= MAX_SHOT).slice(0, 4);
  let config = null;
  if (kind === 'api' && b.config && typeof b.config === 'object') { config = JSON.stringify(b.config); if (config.length > 20000) return { e: 'La configuración es muy grande' }; }
  return { v: { kind, name, description, category, url, html, logo, shots: JSON.stringify(shots), config, requires: kind === 'html' || kind === 'mod' || kind === 'otro' ? 0 : b.requires_auth ? 1 : 0, ad: Math.max(0, Math.min(3, Number(b.ad_cost) || 0)) } };
}

const bloqueado = async (env, id) => !!(await env.DB.prepare('SELECT 1 AS x FROM bans WHERE user_id=?').bind(id).first());

async function leerJson(req) {
  const len = Number(req.headers.get('content-length') || 0);
  if (len > MAX_BODY) return null;
  const t = await req.text();
  if (t.length > MAX_BODY) return null;
  try { return JSON.parse(t); } catch (_) { return null; }
}
async function limite(env, clave, max) { // cuántas veces por día (para que nadie llene todo)
  const dia = new Date().toISOString().slice(0, 10), k = clave + ':' + dia;
  await env.DB.prepare('INSERT INTO rl(k,n) VALUES(?,1) ON CONFLICT(k) DO UPDATE SET n=n+1').bind(k).run();
  const r = await env.DB.prepare('SELECT n FROM rl WHERE k=?').bind(k).first();
  return !r || r.n <= max;
}

/* ---------- rutas ---------- */
async function manejar(req, env, ctx) {
  const url = new URL(req.url), origin = url.origin, p = url.pathname.replace(/\/+$/, '') || '/', m = req.method;
  if (m === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const DB = env.DB;
  if (!DB) return fail(500, 'Falta la base de datos (binding DB)');

  if (p === '/' || p === '/salud') return json(200, { ok: true, servicio: 'CodeIDE Comunidad', archivos: !!env.FILES, sesiones: !!env.SUPABASE_JWT_SECRET });

  if (p === '/admin' && m === 'GET') return new Response(ADMIN_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' } });
  if (p.startsWith('/admin/api/')) return admin(req, env, p, m);

  let x;
  if ((x = /^\/logo\/([\w-]{6,64})$/.exec(p)) && m === 'GET') {
    const r = await DB.prepare('SELECT logo FROM items WHERE id=? AND hidden=0').bind(x[1]).first();
    const d = r && /^data:(image\/[a-z]+);base64,(.+)$/.exec(r.logo || '');
    if (!d) return new Response('', { status: 404, headers: CORS });
    const bin = Uint8Array.from(atob(d[2]), (c) => c.charCodeAt(0));
    return new Response(bin, { headers: { 'Content-Type': d[1], 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff', ...CORS } });
  }

  if (p === '/conectores' && m === 'GET') {
    const cat = url.searchParams.get('cat') || '', q = (url.searchParams.get('q') || '').toLowerCase().slice(0, 60);
    const lim = Math.min(200, Number(url.searchParams.get('limit')) || 100), off = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    let sql = 'SELECT * FROM items WHERE hidden=0', args = [];
    if (cat && CATS.has(cat)) { sql += ' AND category=?'; args.push(cat); }
    if (q) { sql += ' AND (lower(name) LIKE ? OR lower(description) LIKE ?)'; args.push('%' + q + '%', '%' + q + '%'); }
    sql += ' ORDER BY downloads DESC, created DESC LIMIT ? OFFSET ?'; args.push(lim, off);
    const { results } = await DB.prepare(sql).bind(...args).all();
    return json(200, results.map((r) => lite(r, origin)), { 'Cache-Control': 'public, max-age=30' });
  }

  if (p === '/conectores' && m === 'POST') {
    const u = await usuario(req, env);
    if (!u) return fail(401, 'Inicia sesión para publicar');
    if (await bloqueado(env, u.id)) return fail(403, 'Tu cuenta no puede publicar');
    if (!(await limite(env, 'pub:' + u.id, 20))) return fail(429, 'Demasiadas publicaciones hoy');
    const b = await leerJson(req);
    if (!b) return fail(413, 'Datos inválidos o demasiado grandes');
    const c = limpiar(b); if (c.e) return fail(400, c.e);
    const v = c.v, id = crypto.randomUUID(), now = Date.now();
    await DB.prepare('INSERT INTO items(id,user_id,author_name,name,description,kind,category,endpoint_url,requires_auth,config,html,shots,logo,ad_cost,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, u.id, txt(b.author_name, 60) || u.nombre, v.name, v.description, v.kind, v.category, v.url, v.requires, v.config, v.html, v.shots, v.logo, v.ad, now, now).run();
    return json(201, { id });
  }

  if ((x = /^\/conectores\/([\w-]{6,64})(?:\/(\w+))?$/.exec(p))) {
    const id = x[1], sub = x[2] || '';
    if (!sub && m === 'GET') {
      const r = await DB.prepare('SELECT * FROM items WHERE id=? AND hidden=0').bind(id).first();
      return r ? json(200, full(r, origin), { 'Cache-Control': 'public, max-age=30' }) : fail(404, 'No existe');
    }
    if (!sub && (m === 'PUT' || m === 'DELETE')) {
      const u = await usuario(req, env);
      if (!u) return fail(401, 'Inicia sesión');
      const r = await DB.prepare('SELECT user_id FROM items WHERE id=?').bind(id).first();
      if (!r) return fail(404, 'No existe');
      if (r.user_id !== u.id) return fail(403, 'No es tuyo');
      if (m !== 'DELETE' && (await bloqueado(env, u.id))) return fail(403, 'Tu cuenta no puede publicar');
      if (m === 'DELETE') { await DB.prepare('DELETE FROM items WHERE id=?').bind(id).run(); if (env.FILES) ctx.waitUntil(borrarArchivo(env, id)); return json(200, { ok: true }); }
      const b = await leerJson(req); if (!b) return fail(413, 'Datos inválidos o demasiado grandes');
      const c = limpiar(b); if (c.e) return fail(400, c.e);
      const v = c.v;
      // al cambiar el contenido vuelve a quedar "sin revisar"
      await DB.prepare('UPDATE items SET name=?,description=?,kind=?,category=?,endpoint_url=?,requires_auth=?,config=?,html=?,shots=?,logo=?,ad_cost=?,updated=?,reviewed=0 WHERE id=?')
        .bind(v.name, v.description, v.kind, v.category, v.url, v.requires, v.config, v.html, v.shots, v.logo, v.ad, Date.now(), id).run();
      return json(200, { id });
    }
    if (sub === 'uso' && m === 'POST') {
      const w = await quien(req, env), dia = new Date().toISOString().slice(0, 10);
      const ins = await DB.prepare('INSERT OR IGNORE INTO dl(item_id,who,day) VALUES(?,?,?)').bind(id, w, dia).run();
      if (ins.meta && ins.meta.changes) await DB.prepare('UPDATE items SET downloads=downloads+1 WHERE id=?').bind(id).run();
      return json(200, { ok: true });
    }
    if (sub === 'resenas' && m === 'GET') {
      const { results } = await DB.prepare('SELECT stars,text,author,created FROM reviews WHERE item_id=? ORDER BY created DESC LIMIT 50').bind(id).all();
      return json(200, results);
    }
    if (sub === 'resenas' && m === 'POST') {
      const b = await leerJson(req), s = Math.round(Number(b && b.stars));
      if (!(s >= 1 && s <= 5)) return fail(400, 'Elige de 1 a 5 estrellas');
      const it = await DB.prepare('SELECT id FROM items WHERE id=? AND hidden=0').bind(id).first();
      if (!it) return fail(404, 'No existe');
      const u = await usuario(req, env), w = u ? 'u:' + u.id : 'i:' + (await quien(req, env));
      if (!(await limite(env, 'res:' + w, 30))) return fail(429, 'Demasiadas reseñas hoy');
      await DB.prepare('INSERT INTO reviews(item_id,who,stars,text,author,created) VALUES(?,?,?,?,?,?) ON CONFLICT(item_id,who) DO UPDATE SET stars=excluded.stars,text=excluded.text,created=excluded.created')
        .bind(id, w, s, txt(b.text, 500).trim(), u ? u.nombre : txt(b.author, 40) || 'anónimo', Date.now()).run();
      await DB.prepare('UPDATE items SET rating_sum=(SELECT COALESCE(SUM(stars),0) FROM reviews WHERE item_id=?1), rating_n=(SELECT COUNT(*) FROM reviews WHERE item_id=?1) WHERE id=?1').bind(id).run();
      return json(200, { ok: true });
    }
    if (sub === 'reportar' && m === 'POST') {
      const b = (await leerJson(req)) || {}, w = await quien(req, env);
      if (!(await limite(env, 'rep:' + w, 20))) return fail(429, 'Demasiados reportes hoy');
      await DB.prepare('INSERT OR IGNORE INTO reports(item_id,who,reason,created) VALUES(?,?,?,?)').bind(id, w, txt(b.reason, 300), Date.now()).run();
      const n = await DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE item_id=?').bind(id).first();
      if (n && n.n >= 5) await DB.prepare('UPDATE items SET hidden=1 WHERE id=? AND reviewed=0').bind(id).run();
      return json(200, { ok: true });
    }
    if (sub === 'archivo') return archivo(req, env, id, m, ctx);
  }
  return fail(404, 'No encontrado');
}

/* ---------- archivos pesados (R2) ---------- */
async function borrarArchivo(env, id) { try { await env.FILES.delete('f/' + id); } catch (_) {} }
async function archivo(req, env, id, m, ctx) {
  if (!env.FILES) return fail(501, 'Los archivos pesados se activan cuando se conecte R2');
  if (m === 'GET') {
    const r = await env.DB.prepare('SELECT file_name FROM items WHERE id=? AND hidden=0').bind(id).first();
    const o = r && r.file_name ? await env.FILES.get('f/' + id) : null;
    if (!o) return fail(404, 'Sin archivo');
    return new Response(o.body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(o.size), 'Content-Disposition': 'attachment; filename="' + encodeURIComponent(r.file_name) + '"', 'X-Content-Type-Options': 'nosniff', ...CORS } });
  }
  if (m !== 'PUT') return fail(405, 'Método no permitido');
  const u = await usuario(req, env); if (!u) return fail(401, 'Inicia sesión');
  const r = await env.DB.prepare('SELECT user_id FROM items WHERE id=?').bind(id).first();
  if (!r) return fail(404, 'No existe'); if (r.user_id !== u.id) return fail(403, 'No es tuyo');
  const size = Number(req.headers.get('content-length') || 0);
  if (!size || size > MAX_ARCHIVO) return fail(413, 'Archivo demasiado grande');
  const nombre = txt(decodeURIComponent(req.headers.get('X-Nombre') || 'archivo'), 120).replace(/[\r\n"\\\/]/g, '_');
  await env.FILES.put('f/' + id, req.body);
  await env.DB.prepare('UPDATE items SET file_name=?,file_size=?,reviewed=0 WHERE id=?').bind(nombre, size, id).run();
  return json(200, { ok: true, file_name: nombre, file_size: size });
}

/* ---------- administrador ---------- */
async function admin(req, env, p, m) {
  if (!esAdmin(req, env)) return fail(401, 'Clave de administrador incorrecta');
  const DB = env.DB;
  if (p === '/admin/api/items' && m === 'GET') {
    const { results } = await DB.prepare('SELECT i.id,i.user_id,i.name,i.kind,i.category,i.author_name,i.reviewed,i.hidden,i.downloads,i.rating_sum,i.rating_n,i.ad_cost,i.created,i.file_size,(SELECT COUNT(*) FROM reports r WHERE r.item_id=i.id) AS reports FROM items i ORDER BY reports DESC, reviewed ASC, created DESC LIMIT 300').all();
    const t = await DB.prepare('SELECT COUNT(*) AS items, COALESCE(SUM(downloads),0) AS descargas FROM items').first();
    return json(200, { totales: t, items: results.map((r) => ({ ...r, rating_avg: prom(r) })) });
  }
  if (p === '/admin/api/pendientes' && m === 'GET') { // para tu IA vigilante: todo lo "sin revisar" con su código
    const { results } = await DB.prepare('SELECT * FROM items WHERE reviewed=0 ORDER BY created DESC LIMIT 100').all();
    return json(200, results.map((r) => ({ ...full(r, ''), user_id: r.user_id, hidden: r.hidden === 1 })));
  }
  if (p === '/admin/api/bloqueados' && m === 'GET') { const { results } = await DB.prepare('SELECT * FROM bans ORDER BY created DESC').all(); return json(200, results); }
  if (p === '/admin/api/bloquear' && m === 'POST') {
    const b = (await leerJson(req)) || {}, uid = txt(b.user_id, 80);
    if (!uid) return fail(400, 'Falta el usuario');
    if (b.quitar) await DB.prepare('DELETE FROM bans WHERE user_id=?').bind(uid).run();
    else {
      await DB.prepare('INSERT OR REPLACE INTO bans(user_id,reason,created) VALUES(?,?,?)').bind(uid, txt(b.reason, 300), Date.now()).run();
      await DB.prepare('UPDATE items SET hidden=1 WHERE user_id=?').bind(uid).run(); // se esconde todo lo que publicó
    }
    return json(200, { ok: true });
  }
  let x;
  if ((x = /^\/admin\/api\/items\/([\w-]+)$/.exec(p)) && m === 'POST') {
    const b = (await leerJson(req)) || {}, id = x[1];
    if (b.delete) { await DB.prepare('DELETE FROM items WHERE id=?').bind(id).run(); if (env.FILES) await borrarArchivo(env, id); return json(200, { ok: true }); }
    if ('reviewed' in b) await DB.prepare('UPDATE items SET reviewed=? WHERE id=?').bind(b.reviewed ? 1 : 0, id).run();
    if ('hidden' in b) await DB.prepare('UPDATE items SET hidden=? WHERE id=?').bind(b.hidden ? 1 : 0, id).run();
    if ('ad_cost' in b) await DB.prepare('UPDATE items SET ad_cost=? WHERE id=?').bind(Math.max(0, Math.min(3, Number(b.ad_cost) || 0)), id).run();
    return json(200, { ok: true });
  }
  if ((x = /^\/admin\/api\/items\/([\w-]+)\/ver$/.exec(p)) && m === 'GET') {
    const r = await DB.prepare('SELECT * FROM items WHERE id=?').bind(x[1]).first();
    const { results } = await DB.prepare('SELECT reason,created FROM reports WHERE item_id=? ORDER BY created DESC LIMIT 20').bind(x[1]).all();
    return r ? json(200, { item: full(r, ''), reportes: results }) : fail(404, 'No existe');
  }
  return fail(404, 'No encontrado');
}

const ADMIN_HTML = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Comunidad · Administrador</title>
<style>:root{color-scheme:dark}body{margin:0;background:#0a0a10;color:#e8eaf6;font:14px system-ui,sans-serif;padding:14px}h1{font-size:18px;margin:0 0 10px}input,button{font:inherit;color:inherit}
input{background:#12121c;border:1px solid #2a2a44;border-radius:9px;padding:9px 11px;width:100%;box-sizing:border-box}button{background:#1d1d30;border:1px solid #3a3a5c;border-radius:8px;padding:6px 10px;cursor:pointer}
.c{background:#101018;border:1px solid #23233a;border-radius:12px;padding:11px;margin:8px 0}.r{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px}.t{font-size:12px;color:#8087ae}b.o{color:#34d399}b.w{color:#f0c35a}b.x{color:#ef5350}.n{display:flex;gap:14px;margin:8px 0 12px}.n div{background:#101018;border:1px solid #23233a;border-radius:10px;padding:8px 12px}</style>
<h1>Comunidad · Administrador</h1><div id=l><input id=k type=password placeholder="Clave de administrador"><div class=r><button onclick=go()>Entrar</button></div></div><div id=a></div>
<script>
var K='';function H(){return{Authorization:'Bearer '+K,'Content-Type':'application/json'}}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
async function go(){K=document.getElementById('k').value.trim();try{sessionStorage.setItem('ck',K)}catch(e){}load()}
async function load(){var r=await fetch('/admin/api/items',{headers:H()});if(!r.ok){document.getElementById('a').textContent='Clave incorrecta';return}
var d=await r.json();document.getElementById('l').style.display='none';
var h='<div class=n><div><b>'+d.totales.items+'</b><div class=t>conectores</div></div><div><b>'+d.totales.descargas+'</b><div class=t>descargas</div></div></div>';
d.items.forEach(function(i){h+='<div class=c><b>'+esc(i.name)+'</b> <span class=t>'+esc(i.kind)+' · '+esc(i.category||'sin categoría')+' · por '+esc(i.author_name)+'</span><div class=t>'+i.downloads+' descargas · '+i.rating_avg+' ★ ('+i.rating_n+') · '+i.reports+' reportes · '+(i.reviewed?'<b class=o>Revisado</b>':'<b class=w>Sin revisar</b>')+(i.hidden?' · <b class=x>Oculto</b>':'')+'</div><div class=r>'+
'<button onclick="act(\\''+i.id+'\\',{reviewed:'+(i.reviewed?0:1)+'})">'+(i.reviewed?'Quitar revisado':'Marcar revisado')+'</button><button onclick="act(\\''+i.id+'\\',{hidden:'+(i.hidden?0:1)+'})">'+(i.hidden?'Mostrar':'Ocultar')+'</button><button onclick="ver(\\''+i.id+'\\')">Ver</button><button onclick="ban(\\''+i.user_id+'\\')">Bloquear autor</button><button onclick="del(\\''+i.id+'\\')">Eliminar</button></div><pre class=t id=v'+i.id+' style="white-space:pre-wrap;word-break:break-all"></pre></div>'});
document.getElementById('a').innerHTML=h}
async function act(id,b){await fetch('/admin/api/items/'+id,{method:'POST',headers:H(),body:JSON.stringify(b)});load()}
async function ban(u){var m=prompt('Motivo para bloquear a este autor (se esconde todo lo suyo):');if(m===null)return;await fetch('/admin/api/bloquear',{method:'POST',headers:H(),body:JSON.stringify({user_id:u,reason:m})});load()}
async function del(id){if(confirm('¿Eliminar para siempre?')){await act(id,{delete:1})}}
async function ver(id){var r=await fetch('/admin/api/items/'+id+'/ver',{headers:H()}),d=await r.json(),i=d.item;document.getElementById('v'+id).textContent=(i.description||'')+'\\n\\n'+(i.html?i.html.slice(0,3000):(i.endpoint_url||''))+'\\n\\nReportes: '+d.reportes.map(function(x){return x.reason||'(sin motivo)'}).join(' | ')}
try{var s=sessionStorage.getItem('ck');if(s){K=s;load()}}catch(e){}
</script></html>`;

export default {
  async fetch(req, env, ctx) {
    try { return await manejar(req, env, ctx); }
    catch (e) { return json(500, { error: 'Error del servidor' }); }
  },
};
