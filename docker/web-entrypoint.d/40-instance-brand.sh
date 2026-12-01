#!/bin/sh
# One image serves every instance. INSTANCE picks the files copied to /assets/.
set -eu
instance="${INSTANCE:-osm_lat}"
source="/usr/share/nginx/instances/${instance}"
target="/usr/share/nginx/html/assets"
if [ ! -d "$source" ]; then
  echo "No brand files for ${instance}" >&2
  exit 0
fi
mkdir -p "$target"
cp -f "$source"/* "$target"/
