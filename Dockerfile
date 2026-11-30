# syntax=docker/dockerfile:1

# Base images are pinned by version tag and digest. Bump both together (and re-run the
# container scan) when updating.
ARG NODE_IMAGE=node:24.22.3-alpine3.24@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.30.6-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03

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
FROM ${NGINX_IMAGE} AS runtime

# Origins the browser may connect to, substituted into the Content-Security-Policy when the
# container starts: the API (https), its Socket.IO endpoint (wss) and the media gateway (WHEP).
# Example: -e CSP_CONNECT_SRC="https://api.example.com wss://api.example.com https://stream.example.com"
ENV CSP_CONNECT_SRC="http://localhost:4000 ws://localhost:4000 http://localhost:8889"

# Rendered to /etc/nginx/conf.d/default.conf by the image's envsubst entrypoint.
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
