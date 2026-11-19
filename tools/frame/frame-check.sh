#!/bin/sh
# READ-ONLY frame check (Phase 5a). Only getprop/wm/dumpsys/id/ls-style reads. No writes.
# Usage: tools/frame/frame-check.sh <frame-ip>[:port]   (or "usb" for a USB-connected frame)
set -u
T="${1:?usage: frame-check.sh <frame-ip>[:5555] | usb}"
if [ "$T" = usb ]; then A="adb"; else
  case "$T" in *:*) ;; *) T="$T:5555";; esac
  adb connect "$T" | grep -q "^connected\|^already connected" || { echo "connect failed"; exit 1; }; A="adb -s $T"
fi
r() { printf '\n## %s\n' "$*"; $A shell "$@" 2>&1; }
r id
r getprop ro.product.model
r getprop ro.product.manufacturer
r getprop ro.build.display.id
r getprop ro.build.version.release
r getprop ro.build.version.sdk
r getprop ro.product.cpu.abi
r getprop ro.board.platform
r wm size
r wm density
r "dumpsys package com.android.webview | grep versionName"
r "pm list packages | grep -E 'waophoto|webview|firefox'"
r "cat /proc/meminfo | head -2"
r getprop service.adb.tcp.port
