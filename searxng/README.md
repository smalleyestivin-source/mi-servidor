# Buscador SearXNG

Servicio aparte en Render que usa [SearXNG](https://github.com/searxng/searxng) (AGPL-3.0, sin modificar).

- Render: servicio Docker, `dockerfilePath=./searxng/Dockerfile`, `dockerContext=./searxng`.
- Variable obligatoria: `SEARXNG_SECRET` (texto largo y aleatorio).
- En `mi-servidor-v2` se activa con `SEARXNG_URLS=https://<este-servicio>.onrender.com/search`.
- Si se modifica el código de SearXNG (no solo esta configuración), la AGPL obliga a publicar esos cambios.
