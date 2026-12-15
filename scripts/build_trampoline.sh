#!/usr/bin/env bash
# Compiles Desktop's credential/askpass trampolines and ssh wrapper for Android (arm64) with the NDK.
#   build_trampoline.sh <upstream-dir> <usr-staging-dir>
set -euo pipefail
UP="$(cd "$1" && pwd)"
USR="$(mkdir -p "$2" && cd "$2" && pwd)"
SRC="$UP/vendor/desktop-trampoline"

NDK="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}"
if [ -z "$NDK" ] || [ ! -d "$NDK" ]; then
  SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/usr/local/lib/android/sdk}}"
  NDK="$(ls -d "$SDK"/ndk/* 2>/dev/null | sort -V | tail -n1)"
fi
CC="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android26-clang"
[ -x "$CC" ] || { echo "NDK compiler not found at $CC" >&2; exit 1; }

CFLAGS="-O2 -fPIE -pie -Wall -D_FORTIFY_SOURCE=1 -fstack-protector-strong -I$SRC/include"
mkdir -p "$USR/bin"
"$CC" $CFLAGS "$SRC/src/desktop-trampoline.c" "$SRC/src/socket.c" -o "$USR/bin/desktop-askpass-trampoline"
"$CC" $CFLAGS -DCREDENTIAL_HELPER "$SRC/src/desktop-trampoline.c" "$SRC/src/socket.c" -o "$USR/bin/desktop-credential-helper-trampoline"
"$CC" $CFLAGS "$SRC/src/ssh-wrapper.c" -o "$USR/bin/ssh-wrapper"
# git runs "credential.helper=desktop" as the program git-credential-desktop
cp "$USR/bin/desktop-credential-helper-trampoline" "$USR/bin/git-credential-desktop"
chmod 755 "$USR"/bin/git-credential-desktop "$USR"/bin/desktop-askpass-trampoline "$USR"/bin/desktop-credential-helper-trampoline "$USR"/bin/ssh-wrapper
echo "trampolines built with $CC"
