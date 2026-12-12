# SearXNG oficial, SIN modificar (licencia AGPL-3.0). Solo se le añade nuestra configuración.
FROM searxng/searxng:latest
COPY settings.yml /etc/searxng/settings.yml
# Render pasa el puerto en $PORT (por defecto 10000); SearXNG escucha en BIND_ADDRESS.
ENV BIND_ADDRESS=0.0.0.0:10000
EXPOSE 10000
