# CodeIDE — API universal (base v0.4.0; trabajo v0.4.2-dev)

Correr todo: `node correr-todo.js`. Las suites de Node son obligatorias; Chromium real es opcional y solo se ejecuta si están disponibles Playwright y su navegador. El número exacto de pruebas se muestra en la salida.

## Probar YA en tu teléfono
Abre **`demo-companero.html`** (un solo archivo, todo adentro, sin servidor) en Chrome de tu teléfono o dentro de tu WebView:
1. Toca *Instalar el Compañero* → *▶ Iniciar* → *Compañero: mostrar*. Debe aparecer el personaje caminando, trepando y saltando.
2. Toca *Instalar la Sonda de aislamiento* → iniciar → *Probar aislamiento*. Debe decir **“Aislamiento verificado”**.
3. Activa modo avión y vuelve a iniciar el plugin: funciona sin internet.
Si algo falla, el **Registro** al final muestra el error exacto: mándamelo.

## Arquitectura (dos niveles)
**Nivel A (por defecto, Android + iOS, sin internet): host en el WebView.** Un plugin = un Web Worker dentro de un iframe sandbox con CSP sin red.
`codeide-web-host.js` (página) ⇄ `codeide-web-worker.js` + `codeide-mobile-api.js` (dentro del Worker). Los plugins se guardan en IndexedDB.
**Nivel B (solo Android, opcional): Linux/PRoot** para plugins que necesitan lanzar programas (Python, Lua…): `codeide-power-layer.js` + `codeide-language-client.js` (Node). Aún NO conectado a tu `codeide-terminal` (ver pendientes).

| Archivo | Qué es |
|---|---|
| `codeide-mobile-api.js` | Núcleo: subconjunto de API `vscode` implementado por CodeIDE, ciclo de vida, aislamiento e instalación desde archivos en memoria. No equivale a la API completa oficial. |
| `codeide-web-worker.js` | Pegamento dentro del Worker (uno por plugin) |
| `codeide-web-host.js` | Lector de .vsix seguro, almacén, jaula, host con vigilante, límites y paneles |
| `codeide-device-adapter.js` | Capa 3: adapta IDE y paneles a teléfono/plegable/tableta/escritorio |
| `codeide-power-layer.js`, `codeide-language-client.js` | Nivel B (Node): `fs` acotado, procesos con permisos, LSP y clasificación preliminar de hosts. No son el Extension Host original de Code-OSS. |
| `ejemplo-plugin-companero/`, `companero-0.1.0.vsix` | Primer plugin real (personaje que camina, trepa, salta y cambia de ropa) |
| `demo-companero.html` + `build-demo.js` | Demo de un solo archivo (se regenera con `node build-demo.js`) |

## Qué se probó de verdad
- **Chromium real** (pantalla de teléfono 393×851): instalar → iniciar → panel → personaje animado → mensajes panel⇄plugin → persistencia → **sin internet** → jaula sin red/cookies/storage/base de la app. 19/19.
- **Workers reales** (Node): cuelgue (bucle infinito), inundación de llamadas, plugin que falla, `activate()` que nunca termina, paneles ajenos, mensajes gigantes, permisos que se recuerdan, actualización que conserva el estado. 52/52.
- **ZIP/VSIX hostil:** CRC alterado, `../`, rutas absolutas, cifrado, truncado, bomba zip, demasiados archivos, tamaño total. 
- Bugs reales encontrados y corregidos en esta ronda: `deactivate()` nunca se llamaba; `CodeActionKind` mal definido; patrones glob sin `{a,b}`; adaptador de pantalla se caía con valores raros; archivos vacíos en ZIP; temporizador "Illegal invocation" (solo ocurre en navegador real); lista duplicada en la demo.

## NO probado todavía (léelo)
- **Android WebView / Capacitor** y **iOS (WKWebView)**: solo se probó Chromium de escritorio con pantalla de teléfono simulada. Crear un Worker dentro de un iframe sandbox varía entre motores; la demo lo dirá en el Registro.
- **Plugins reales de Open VSX:** no hay una matriz de compatibilidad real todavía. El Compañero y los plugins de prueba no demuestran compatibilidad general con el catálogo. Los módulos Node como `child_process` no están disponibles en el Nivel A.
- Descargar de Open VSX desde la página puede fallar por CORS; en Capacitor hay un plugin de HTTP nativo que lo evita.
- Seguridad: la jaula (iframe sandbox + CSP + Worker) es defensa en profundidad, no aislamiento infalible; el vigilante limita cuelgues e inundación, no garantiza un límite duro de memoria. SHA-256 identifica el paquete, pero no demuestra quién lo publicó ni sustituye una firma verificable.

