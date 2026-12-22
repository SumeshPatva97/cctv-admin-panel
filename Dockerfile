# syntax=docker/dockerfile:1

# Base images are pinned by version tag and digest (verified against the registry). Bump both
# together — Dependabot proposes the update — and let CI rebuild and rescan.
ARG NODE_IMAGE=node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0
# Official nginx (slim: no njs/xslt/geoip/image-filter modules), run unprivileged below.
# The former base nginxinc/nginx-unprivileged is archived upstream and no longer patched.
ARG NGINX_IMAGE=nginx:1.30.9-alpine3.24-slim@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682

# ---- build -------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# Public build-time configuration. VITE_* values are embedded in the browser bundle:
# never pass secrets here.
ARG VITE_API_BASE_URL=http://localhost:4000/api/v1
ARG VITE_APP_NAME="CCTV Admin Panel"
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_APP_NAME=${VITE_APP_NAME} \
    VITE_ENABLE_MOCKS=false

RUN npm run build

# ---- runtime -----------------------------------------------------------------------------
# Only the static build output reaches this stage: no Node.js, no sources, no node_modules.
FROM ${NGINX_IMAGE} AS runtime

# Main configuration for an unprivileged nginx: no `user` directive, pid and temporary files
# under /tmp (the only writable place when the container runs with a read-only root
# filesystem), logs to the container's stdout/stderr without query strings.
COPY <<'EOF' /etc/nginx/nginx.conf
worker_processes auto;
error_log /dev/stderr notice;
pid /tmp/nginx.pid;

events {
    worker_connections 1024;
}

http {
    include       /etc/nginx/mime.types;
    default_type  application/octet-stream;

    client_body_temp_path /tmp/client_temp;
    proxy_temp_path       /tmp/proxy_temp;
    fastcgi_temp_path     /tmp/fastcgi_temp;
    uwsgi_temp_path       /tmp/uwsgi_temp;
    scgi_temp_path        /tmp/scgi_temp;

    log_format main '$remote_addr [$time_iso8601] "$request_method $uri" $status $body_bytes_sent "$http_user_agent"';
    access_log /dev/stdout main;

    sendfile on;
    keepalive_timeout 65s;
    server_tokens off;

    include /etc/nginx/conf.d/*.conf;
}
EOF

# `apk upgrade`: security fixes of OS packages published after the base image was built (the
# image scan in CI gates on them). The site configuration is rendered into conf.d by the
# entrypoint at start, as uid 101.
RUN apk upgrade --no-cache \
 && rm -f /etc/nginx/conf.d/default.conf \
 && chown -R 101:101 /etc/nginx/conf.d

# Origins the browser may connect to, substituted into the Content-Security-Policy when the
# container starts: the API (https), its Socket.IO endpoint (wss) and the media gateway (WHEP).
# Example: -e CSP_CONNECT_SRC="https://api.example.com wss://api.example.com https://stream.example.com"
ENV CSP_CONNECT_SRC="http://localhost:4000 ws://localhost:4000 http://localhost:8889"

# Rendered to /etc/nginx/conf.d/default.conf by the image's envsubst entrypoint.
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html

LABEL org.opencontainers.image.title="cctv-admin-panel" \
      org.opencontainers.image.description="CCTV operations + workforce attendance CRM — web application"

# uid/gid of the image's "nginx" user, numeric so that orchestrators can verify non-root.
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
# The base image stops nginx with SIGQUIT (graceful: in-flight requests finish).
