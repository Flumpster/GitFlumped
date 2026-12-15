#!/usr/bin/env bash
# Compiles the small native library behind the in-app terminal (libtermux.so, from Termux) for
# Android arm64 with the NDK.
#   build_terminal_lib.sh <jniLibs-dir>
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$(mkdir -p "$1/arm64-v8a" && cd "$1/arm64-v8a" && pwd)"

NDK="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}"
if [ -z "$NDK" ] || [ ! -d "$NDK" ]; then
  SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/usr/local/lib/android/sdk}}"
  NDK="$(ls -d "$SDK"/ndk/* 2>/dev/null | sort -V | tail -n1)"
fi
CC="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android26-clang"
[ -x "$CC" ] || { echo "NDK compiler not found at $CC" >&2; exit 1; }

"$CC" -std=c11 -Os -fPIC -shared -fno-stack-protector -Wl,--gc-sections -Wl,-z,max-page-size=16384 \
  "$HERE/../android/native/termux.c" -o "$OUT/libtermux.so"
echo "terminal library built: $OUT/libtermux.so"
