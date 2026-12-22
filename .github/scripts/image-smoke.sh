#!/usr/bin/env bash
# Starts the production image with the hardening flags of the production stack and checks
# what it serves. GitHub Actions annotations carry the diagnostics (readable without log access).
#   bash .github/scripts/image-smoke.sh <image>
set -Euo pipefail
IMAGE=${1:?image}
NAME=web-smoke
CSP_ORIGINS="https://api.cctv.test wss://api.cctv.test https://stream.cctv.test"
failures=()
fail() { echo "FAIL: $*"; failures+=("$*"); }

finish() {
  if [ "${#failures[@]}" -gt 0 ]; then
    body=$(printf '%s\n' "${failures[@]}" | cut -c1-300 | sed 's/%/%25/g' | awk 'BEGIN{ORS="%0A"} {print}')
    echo "::error title=Web image smoke: failed checks::${body}"
    logs=$(docker logs "$NAME" 2>&1 | tail -n 25 | cut -c1-300 | sed 's/%/%25/g' | awk 'BEGIN{ORS="%0A"} {print}')
    echo "::error title=Web image smoke: container log::${logs}"
  fi
  docker rm -f "$NAME" > /dev/null 2>&1 || true
  [ "${#failures[@]}" -eq 0 ]
}
trap finish EXIT

user=$(docker run --rm --entrypoint id "$IMAGE" -u)
[ "$user" != "0" ] && echo "ok   image user is uid $user" || fail "image runs as root"

if docker run --rm --entrypoint sh "$IMAGE" -c 'ls -A /usr/share/nginx/html | grep -E "^\.env|^src$|^node_modules$|\.map$|mockServiceWorker"'; then
  fail "unexpected files in the web root (.env, sources, node_modules, source maps or the mock worker)"
fi

docker run -d --name "$NAME" --read-only --tmpfs /tmp \
  --tmpfs /etc/nginx/conf.d:uid=101,gid=101,mode=0755 \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -e "CSP_CONNECT_SRC=$CSP_ORIGINS" -p 127.0.0.1:8080:8080 "$IMAGE" > /dev/null || { fail "container did not start"; exit 1; }

for _ in $(seq 1 30); do
  curl -fsS -o /dev/null http://127.0.0.1:8080/healthz 2> /dev/null && break
  sleep 1
done

status() { curl -sS -o /tmp/body -D /tmp/headers -w '%{http_code}' "$@"; }
expect() { # <name> <status> <curl args…>
  local name=$1 want=$2 got
  shift 2
  got=$(status "$@" 2> /dev/null) || got=curl-error
  [ "$got" = "$want" ] && echo "ok   $name → $got" || fail "$name: expected $want, got $got"
}
header() { # <name> <regex>
  grep -Eiq "$2" /tmp/headers && echo "ok   $1" || fail "$1: no header matching /$2/"
}

expect "health probe" 200 http://127.0.0.1:8080/healthz
expect "index" 200 http://127.0.0.1:8080/
header "CSP connect-src comes from CSP_CONNECT_SRC" "^content-security-policy: .*connect-src 'self' https://api\.cctv\.test wss://api\.cctv\.test https://stream\.cctv\.test;"
header "CSP forbids inline and foreign scripts" "^content-security-policy: .*script-src 'self';"
header "CSP forbids framing" "^content-security-policy: .*frame-ancestors 'none'"
header "nosniff" '^x-content-type-options: nosniff'
header "frame options" '^x-frame-options: DENY'
header "referrer policy" '^referrer-policy: '
header "index.html is revalidated" '^cache-control: no-cache'
if grep -Eiq '^server: nginx/' /tmp/headers; then fail "nginx version is disclosed"; fi
grep -q '<div id="root"' /tmp/body || fail "index.html is not the application shell"
if grep -Eq "<script[^>]*>[^<]" /tmp/body; then fail "index.html contains an inline script (blocked by the CSP)"; fi

expect "deep link falls back to index.html" 200 http://127.0.0.1:8080/attendance/team
expect "missing hashed asset is a real 404" 404 http://127.0.0.1:8080/assets/missing-0000.js
expect "dotfiles are not served" 403 http://127.0.0.1:8080/.env
expect "mock service worker is not shipped" 200 http://127.0.0.1:8080/mockServiceWorker.js
if grep -q 'Mock Service Worker' /tmp/body; then fail "mockServiceWorker.js is part of the production image"; fi

asset=$(docker exec "$NAME" sh -c 'ls /usr/share/nginx/html/assets | grep -m1 "\.js$"')
expect "hashed asset" 200 "http://127.0.0.1:8080/assets/$asset"
header "hashed assets are immutable" '^cache-control: public, max-age=31536000, immutable'

docker exec "$NAME" nginx -t > /tmp/nginx-t.txt 2>&1 && echo "ok   nginx -t" || fail "nginx -t: $(tail -n 3 /tmp/nginx-t.txt | tr '\n' ' ')"
health=$(docker inspect -f '{{.State.Health.Status}}' "$NAME" 2> /dev/null || echo none)
echo "container health: $health"

start=$(date +%s)
docker stop -t 15 "$NAME" > /dev/null
code=$(docker inspect -f '{{.State.ExitCode}}' "$NAME")
took=$(( $(date +%s) - start ))
[ "$code" = "0" ] && [ "$took" -le 12 ] && echo "ok   stopped gracefully in ${took}s" || fail "container did not stop gracefully (exit $code after ${took}s)"
