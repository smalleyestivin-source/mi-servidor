# CodeIDE Engine v0.4.3-dev — Cambios

**Base:** `CodeIDE-capas-v0_4_2-dev.zip`  
**Estado:** desarrollo local; no publicado en GitHub.  
**Fecha:** 15 de diciembre de 2026.

## Objetivo de esta iteración

Corregir el manejo de permisos para que ninguna capa otorgue privilegios por ausencia de un intermediario y para que los permisos recordados correspondan al contenido exacto del paquete.

## Cambios implementados

1. **Permission Broker obligatorio en `ExtensionRuntime`.**
   - La ausencia de `host.permissions.request` ahora deniega el permiso.
   - Se eliminó el bypass de autorización mediante `trustAllExtensions`.
   - La respuesta del broker debe ser afirmativa; cualquier otra respuesta deniega.

2. **Identidad del paquete en cada solicitud.**
   - Las solicitudes incluyen `extensionId`, `packageSha256`, `version` y `publisher`.
   - La identidad se obtiene del paquete instalado, no de los datos que envía la extensión.
   - Se valida que SHA-256 tenga 64 caracteres hexadecimales.

3. **Permisos recordados ligados a la identidad.**
   - Power Layer utiliza una clave que incluye ID, SHA-256, versión, publicador, permiso y comando.
   - Los registros antiguos sin huella verificable no se reutilizan.
   - Se añadió revocación por extensión y, opcionalmente, por huella exacta.

4. **Web Host actualizado.**
   - Los permisos se vinculan al SHA-256, versión y publicador del registro instalado.
   - Cambiar el contenido del paquete crea una identidad diferente y exige autorización nueva.
   - `extension.execute` ya no se aprueba automáticamente.
   - Si no existe `askPermission`, el Web Host deniega.

5. **Pruebas de regresión.**
   - Nueva suite `test-permissions.js`.
   - Se comprueban ausencia de broker, identidad incompleta, cambios de hash/versión, `terminal.create`, Web Host y revocación.
   - Los tests que necesitan ejecutar extensiones usan brokers de prueba explícitos.

## Archivos modificados

- `codeide-mobile-api.js`
- `codeide-power-layer.js`
- `codeide-web-host.js`
- `correr-todo.js`
- `test-permissions.js` (nuevo)
- `test-power.js`
- `test-aislamiento.js`
- `test-device.js`
- `test-fuzz.js`
- `test-web-core.js`
- `test-lsp.js`
- `test-api-completa.js`

## Pruebas

Resultado de `node correr-todo.js`:

- Base: 13/13.
- Aislamiento: 23/23.
- Permisos: 6/6.
- Power Layer: 38/38.
- LSP: 34/34.
- Device: 39/39.
- API completa: 24/24.
- Fuzz: 9/9.
- Web Core: 23/23.
- Web Host: 53/53.
- Integración: ejecutada sin errores.

**Total: 262/262 pruebas automatizadas aprobadas.**

Chromium/Playwright no se ejecutó porque no está disponible el navegador Chromium. No se han realizado pruebas en Android WebView, Capacitor ni dispositivo físico.

## Pendientes que NO se declaran resueltos

- La ruta `_loadFromFiles` todavía utiliza `new Function()` para cargar código CommonJS.
- `node:vm` y `worker_threads` no se consideran fronteras de seguridad suficientes.
- No existe todavía un Extension Host Node respaldado por aislamiento a nivel del sistema operativo.
- Por tanto, esta iteración mejora la autorización y la identidad de permisos, pero **no certifica que ejecutar extensiones Node de terceros sea seguro**.
- Sigue pendiente revisar la política de ejecución, bloquear rutas inseguras o conectarlas a un proceso realmente aislado.
- También siguen pendientes pruebas reales de navegador y Android.

## Regla de publicación

No publicar esta versión como una solución de seguridad completa. Mantenerla como `v0.4.3-dev` hasta cerrar la ruta de ejecución Node y probar las capas nativas.
