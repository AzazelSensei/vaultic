#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
swiftc -O vaultic-auth-helper.swift -o vaultic-auth-helper
echo "built: $(pwd)/vaultic-auth-helper"
codesign -dv vaultic-auth-helper 2>&1 | head -2
echo "install (as root, see README.md): sudo install -d -o root -g wheel -m 755 /usr/local/libexec/vaultic && sudo install -o root -g wheel -m 755 $(pwd)/vaultic-auth-helper /usr/local/libexec/vaultic/"
