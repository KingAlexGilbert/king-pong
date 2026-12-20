#!/bin/sh
# The Debian and AppImage trees use the same game, launcher and icon.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
dest=${1:?Supply the package staging directory}
mkdir -p "$dest/usr/bin" "$dest/usr/lib/king-pong" "$dest/usr/share/king-pong" \
  "$dest/usr/share/applications" "$dest/usr/share/icons/hicolor/256x256/apps" "$dest/usr/share/pixmaps"

install -m 0755 "$root/src/king-pong" "$dest/usr/bin/king-pong"
install -m 0755 "$root/src/king-pong.py" "$dest/usr/lib/king-pong/king-pong.py"
install -m 0644 "$root/src/king_pong_lan.py" "$root/src/king_pong_audio.py" "$dest/usr/lib/king-pong/"
install -m 0644 "$root/assets/index.html" "$dest/usr/share/king-pong/index.html"

# Cinnamon uses the absolute pixmap path. Hard links keep one copy of the icon.
icon="$dest/usr/share/pixmaps/king-pong.png"
install -m 0644 "$root/assets/king-pong.png" "$icon"
ln "$icon" "$dest/usr/share/icons/hicolor/256x256/apps/king-pong.png"
