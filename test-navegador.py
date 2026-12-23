# Prueba REAL en Chromium: demo-companero.html (jaula = iframe sandbox + Worker + CSP), IndexedDB, sin internet, pantalla de teléfono.
import sys, json, time, pathlib
from playwright.sync_api import sync_playwright
URL = pathlib.Path('demo-companero.html').resolve().as_uri()
res = []; bad = 0
def ok(c, name, extra=''):
    global bad
    res.append(c); bad += (not c)
    print(('  ✔ ' if c else '  ✖ ') + name + ('' if c or not extra else '  → ' + str(extra)[:300]))
def logtext(page): return page.inner_text('#log')
def wait_log(page, frag, ms=15000):
    t = time.time()
    while time.time() - t < ms / 1000:
        if frag in logtext(page): return True
        page.wait_for_timeout(100)
    return False
def panel_frame(page):
    for f in page.frames:
        if f != page.main_frame and f.parent_frame == page.main_frame and 'getContext' in (f.content() if not f.is_detached() else ''):
            return f
    return None
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 393, 'height': 851}, device_scale_factor=3, is_mobile=True, has_touch=True)
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    mode = {'accept': False}; dialogs = []
    def on_dialog(d):
        dialogs.append(d.message)
        (d.accept() if mode['accept'] else d.dismiss())
    page.on('dialog', on_dialog)
    page.goto(URL); page.wait_for_timeout(500)
    print('Pantalla y arranque')
    ok('phone' in page.inner_text('#dev') and 'compact' in page.inner_text('#dev'), 'la página reconoce un teléfono (capa 3)', page.inner_text('#dev'))
    print('El compañero')
    page.click('#inst'); ok(wait_log(page, '✔ Instalado codeide.companero'), 'instala el .vsix en IndexedDB', logtext(page)[:200])
    ok('sha256' in logtext(page), 'calcula y muestra la huella sha256 del paquete')
    # v0.4.3: sin aprobación del usuario el plugin NO debe ejecutarse (falla cerrado)
    page.click('text=▶ Iniciar'); denied = wait_log(page, 'Permission denied: extension.execute', 15000)
    ok(denied and 'en ejecución' not in logtext(page), 'si el usuario rechaza el permiso, el plugin NO se ejecuta (falla cerrado)', logtext(page)[:300])
    ok(any('extension.execute' in m for m in dialogs), 'la demo mostró el diálogo de permiso extension.execute', dialogs)
    mode['accept'] = True
    page.click('text=▶ Iniciar'); started = wait_log(page, 'en ejecución'); ok(started, 'inicia el plugin en su jaula (iframe sandbox + Worker)', logtext(page)[:400])
    if started:
        page.click('text=Compañero: mostrar'); page.wait_for_timeout(1500)
        f = None
        for _ in range(30):
            f = panel_frame(page)
            if f: break
            page.wait_for_timeout(200)
        ok(f is not None, 'aparece el panel del plugin (iframe aislado)')
        if f:
            ok(f.evaluate("document.getElementById('cv') && document.getElementById('cv').width > 0"), 'el canvas del personaje tiene tamaño')
            ok(f.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--ci-touch-min').trim()") == '48px', 'el panel salió adaptado: --ci-touch-min = 48px')
            ok(f.evaluate("document.querySelector('img') && document.querySelector('img').src.startsWith('data:image/svg+xml')"), 'la imagen del plugin viaja dentro del panel (data:, sin red)')
            page.wait_for_timeout(1200)
            snap1 = f.evaluate("(function(){var c=document.getElementById('cv'),x=c.getContext('2d');var d=x.getImageData(0,0,c.width,c.height).data,n=0;for(var i=3;i<d.length;i+=4)if(d[i]>0)n++;return n})()")
            ok(snap1 > 500, 'el personaje se dibuja (hay píxeles pintados)', snap1)
            pos1 = f.evaluate("1"); page.wait_for_timeout(1500)
            snap2 = f.evaluate("(function(){var c=document.getElementById('cv'),x=c.getContext('2d');var d=x.getImageData(0,0,c.width,c.height).data,h=0;for(var i=3;i<d.length;i+=4)h=(h*31+d[i])|0;return h})()")
            page.wait_for_timeout(700)
            snap3 = f.evaluate("(function(){var c=document.getElementById('cv'),x=c.getContext('2d');var d=x.getImageData(0,0,c.width,c.height).data,h=0;for(var i=3;i<d.length;i+=4)h=(h*31+d[i])|0;return h})()")
            ok(snap2 != snap3, 'el personaje SE MUEVE (la imagen cambia entre cuadros)')
            f.evaluate("document.getElementById('ropa').click()"); page.wait_for_timeout(800)
            ok('rosa' in f.evaluate("document.getElementById('bubble').textContent"), 'botón "Cambiar de ropa": panel → plugin (en su Worker) → panel', f.evaluate("document.getElementById('bubble').textContent"))
            page.screenshot(path='captura-companero.png')
    print('Aislamiento (la sonda)')
    page.click('#instp'); wait_log(page, 'Instalado codeide.sonda'); page.wait_for_timeout(300)
    page.locator('.pl', has_text='Sonda').locator('text=▶ Iniciar').click(); ok(wait_log(page, 'codeide.sonda en ejecución'), 'inicia la sonda')
    page.locator('.pl', has_text='Sonda').locator('text=Probar aislamiento').click(); ok(wait_log(page, 'Sonda:', 15000), 'la sonda responde')
    s = page.inner_text('#sonda'); print('    ' + s.replace('\n', ' | ')[:420])
    ok('ba7816bf/function/function' in s.replace(' ', '').replace('\n', ''), 'dentro de la jaula real: crypto (sha256 de abc), zlib y stream funcionan', s[:300])
    ok('child_process' not in s.split('Process')[-1] or '¡ABIERTO!' not in s, 'dentro de la jaula real: child_process sigue bloqueado', s[:300])
    ok('Aislamiento verificado' in s and '✖' not in s, 'sin red (fetch/XHR/WebSocket), sin document/cookies/localStorage/IndexedDB, sin hablarle a la página', s)
    print('Persistencia y sin internet')
    page.reload(); page.wait_for_timeout(600)
    ok('Compañero' in page.inner_text('#lista') and 'Sonda' in page.inner_text('#lista'), 'tras recargar, los plugins siguen instalados (IndexedDB)')
    ctx.set_offline(True)
    page.locator('.pl', has_text='Compañero').locator('text=▶ Iniciar').click(); ok(wait_log(page, 'codeide.companero en ejecución'), 'SIN INTERNET: el plugin arranca igual', logtext(page)[:300])
    ctx.set_offline(False)
    print('Otras pantallas')
    for nombre, vw in [('tableta vertical', (800, 1280)), ('escritorio', (1280, 800))]:
        pg = b.new_context(viewport={'width': vw[0], 'height': vw[1]}).new_page(); pg.goto(URL); pg.wait_for_timeout(400); t = pg.inner_text('#dev'); print('    ' + nombre + ': ' + t)
        ok(any(k in t for k in ('tablet', 'desktop', 'foldable', 'phone')) and str(vw[0]) in t, f'se adapta a {nombre}', t); pg.close()
    ok(not [e for e in errors if 'net::ERR' not in e], 'sin errores de JavaScript en la página', [e for e in errors][:3])
    b.close()
print(f'\n{len(res)-bad}/{len(res)} pruebas correctas'); sys.exit(1 if bad else 0)
