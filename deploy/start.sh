#!/bin/sh
# Starts MITHRA inside the container (see Dockerfile).
set -e

# A hosting service may attach the disk as root. Hand the data folder to the ordinary "node" user, then run as that user.
if [ "$(id -u)" = "0" ]; then
  data_dir=$(dirname "${PLATFORM_DB:-/data/mithra.db}")
  mkdir -p "$data_dir"
  chown -R node:node "$data_dir"
  export HOME=/home/node
  exec setpriv --reuid=node --regid=node --init-groups sh "$0"
fi

# Render tells the service its own address. Your own domain, set as PUBLIC_URL, wins.
: "${PUBLIC_URL:=${RENDER_EXTERNAL_URL:-}}"
: "${MAPPLS_PROXY_ALLOWED_ORIGINS:=$PUBLIC_URL}"
export PUBLIC_URL MAPPLS_PROXY_ALLOWED_ORIGINS

exec node server/index.ts --serve-web
