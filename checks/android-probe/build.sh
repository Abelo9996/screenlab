#!/bin/bash
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
[[ "${TEST_DEVICE:?}" =~ ^emulator-[0-9]+$ ]]
src="$PWD/checks/android-probe"
temp=$(mktemp -d "$RUNNER_TEMP/probe.XXXXXXXX")
trap 'rm -rf "$temp"' EXIT
cd "$temp"
tools=$(ls -d "$ANDROID_HOME"/build-tools/[0-9]* | sort -V | tail -1)
sdk=$(ls -d "$ANDROID_HOME"/platforms/android-[0-9]*/android.jar | sort -V | tail -1)
export PATH="$tools:$PATH"
mkdir classes
javac -encoding UTF-8 -source 8 -target 8 -cp "$sdk" -d classes "$src/Probe.java"
d8 --lib "$sdk" --min-api 29 classes/org/example/screenlabprobe/*.class
aapt2 link -I "$sdk" --manifest "$src/AndroidManifest.xml" -o probe.apk
zip -q probe.apk classes.dex
zipalign 4 probe.apk aligned.apk
keytool -genkeypair -keystore probe.p12 -storepass disposable -alias probe -dname CN=Probe -keyalg RSA -validity 1
apksigner sign --ks probe.p12 --ks-pass pass:disposable aligned.apk
adb -s "$TEST_DEVICE" install aligned.apk
echo screenlab-check > screenlab-check.txt
adb -s "$TEST_DEVICE" push screenlab-check.txt /sdcard/Download/
adb -s "$TEST_DEVICE" shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/screenlab-check.txt
