#!/usr/bin/env bash
# Makes a built AppImage run on distributions newer than the one it was built on.
# Usage: linux-appimage-compat.sh Harbor_x.y.z_arch.AppImage (rewritten in place; needs squashfs-tools)
set -euo pipefail

image="$(readlink -f "$1")"
work="$(mktemp -d "$(dirname "$image")/compat.XXXXXX")"
trap 'rm -rf "$work"' EXIT
cd "$work"

chmod +x "$image"
offset="$("$image" --appimage-offset)"
unsquashfs -quiet -no-progress -o "$offset" -d root "$image"

# The system's Mesa needs its own libwayland-client: with an older bundled one EGL cannot start and
# the window stays black. The system's /bin/sh may likewise need a newer readline.
rm -f root/usr/lib/libwayland-client.so* root/usr/lib/libreadline.so*

# Files staged under a strict umask would be unreadable for every user but the builder.
chmod -R a+rX,u+w root

head -c "$offset" "$image" > repacked
mksquashfs root root.squashfs -root-owned -noappend -comp zstd -Xcompression-level 19 -b 1M -quiet -no-progress
cat root.squashfs >> repacked
chmod 755 repacked
mv repacked "$image"
