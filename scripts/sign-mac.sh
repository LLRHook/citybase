#!/usr/bin/env bash
# Signs the app package-mac.sh made, has Apple check it, and zips it again: scripts/sign-mac.sh <out folder>
# Needs MAC_CERT (base64 .p12), MAC_CERT_PASSWORD, NOTARY_KEY (.p8 text), NOTARY_KEY_ID and NOTARY_ISSUER.
set -euo pipefail
: "${MAC_CERT:?}" "${MAC_CERT_PASSWORD:?}" "${NOTARY_KEY:?}" "${NOTARY_KEY_ID:?}" "${NOTARY_ISSUER:?}"
out=$1; app=$out/Citybase.app; zip=$out/citybase-mac.zip
umask 077
tmp=$(mktemp -d); keychain=$tmp/sign.keychain-db
before=(); while IFS= read -r k; do before+=("$k"); done < <(security list-keychains -d user | sed 's/^ *"//; s/"$//')
trap 'security list-keychains -d user -s "${before[@]}"; security delete-keychain "$keychain" 2>/dev/null || true; rm -rf "$tmp"' EXIT

printf %s "$MAC_CERT" | base64 -D > "$tmp/cert.p12"
printf '%s\n' "$NOTARY_KEY" > "$tmp/key.p8"
pass=$(openssl rand -hex 24)
security create-keychain -p "$pass" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$pass" "$keychain"
security import "$tmp/cert.p12" -k "$keychain" -P "$MAC_CERT_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple: -s -k "$pass" "$keychain" > /dev/null
security list-keychains -d user -s "$keychain" "${before[@]}"
id=$(security find-identity -v -p codesigning "$keychain" | awk '/Developer ID Application/ { print $2; exit }')
[ -n "$id" ] || { echo "no Developer ID Application certificate in MAC_CERT" >&2; exit 1; }

codesign --force --options runtime --timestamp --keychain "$keychain" --sign "$id" "$app"
codesign --verify --strict "$app"
rm -f "$zip"; ditto -c -k --keepParent "$app" "$zip"
key=(--key "$tmp/key.p8" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER")
xcrun notarytool submit "$zip" "${key[@]}" --wait --timeout 20m --output-format json > "$tmp/result.json"
if [ "$(plutil -extract status raw "$tmp/result.json")" != Accepted ]; then
  xcrun notarytool log "$(plutil -extract id raw "$tmp/result.json")" "${key[@]}"; exit 1
fi
# The approval travels inside the app, so it opens without a connection too.
xcrun stapler staple "$app"
rm "$zip"; ditto -c -k --keepParent "$app" "$zip"
spctl --assess --type execute --verbose "$app"
