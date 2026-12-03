#!/bin/bash
#
# Build the 1 MiB "userdata" partition image for the DCS-T8000 that enables
# persistent telnet. The firmware runs /opt/opt.local at boot
# (network_services.sh), and /opt is the userdata partition (mtd2).
#
# Flash the result on the device with:  flashcp -v userdata.sqfs /dev/mtd2
# or with a programmer, writing only the userdata region.
#
# Change the password in opt.local before you use this.
set -e

OUT="${1:-userdata.sqfs}"
W="$(mktemp -d)"

cat > "$W/opt.local" <<'EOF'
#!/bin/sh
# runs at boot on the DCS-T8000
case "$1" in
  start)
    echo "root:password" | /bin/busybox chpasswd   # set your own password
    pidof telnetd >/dev/null 2>&1 || /bin/busybox telnetd
    ;;
  stop)
    kill "$(pidof telnetd)" 2>/dev/null
    ;;
esac
EOF
chmod 755 "$W/opt.local"

# match the stock userdata filesystem: SquashFS v4, xz, 128 KiB blocks, root-owned
mksquashfs "$W" "$OUT" -comp xz -b 131072 -noappend -all-root -no-xattrs

rm -rf "$W"
echo "built $OUT ($(stat -c %s "$OUT") bytes). flashcp it to mtd2 (userdata)."
