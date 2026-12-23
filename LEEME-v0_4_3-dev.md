# CodeIDE Engine v0.4.3-dev

Esta carpeta contiene la iteración de desarrollo sobre `v0.4.2-dev`.

## Ejecutar pruebas

Requiere Node.js:

```bash
node correr-todo.js
```

Resultado validado durante esta iteración: **262/262 pruebas automatizadas aprobadas**. La prueba Chromium se omite si Playwright y Chromium no están instalados.

## Archivos importantes

- `CAMBIOS-v0_4_3-dev.md`: resumen de cambios y pruebas.
- `AUDITORIA-SEGURIDAD-v0_4_3-dev.md`: correcciones y riesgos pendientes.
- `test-permissions.js`: pruebas específicas del Permission Broker.

## Importante

Esta es una versión `-dev`, no una certificación de seguridad. La ejecución de extensiones Node sigue teniendo rutas en proceso que necesitan aislamiento real antes de admitir código no confiable.
