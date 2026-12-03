#!/usr/bin/env python3
"""
Derive the DCS-T8000 console root password from its MAC address.

At boot the firmware (/bin/console_secure, run by dbd.sh) sets the root password
to a short hash of the factory MAC:

    input    = FactoryPassword + "+" + MacAddress + "\\n"
    digest   = md5_hex(input)                 # 32 lowercase hex chars
    password = digest[0:3] + digest[27:32]    # first 3 and last 5 hex chars

On the D-Link build FactoryPassword is empty, so the input is just "+<MAC>\\n".
MacAddress is the one stored in the pib partition (read it with `pibinfo
MacAddress` from a shell), formatted uppercase with colons. On some units that
differs from the MAC the network stack reports; if the result is rejected, use
the pib MAC and recompute.

Usage:
    python3 derive_password.py AA:BB:CC:DD:EE:FF
    python3 derive_password.py AABBCCDDEEFF
"""

import hashlib
import sys


def derive(mac, factory_password=""):
    mac = mac.strip().upper().replace("-", ":")
    if ":" not in mac and len(mac) == 12:
        mac = ":".join(mac[i:i + 2] for i in range(0, 12, 2))
    digest = hashlib.md5((factory_password + "+" + mac + "\n").encode()).hexdigest()
    return digest[0:3] + digest[27:32]


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(1)
    print(derive(sys.argv[1]))