## Pendientes principales
1. Probar `demo-companero.html` en tu teléfono (Android WebView) y en una tableta.
2. Integrar en tu app principal (necesito acceso; y revisar el plugin que se queda "esperando" al crearlo).
3. Nivel B: método nuevo en `TerminalPlugin.java` con tuberías limpias (no PTY) y comprobar si Alpine trae Node (`node -v`).
4. Flujo de publicación para tus usuarios: revisión, huella, versiones, firma.
5. Extensión propia de CodeIDE para un personaje que salga del panel y camine por toda la pantalla (no existe en la API de VS Code).


## Actualización de compatibilidad y seguridad (v0.4.1-dev)

- `classifyExtension(manifest, availableHosts)` ahora distingue `main`, `browser` y declarativas, prioriza Node cuando ambos entrypoints existen y Node está disponible, y usa Browser como fallback solo cuando corresponde.
- La clasificación conserva `extensionDependencies` y `extensionPack` por separado; no los confunde.
- `WebHost.install()` ahora calcula SHA-256 tanto para VSIX/ZIP como para paquetes entregados como mapa de archivos. Si no puede calcular una huella de 64 caracteres hexadecimales, cancela con `HASH_UNAVAILABLE`.
- La huella es un identificador de integridad del contenido recibido; por sí sola NO autentica al publicador ni acredita que el código sea seguro.
- `correr-todo.js` comprueba que exista el ejecutable Chromium de Playwright antes de lanzar la prueba de navegador. Si falta, la marca como omitida y no como fallo de las suites principales.
- Se corrigieron afirmaciones anteriores: CodeIDE implementa un subconjunto de la API de VS Code; no tiene aún el Extension Host original de Code-OSS ni compatibilidad universal con Open VSX.

## Estado real de esta versión de desarrollo

- Pendiente: ejecutar el Extension Host original de Code-OSS en Android ARM64 y conectarlo a la interfaz CodeIDE.
- Pendiente: probar en Android WebView/Capacitor real.
- Pendiente: resolver semver completo de `engines.vscode` con una biblioteca compatible y pruebas de rangos.
- Pendiente: compatibilidad de módulos nativos Android, Node-API y ejecutables externos.
- Pendiente: matriz de pruebas de extensiones reales de Open VSX, por categoría y versión.
- Pendiente: firma del publicador, verificación de firma, permisos declarativos y revisión del catálogo.


## Actualización v0.4.2-dev — selección real de host e identidad del paquete

- `ExtensionRuntime` ahora recibe `availableHosts` y decide el entrypoint antes de resolverlo: `main` si Node está disponible; `browser` como alternativa cuando Node no está disponible y existe host web; `declarative` cuando no hay entrada ejecutable; `unavailable` cuando no existe un host apto.
- El fallback Browser se ejecuta exclusivamente mediante `host.browserExtensions.activate`; nunca se ejecuta un `browser` entrypoint como CommonJS/Node. Para paquetes instalados desde archivos en memoria, se entrega también el mapa de archivos al host web.
- Si no existe host compatible, la extensión queda en `requires-runtime` y la activación devuelve `CAPABILITY_UNAVAILABLE`.
- Toda instalación del ExtensionRuntime calcula y conserva `sha256`: directorio, archivos en memoria y VSIX después de extraerlo. La identidad se calcula sobre rutas y bytes ordenados de forma determinista.
- El cálculo fallido cancela el registro (`HASH_UNAVAILABLE`). Los paquetes de directorio rechazan enlaces simbólicos y tienen límites configurables `maxPackageFiles` (10.000 por defecto) y `maxPackageBytes` (100 MiB por defecto).
- La huella identifica el contenido, pero no autentica al publicador ni sustituye una firma digital.
- Se añadieron pruebas de selección Node/Browser, fallback ejecutado, hash de directorio y cancelación ante fallo de SHA-256.
- Suite actual: 253 pruebas automatizadas superadas. La prueba de navegador Chromium sigue omitida por falta del ejecutable; Android WebView/Capacitor y Code-OSS ARM64 continúan pendientes.

### Nota de integración

`availableHosts` debe describir los hosts realmente conectados. En Node, el host Node se detecta automáticamente; en un entorno web, `node` debe permanecer desactivado salvo que exista un runtime Node real. `web` debe activarse únicamente cuando `host.browserExtensions.activate` esté conectado. Las pruebas pueden inyectar capacidades explícitas para simular cada configuración.
