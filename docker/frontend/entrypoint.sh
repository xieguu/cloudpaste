#!/bin/sh
# Modified for CloudPaste Next. See NOTICE and CHANGELOG.md.
set -eu
# Default to the same origin. Split deployments can supply a plain HTTP(S) origin.
url=${BACKEND_URL:-}
url=${url%/}
if [ -n "$url" ]; then
  if [ "$(printf '%s' "$url" | tr -d '\r\n')" != "$url" ] ||
     ! printf '%s\n' "$url" | grep -Eq '^https?://([A-Za-z0-9_.-]+|\[[0-9a-fA-F:]+\])(:[0-9]{1,5})?$'; then
    echo "BACKEND_URL must be an HTTP(S) origin without credentials or path" >&2
    exit 1
  fi
fi
printf 'window.appConfig = {backendUrl: "%s"};\n' "$url" > /usr/share/nginx/html/config.js
exec nginx -g 'daemon off;'
