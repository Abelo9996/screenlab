#!/bin/bash
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
id="${TEST_DEVICE:?}"
bundle=org.example.ScreenlabPermissionProbe
app="$RUNNER_TEMP/PermissionProbe.app"
mkdir -p "$app"
cat > "$app/Info.plist" <<PLIST
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$bundle</string>
<key>CFBundleName</key><string>PermissionProbe</string>
<key>CFBundleExecutable</key><string>PermissionProbe</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSMicrophoneUsageDescription</key><string>Test permission state without recording.</string>
<key>UILaunchScreen</key><dict/>
</dict></plist>
PLIST
xcrun --sdk iphonesimulator swiftc -parse-as-library -target "$(uname -m)-apple-ios17.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" checks/permission-probe.swift -o "$app/PermissionProbe"
codesign --force --sign - "$app"
xcrun simctl install "$id" "$app"
dir=$(xcrun simctl get_app_container "$id" "$bundle" data)
for request in grant deny reset; do
  case "$request" in
    grant) expected=granted ;;
    deny) expected=denied ;;
    reset) expected=prompt ;;
  esac
  node --input-type=module - "$bundle" "$request" "$expected" <<'JS'
import assert from 'node:assert/strict';
import { Native } from './lib/native.js';
const [bundle,value,expected]=process.argv.slice(2);
const d=new Native('ios:'+process.env.TEST_DEVICE+':'+bundle);
const result=await d.act({action:'permission',target:'ios',text:'microphone',value}).catch(e=>{
  if (value!=='deny'||e.permission?.enforcement!=='not testable here') throw e;
  return e.permission;
});
assert.equal(result.state,expected);
if(value==='deny')assert.equal(result.enforcement,'not testable here');
console.log('Screenlab authorization',result);
JS
  rm -f "$dir/Documents/permission.txt"
  xcrun simctl launch --terminate-running-process "$id" "$bundle"
  for attempt in {1..60}; do
    if test -f "$dir/Documents/permission.txt"; then break; fi
    sleep 1
  done
  state=$(cat "$dir/Documents/permission.txt")
  echo "$request app reports $state"
  test "$state" = "$expected"
done
