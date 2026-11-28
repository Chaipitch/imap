#!/usr/bin/env bash
# Builds out/DolphinNav.apk without Gradle.
# Needs (Ubuntu): sudo apt install aapt apksigner dalvik-exchange zipalign android-sdk-platform-23 default-jdk
set -euo pipefail
cd "$(dirname "$0")"
ANDROID_JAR=${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}
OUT=out
rm -rf "$OUT" && mkdir -p "$OUT/classes" "$OUT/gen"

# 1. resources -> R.java
aapt package -f -m -J "$OUT/gen" -M AndroidManifest.xml -S res -I "$ANDROID_JAR"

# 2. compile Java 8 bytecode against android.jar
javac -nowarn -source 8 -target 8 -encoding UTF-8 -bootclasspath "$ANDROID_JAR" \
  -d "$OUT/classes" $(find src "$OUT/gen" -name '*.java')

# 3. dex
dalvik-exchange --dex --output="$OUT/classes.dex" "$OUT/classes"

# 4. package resources + assets, add dex
aapt package -f -M AndroidManifest.xml -S res -A assets -I "$ANDROID_JAR" -F "$OUT/unsigned.apk"
(cd "$OUT" && aapt add unsigned.apk classes.dex >/dev/null)

# 5. align + sign (keep release.keystore: updates must use the same key)
if [ ! -f release.keystore ]; then
  keytool -genkeypair -keystore release.keystore -alias dolphin -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass dolphinnav -keypass dolphinnav -dname "CN=Dolphin Nav"
fi
zipalign -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
apksigner sign --ks release.keystore --ks-pass pass:dolphinnav --key-pass pass:dolphinnav \
  --out "$OUT/DolphinNav.apk" "$OUT/aligned.apk"
apksigner verify "$OUT/DolphinNav.apk" && echo "Built $OUT/DolphinNav.apk"
