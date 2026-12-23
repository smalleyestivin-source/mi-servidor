# CodeIDE Engine — Investigación de compatibilidad

**Base:** `CodeIDE-capas-v0_4_0.zip`  
**Rama de trabajo:** `v0.4.1-dev`  
**Objetivo:** máxima compatibilidad práctica con extensiones existentes, sin prometer ejecución universal ni debilitar los límites de seguridad.

## 1. Hallazgo principal: reutilizar el Extension Host real

La API propia actual es un subconjunto de la API VS Code. Mantenerla como única implementación obliga a reproducir manualmente miles de comportamientos y genera incompatibilidades acumulativas.

La ruta de mayor cobertura que merece un prototipo es incorporar el Extension Host de Code-OSS (MIT) dentro de una distribución móvil adaptada, manteniendo CodeIDE como interfaz, adaptador Android y capa de seguridad/experiencia móvil.

No se ha integrado todavía Code-OSS en este paquete. Esta versión contiene el análisis y correcciones preparatorias, no una integración funcional del host upstream.

## 2. Qué enseña VSCodroid

La arquitectura publicada de VSCodroid utiliza:

- Cliente web de VS Code dentro de Android WebView.
- Servidor VS Code local ejecutado por Node.js ARM64 nativo.
- Extension Host del servidor.
- Terminal y herramientas locales conectadas al servidor.
- Puente local HTTP/WebSocket y comunicación privada entre la app Android y el servidor.

Esto es una referencia técnica útil porque conserva gran parte del runtime real de Code-OSS en lugar de simular toda la API. Sus requisitos publicados incluyen Android 10/API 29, ARM64 y WebView moderno; la ficha también recomienda memoria suficiente y espacio libre. Los requisitos deben volver a verificarse en el momento de construir.

**Advertencia de seguridad:** la documentación de seguridad de VSCodroid describe el Extension Host Node ejecutándose como worker thread dentro del proceso servidor y reconoce que las extensiones no quedan aisladas del sistema de archivos/privilegios del proceso. Worker thread ayuda a reducir procesos Android, pero no constituye una frontera de seguridad. CodeIDE no debe copiar esa decisión como si fuera sandbox.

## 3. Tres hosts que deben tratarse por separado

La documentación oficial de VS Code distingue:

1. **Node Extension Host:** ejecuta `main`, permite APIs Node y procesos según el entorno.
2. **Web Extension Host:** ejecuta `browser` dentro de Web Worker; no ofrece módulos Node ni `child_process`.
3. **Remote Extension Host:** ejecuta Node en otra máquina/entorno remoto. No se considera disponible en CodeIDE hasta que exista un servicio remoto explícito y seguro.

### Selección de entrypoint

- `main` solamente: requiere Node.
- `browser` solamente: requiere Web Worker.
- `main` + `browser`: usar Node si existe; si no existe, usar Browser.
- Sin ambos: contribuciones declarativas; la utilidad depende de los contribution points implementados.

`extensionKind` expresa preferencia de ubicación (`ui` / `workspace`), no convierte un runtime ausente en disponible. La selección final debe considerar capacidades reales y ubicación del workspace.

## 4. Restricciones reales del Web Extension Host

Una extensión web no es una extensión Node dentro de un iframe. La documentación oficial indica, entre otras restricciones:

- La entrada es `browser`.
- El shim `require('vscode')` no es un cargador general de módulos.
- Los módulos Node y `child_process` no están disponibles.
- El código web normalmente debe empaquetarse para Worker.
- Los archivos del workspace pueden vivir en un sistema virtual y deben usarse las API de archivos de VS Code.
- `fetch` depende de CORS.
- LSP web puede ejecutarse en Web Worker mediante implementaciones browser del cliente/servidor.

Por eso CodeIDE debe conservar el Web Host como runtime ligero, pero no debe afirmar que cualquier VSIX con `browser` funcionará sin revisar sus dependencias y su empaquetado.

## 5. Dependencias, contribuciones y activación

La compatibilidad no se mide solo por si `activate()` arranca.

El gestor debe distinguir:

- `extensionDependencies`: dependencias requeridas para que otra extensión funcione.
- `extensionPack`: conjunto sugerido para instalar en grupo; no es equivalente a una dependencia obligatoria.
- `activationEvents`: activación diferida por comando, lenguaje, vista, archivo, etc.
- `contributes`: comandos, temas, grammars, snippets, vistas, menús, depuradores, tareas, notebooks y otros puntos.
- `engines.vscode`: rango semver que debe evaluarse con semver real; no comparar solamente la versión mínima.

Una ficha de compatibilidad debe separar instalación, resolución de dependencias, activación, funciones probadas y seguridad.

## 6. Node en Android

La ruta VSCodroid demuestra un patrón viable: Node ARM64 nativo y servidor local. Pero la compatibilidad de una extensión depende de sus dependencias:

- JavaScript puro suele ser el caso más portable.
- Paquetes Node-API/N-API pueden tener estabilidad ABI, pero el binario debe compilarse para Android y para las bibliotecas disponibles.
- Addons que dependen de APIs internas de V8 no tienen la misma garantía ABI.
- Ejecutables Linux glibc no son automáticamente ejecutables en Android/Bionic.
- Herramientas que dependen de shell, PTY, sockets, permisos especiales o rutas desktop requieren adaptación.

