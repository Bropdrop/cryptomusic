#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p static/vendor
for face in bricolage-grotesque dm-sans; do
    root=node_modules/@fontsource-variable/$face
    cp "$root/files/$face-latin-wght-normal.woff2" "static/vendor/$face.woff2"
    cp "$root/LICENSE" "static/vendor/$face-LICENSE.txt"
done
cp node_modules/qrcode-generator/dist/qrcode.mjs static/vendor/qr.js
