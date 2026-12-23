(function () {
  var api = acquireVsCodeApi(), cv = document.getElementById('cv'), cx = cv.getContext('2d'), bubble = document.getElementById('bubble');
  var W = 300, H = 300, dpr = 1, barH = 70, ropa = 'azul', taps = 0;
  var COLORS = { azul: '#4a7cff', rosa: '#ff6fa5', verde: '#3dbb78', amarilla: '#f2c230' };
  var p = { x: 60, y: 0, dir: 1, mode: 'walk', t: 0, vy: 0, wave: 0, climbTop: 0 };
  function fit() { dpr = window.devicePixelRatio || 1; W = Math.max(120, cv.clientWidth); H = Math.max(120, cv.clientHeight); barH = (document.getElementById('bar').offsetHeight || 56) + 14; cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0); p.x = Math.min(Math.max(30, p.x), W - 30); }
  window.addEventListener('resize', fit); fit();
  function say(t) { bubble.textContent = t; bubble.style.opacity = 1; clearTimeout(say.h); say.h = setTimeout(function () { bubble.style.opacity = 0; }, 2600); }
  function hit(x, y) { return Math.abs(x - p.x) < 36 && Math.abs(y - (p.cy || 0)) < 50; }
  cv.addEventListener('pointerdown', function (e) { var r = cv.getBoundingClientRect(); if (hit(e.clientX - r.left, e.clientY - r.top)) { p.wave = 40; api.postMessage({ type: 'tap' }); } });
  document.getElementById('ropa').addEventListener('click', function () { api.postMessage({ type: 'cambiarRopa' }); });
  window.addEventListener('message', function (e) { var m = e.data || {};
    if (m.type === 'init') { ropa = m.ropa || ropa; taps = m.taps || 0; say(m.frase || '¡Hola!'); }
    else if (m.type === 'say') { taps = m.taps; say(m.text); }
    else if (m.type === 'ropa') { ropa = m.ropa; say('¡Me queda bien el ' + m.ropa + '!'); } });
  function body(x, y, rot, legs) { cx.save(); cx.translate(x, y); cx.rotate(rot);
    cx.fillStyle = COLORS[ropa] || '#4a7cff'; cx.beginPath(); cx.roundRect ? cx.roundRect(-14, -6, 28, 34, 8) : cx.rect(-14, -6, 28, 34); cx.fill();
    cx.strokeStyle = '#333'; cx.lineWidth = 4; cx.lineCap = 'round'; cx.beginPath(); cx.moveTo(-6, 28); cx.lineTo(-6 + Math.sin(legs) * 7, 40); cx.moveTo(6, 28); cx.lineTo(6 - Math.sin(legs) * 7, 40); cx.stroke();
    cx.fillStyle = '#ffe0c7'; cx.beginPath(); cx.arc(0, -20, 20, 0, 7); cx.fill();
    cx.fillStyle = '#7b4fd1'; cx.beginPath(); cx.arc(0, -24, 20, Math.PI, 0); cx.fill();
    var blink = (Math.floor(p.t / 90) % 5 === 0 && p.t % 90 < 6) ? 1 : 4; cx.fillStyle = '#222'; cx.fillRect(-9, -20, 4, blink); cx.fillRect(5, -20, 4, blink);
    cx.strokeStyle = '#c0504d'; cx.lineWidth = 2; cx.beginPath(); cx.arc(0, -11, 5, 0.2, Math.PI - 0.2); cx.stroke();
    if (p.wave > 0) { cx.strokeStyle = '#ffe0c7'; cx.lineWidth = 5; cx.beginPath(); cx.moveTo(14, 0); cx.lineTo(26, -14 + Math.sin(p.t / 3) * 6); cx.stroke(); }
    cx.restore(); }
  function step() { p.t++; cx.clearRect(0, 0, W, H); var gy = H - barH - 8; cx.fillStyle = 'rgba(120,120,140,.25)'; cx.fillRect(0, gy, W, 6);
    var sp = 1.2 + W / 700, base = gy - 56;
    if (p.mode === 'walk') { p.x += p.dir * sp; if (p.wave <= 0 && (p.x > W - 28 || p.x < 28)) { p.dir = p.x > W / 2 ? 1 : -1; p.mode = 'climb'; p.y = base; p.climbTop = Math.max(50, H * 0.22); } p.cy = base; body(p.x, base, 0, p.t / 5); }
    else if (p.mode === 'climb') { p.y -= sp; p.x = p.dir > 0 ? W - 22 : 22; p.cy = p.y; body(p.x, p.y, p.dir > 0 ? -Math.PI / 2 : Math.PI / 2, p.t / 4); if (p.y <= p.climbTop) { p.mode = 'jump'; p.vy = -4; p.dir = -p.dir; } }
    else { p.vy += 0.25; p.y += p.vy; p.x += p.dir * (sp * 1.4); p.cy = p.y; body(p.x, p.y, p.t / 12 * p.dir, p.t / 3); if (p.y >= base) { p.y = base; p.mode = 'walk'; } }
    if (p.wave > 0) p.wave--; requestAnimationFrame(step); }
  step(); api.postMessage({ type: 'listo' });
})();
