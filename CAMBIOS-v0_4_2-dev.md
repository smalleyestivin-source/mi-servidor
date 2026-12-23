# CodeIDE Engine v0.4.2-dev — cambios de esta ronda

## Base preservada

- Entrada de trabajo: `CodeIDE-capas-v0_4_1-dev.zip`.
- La versión recibida no se sobrescribió.
- La versión original v0.4.0 tampoco se modificó.

## 1. Selección de Extension Host conectada al Runtime

`ExtensionRuntime` ahora acepta `availableHosts` y elige el punto de entrada antes de resolverlo:

- `main` si el host Node está disponible.
- `browser` si Node no está disponible y existe un host Browser conectado.
- `declarative` si el manifiesto no declara entrada ejecutable.
- `unavailable` si declara una entrada ejecutable pero no hay host compatible.

Una extensión `browser` solo se entrega a `host.browserExtensions.activate`; no se carga por el camino CommonJS. Si el paquete está en memoria, se entrega también su mapa de archivos al host Browser.

## 2. Identidad SHA-256 unificada en ExtensionRuntime

- Instalación desde directorio: huella del conjunto completo de archivos.
- Instalación desde archivos en memoria: huella determinista del mapa.
- Instalación VSIX: tras extraer, se calcula la huella del directorio instalado.
- El orden de los archivos no cambia el resultado.
- Si el cálculo falla, la instalación se cancela con `HASH_UNAVAILABLE`.
- Los directorios rechazan enlaces simbólicos y tienen límites predeterminados de 10.000 archivos y 100 MiB, configurables mediante `maxPackageFiles` y `maxPackageBytes`.

SHA-256 identifica el contenido; no verifica por sí solo al publicador ni sustituye una firma digital.

## 3. Diagnóstico

La información pública de una extensión ahora incluye `sha256` y `entrypointDetails`, además del tipo de entrypoint seleccionado.

## 4. Pruebas

`node correr-todo.js`:

- Base: 13/13.
- Aislamiento: 23/23.
- Power Layer: 35/35.
- LSP: 34/34.
- Device: 39/39.
- API completa: 24/24.
- Fuzz: 9/9.
- Web Core: 23/23.
- Web Host: 53/53.
- Ejemplo de integración: ejecutado sin errores.

**Total: 253 pruebas automatizadas superadas.**

Chromium real: omitido porque falta el ejecutable del navegador de Playwright. No se afirma que se haya probado Android WebView, Capacitor ni Code-OSS ARM64.

## 5. Pendiente siguiente

1. Probar el Extension Host Node en un entorno Android ARM64 real.
2. Ejecutar pruebas Chromium/Android WebView cuando haya entorno disponible.
3. Revisar el Permission Broker central y las rutas de instalación del Web Host.
4. Diseñar el prototipo Code-OSS + Node ARM64 sin reemplazar todavía el motor actual.
