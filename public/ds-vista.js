/* Visor de "Vista completa" para CodeIDE: abre un sitio con su diseño real usando /navegador de este mismo servidor.
   Uso: MiVista.abrir(url, titulo)  ·  Cerrar: botón ✕, tecla Esc o MiVista.cerrar() */
(function () {
    'use strict';
    var BASE = (window.MI_SERVIDOR_BASE || '').replace(/\/+$/, '');
    function el(tag, css, texto) {
        var e = document.createElement(tag);
        if (css) e.style.cssText = css;
        if (texto != null) e.textContent = texto;
        return e;
    }
    function cerrar() {
        var o = document.getElementById('ds-vista');
        if (o) o.remove();
        document.removeEventListener('keydown', onTecla);
    }
    function onTecla(ev) { if (ev.key === 'Escape') cerrar(); }
    function abrir(url, titulo) {
        if (!BASE || !/^https?:\/\//i.test(String(url))) return false;
        cerrar();
        var o = el('div', 'position:fixed;inset:0;z-index:2147483000;background:#0b1020;display:flex;flex-direction:column;animation:dsVistaIn .18s ease-out');
        o.id = 'ds-vista';
        var barra = el('div', 'display:flex;align-items:center;gap:10px;padding:max(8px,env(safe-area-inset-top)) 12px 8px;background:#121a33;color:#e8ecff;font:600 14px system-ui,sans-serif;border-bottom:1px solid #243058');
        var x = el('button', 'border:0;border-radius:10px;padding:8px 14px;background:#1f2a4d;color:#fff;font-size:16px;cursor:pointer', '✕');
        x.setAttribute('aria-label', 'Cerrar');
        x.onclick = cerrar;
        barra.appendChild(x);
        barra.appendChild(el('span', 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', titulo || url));
        var f = el('iframe', 'flex:1;border:0;width:100%;background:#fff');
        f.src = BASE + '/navegador?u=' + encodeURIComponent(url);
        f.title = 'Vista completa';
        o.appendChild(barra);
        o.appendChild(f);
        if (!document.getElementById('ds-vista-css')) {
            var st = el('style');
            st.id = 'ds-vista-css';
            st.textContent = '@keyframes dsVistaIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}';
            document.head.appendChild(st);
        }
        document.body.appendChild(o);
        document.addEventListener('keydown', onTecla);
        return true;
    }
    window.MiVista = { abrir: abrir, cerrar: cerrar };
})();