No instalar ni ejecutar binarios nativos desconocidos automáticamente. Se requiere procedencia, hash, firma cuando aplique, revisión de permisos y un entorno de ejecución separado.

## 7. Estrategia recomendada

### Ruta A — prototipo upstream (prioridad de investigación)

1. Elegir un commit/tag concreto de Code-OSS y registrar commit, versión, licencia y hashes.
2. Construir el servidor para Android ARM64 con Node compatible.
3. Ejecutar el servidor sin extensión de terceros.
4. Conectar la interfaz web a un endpoint local protegido por token de sesión y restringido a loopback.
5. Confirmar Extension Host, instalación Open VSX, activación y logs.
6. Probar cinco extensiones de referencia: declarativa, Browser, Node JS puro, Node+LSP y una que dependa de módulo nativo.
7. Comparar los resultados con CodeIDE v0.4.0.

### Ruta B — conservar el motor propio como compatibilidad adicional

- Mantener el Web Host para plugins ligeros, temas, recursos y extensiones propias.
- Mantener Power Layer como adaptador limitado para operaciones explícitamente autorizadas.
- No presentar la API propia como equivalente completa a VS Code.
- Utilizar el host upstream para cubrir los contratos oficiales que no convenga reimplementar.

### Ruta C — Marketplace federado

- Open VSX como fuente inicial de extensiones VS Code.
- Catálogo CodeIDE para plugins nativos de la plataforma, diseños, personajes, herramientas y extensiones de terceros.
- Metadatos de procedencia, versión, hash, licencia, runtime, permisos, dependencias y resultados de pruebas.
- No confundir un hash con una firma ni una instalación correcta con compatibilidad funcional.

## 8. Correcciones ya aplicadas en v0.4.1-dev

- Clasificación `main`/`browser` corregida para seleccionar Node cuando ambos existen y Node está disponible; Browser queda como fallback si Node no está disponible.
- La clasificación conserva `extensionDependencies` y `extensionPack` por separado.
- Instalación del Web Host exige SHA-256 calculable. Para mapas de archivos se calcula una huella determinista sobre nombres y bytes ordenados.
- El runner de pruebas verifica la existencia del ejecutable Chromium antes de ejecutar la suite de navegador.
- README corregido para no afirmar API completa ni compatibilidad general no demostrada.

## 9. No confundir estos conceptos

- **SHA-256:** identifica bytes; no verifica identidad del autor.
- **Firma digital:** permite verificar que el paquete corresponde a una clave confiable; requiere gestión de claves y revocación.
- **Sandbox iframe/Worker:** reduce capacidades web; no equivale a aislar un proceso Node.
- **Worker thread Node:** separa ejecución/concurrencia; comparte proceso y privilegios.
- **Compatibilidad de manifiesto:** indica que se reconoce el formato; no demuestra que las funciones se ejecuten.
- **Prueba de activación:** demuestra arranque; no demuestra que todas las contribuciones funcionen.

## 10. Fuentes principales

- VS Code — Extension Host: https://code.visualstudio.com/api/advanced-topics/extension-host
- VS Code — Web Extensions: https://code.visualstudio.com/api/extension-guides/web-extensions
- VS Code — Extension API: https://code.visualstudio.com/api
- VSCodroid — repositorio: https://github.com/rmyndharis/VSCodroid
- VSCodroid — documentación de arquitectura: https://github.com/rmyndharis/VSCodroid/tree/main/docs
- VSCodroid — seguridad: https://github.com/rmyndharis/VSCodroid/blob/main/docs/06-SECURITY.md
- Open VSX — CLI y registro: https://github.com/eclipse-openvsx/openvsx
- Code-OSS: https://github.com/microsoft/vscode
- Capacitor Android: https://capacitorjs.com/docs/android

## 11. Estado

Esta investigación aporta un camino de implementación, pero no sustituye las pruebas en un dispositivo Android real. El siguiente hito técnico es un prototipo aislado de Code-OSS + Node ARM64, sin migrar todavía la interfaz ni borrar el motor v0.4.0.


## Addendum v0.4.2-dev — implementación posterior

La rama de trabajo avanzó después de este informe. El ExtensionRuntime ahora selecciona el host con `availableHosts`, usa Browser como fallback solo si Node no está disponible y existe un host web conectado, y no ejecuta el entrypoint Browser por la ruta CommonJS. La selección sin host compatible produce `requires-runtime`.

También se centralizó el cálculo de SHA-256 del ExtensionRuntime para instalaciones desde directorio, archivos en memoria y VSIX extraídos. Los directorios rechazan enlaces simbólicos y tienen límites de archivos/tamaño. Un fallo de huella cancela el registro. Esta implementación no equivale a firmas digitales ni a autenticación del publicador.

La suite automatizada pasó 253 pruebas; Chromium real no se ejecutó por falta de su binario. No se ha integrado Code-OSS y no se han demostrado pruebas en Android WebView/Capacitor.
