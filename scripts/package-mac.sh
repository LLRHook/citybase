#!/usr/bin/env bash
# Makes Citybase.app and zips it: scripts/package-mac.sh <out folder> [target...]
# With no targets it builds for this Mac only. Set SIGN_AS to sign with a certificate.
set -euo pipefail
cd "$(dirname "$0")/.."
out=$1; shift
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
app=$out/Citybase.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"

export MACOSX_DEPLOYMENT_TARGET=13.0
built=()
if [ $# -eq 0 ]; then cargo build --locked --release; built=(target/release/citybase); fi
for t in "$@"; do cargo build --locked --release --target "$t"; built+=("target/$t/release/citybase"); done
lipo -create "${built[@]}" -output "$app/Contents/MacOS/citybase"
cp assets/icon.icns "$app/Contents/Resources/icon.icns"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Citybase</string>
  <key>CFBundleIdentifier</key><string>com.llrhook.citybase</string>
  <key>CFBundleExecutable</key><string>citybase</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
plutil -lint -s "$app/Contents/Info.plist"
codesign --force --options runtime --sign "${SIGN_AS:--}" "$app"
codesign --verify --strict "$app"
ditto -c -k --keepParent "$app" "$out/citybase-mac.zip"
lipo -info "$app/Contents/MacOS/citybase"
