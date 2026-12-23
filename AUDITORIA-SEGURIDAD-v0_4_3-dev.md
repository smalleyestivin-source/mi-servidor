# CodeIDE Engine — Auditoría de seguridad v0.4.3-dev

## Hallazgos corregidos en esta iteración

### A. Permisos sin broker

`codeide-mobile-api.js`, método `ExtensionRuntime._permission`:

- Antes, la ausencia de `host.permissions.request` podía permitir permisos distintos de `extension.execute`.
- Ahora, cualquier permiso sin broker produce `PermissionDeniedError`.
- El antiguo `trustAllExtensions` no concede permisos.

### B. Permisos persistentes sin identidad del contenido

`codeide-power-layer.js`, `createPermissionBroker`:

- Antes, la clave era `extensionId|permission|command`.
- Ahora, la clave contiene `extensionId`, `packageSha256`, `version`, `publisher`, `permission` y `command`.
- Los registros antiguos no se cargan como permisos válidos.
- Una huella o versión diferente no hereda autorizaciones anteriores.

### C. Web Host

`codeide-web-host.js`, método `WebHost._permission`:

- Antes, `extension.execute` se aprobaba automáticamente y los grants no incluían SHA-256.
- Ahora, todas las solicitudes pasan por `askPermission`.
- La identidad se obtiene de `pl.record`.
- Sin hash válido, versión o función de autorización, el permiso se deniega.

## Riesgo pendiente: ejecución Node en memoria

`codeide-mobile-api.js`, método `_loadFromFiles` (aprox. línea 1243 en esta versión):

- Sigue existiendo una ruta que crea funciones con `new Function()`.
- Ese mecanismo ejecuta código en el proceso actual; no es un sandbox de seguridad.
- La ruta `_loadSandboxed` usa `node:vm`, que tampoco debe tratarse como frontera de seguridad.
- El uso de `worker_threads` por sí solo tampoco demuestra aislamiento de sistema operativo.

**Decisión:** no declarar resuelta la seguridad de ejecución Node. Antes de admitir extensiones Node no confiables, se necesita un Extension Host separado con límites y permisos aplicados fuera del proceso principal, o mantener bloqueada esa capacidad en el producto final.

## Límites de esta auditoría

- 262 pruebas automatizadas Node aprobadas.
- Chromium omitido por falta del navegador de Playwright.
- Sin pruebas Android WebView/Capacitor.
- Sin prueba en dispositivo físico.
- Sin auditoría externa ni análisis dinámico completo.

Un resultado limpio en las pruebas no demuestra ausencia de vulnerabilidades.
