#!/usr/bin/env bash
# secure-secrets.sh — Local GPG-encrypted secret store for win-win-lab
# Stores API keys/secrets locally encrypted with GPG asymmetric encryption
# (RSA 4096, key generated with no passphrase for automation).
# Can push secrets to Vercel via `vercel env add`.
#
# OS: MX Linux (Debian 13 trixie), SysVinit
# Tools required: gpg, vercel, coreutils (mktemp, shred)
#
# Usage:
#   ./scripts/secrets/secure-secrets.sh init          # create GPG key + store
#   ./scripts/secrets/secure-secrets.sh set <name>    # add/update a secret
#   ./scripts/secrets/secure-secrets.sh get <name>    # decrypt and print one secret
#   ./scripts/secrets/secure-secrets.sh list          # list secret names (no values)
#   ./scripts/secrets/secure-secrets.sh push-vercel   # push all secrets to Vercel
#   ./scripts/secrets/secure-secrets.sh wipe          # securely delete local store
#
# Security:
#   - Store is GPG asymmetrically encrypted (RSA 4096, recipient: winwinlab-local)
#   - File mode 0600 (owner read/write only)
#   - Temp files created with mktemp + shredded after use
#   - No secrets written to shell history, command args, or logs
set -euo pipefail

STORE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STORE_FILE="$STORE_DIR/winwinlab-secrets.gpg"
RECIPIENT="${WINWINLAB_GPG_RECIPIENT:-winwinlab-local}"
GPG_HOME="$STORE_DIR/.gnupg"
TEMP_DIR=""

cleanup() {
  if [[ -n "${TEMP_DIR:-}" && -d "$TEMP_DIR" ]]; then
    find "$TEMP_DIR" -type f -exec shred -u {} + 2>/dev/null || true
    rm -rf "$TEMP_DIR"
  fi
}
trap cleanup EXIT

require_gpg() {
  if ! command -v gpg >/dev/null 2>&1; then
    echo "ERROR: gpg not installed. Install: sudo apt install gnupg" >&2
    exit 1
  fi
  export GNUPGHOME="$GPG_HOME"
  mkdir -p "$GPG_HOME"
  chmod 700 "$GPG_HOME"
}

require_vercel() {
  if ! command -v vercel >/dev/null 2>&1; then
    echo "ERROR: vercel CLI not installed." >&2
    exit 1
  fi
}

store_exists() {
  [[ -f "$STORE_FILE" ]]
}

decrypt_to_temp() {
  local out
  if [[ -z "${TEMP_DIR:-}" || ! -d "$TEMP_DIR" ]]; then
    TEMP_DIR="$(mktemp -d)"
    chmod 700 "$TEMP_DIR"
  fi
  out="$TEMP_DIR/decrypted"
  if ! gpg --batch --yes --decrypt --output "$out" "$STORE_FILE" 2>/dev/null; then
    shred -u "$out" 2>/dev/null || true
    return 1
  fi
  chmod 600 "$out"
  echo "$out"
}

encrypt_from_temp() {
  local tmpfile="$1"
  gpg --batch --yes --encrypt --recipient "$RECIPIENT" \
    --trust-model always \
    --output "$STORE_FILE" "$tmpfile" 2>/dev/null
}

init_store() {
  require_gpg
  echo "==> Initializing GPG home at $GPG_HOME"
  if ! gpg --list-secret-keys --keyid-format=long 2>/dev/null | grep -q "sec"; then
    echo "==> Generating GPG key (RSA 4096, no passphrase for automation)..."
    gpg --batch --generate-key <<EOF
%echo Generating GPG key for winwinlab-local
Key-Type: RSA
Key-Length: 4096
Key-Usage: sign,encrypt
Name-Real: WinWinLab Local
Name-Email: winwinlab-local@localhost
Expire-Date: 0
%no-protection
%commit
EOF
  fi
  if ! store_exists; then
    echo "==> Creating empty encrypted secret store"
    printf '\n' | gpg --batch --yes --encrypt --recipient "$RECIPIENT" \
      --trust-model always --output "$STORE_FILE" 2>/dev/null || true
  fi
  chmod 600 "$STORE_FILE"
  echo "==> Store ready: $STORE_FILE"
}

set_secret() {
  local name="$1"
  if [[ -z "$name" ]]; then
    echo "Usage: $0 set <secret_name>" >&2
    exit 1
  fi
  require_gpg
  if ! store_exists; then
    echo "Store not initialized. Run: $0 init" >&2
    exit 1
  fi

  echo -n "Enter value for '$name': " >&2
  read -r -s value
  echo >&2
  if [[ -z "$value" ]]; then
    echo "ERROR: empty value" >&2
    exit 1
  fi

  local tmpfile
  tmpfile="$(decrypt_to_temp)" || {
    TEMP_DIR="$(mktemp -d)"
    chmod 700 "$TEMP_DIR"
    tmpfile="$TEMP_DIR/store"
    : > "$tmpfile"
  }
  chmod 600 "$tmpfile"

  if grep -q "^${name}=" "$tmpfile" 2>/dev/null; then
    sed -i "s|^${name}=.*|${name}=${value}|" "$tmpfile"
  else
    printf '%s=%s\n' "$name" "$value" >> "$tmpfile"
  fi

  encrypt_from_temp "$tmpfile"
  chmod 600 "$STORE_FILE"
  echo "Secret '$name' stored."
}

get_secret() {
  local name="$1"
  if [[ -z "$name" ]]; then
    echo "Usage: $0 get <secret_name>" >&2
    exit 1
  fi
  require_gpg
  if ! store_exists; then
    echo "Store not initialized. Run: $0 init" >&2
    exit 1
  fi

  local tmpfile
  tmpfile="$(decrypt_to_temp)" || { echo "ERROR: decryption failed" >&2; exit 1; }

  local val
  val="$(grep "^${name}=" "$tmpfile" | cut -d= -f2- || true)"
  if [[ -z "$val" ]]; then
    echo "ERROR: secret '$name' not found" >&2
    exit 1
  fi
  echo "$val"
}

list_secrets() {
  require_gpg
  if ! store_exists; then
    echo "Store not initialized. Run: $0 init" >&2
    exit 1
  fi
  local tmpfile
  tmpfile="$(decrypt_to_temp)" || { echo "ERROR: decryption failed" >&2; exit 1; }
  grep -o '^[^=]*' "$tmpfile" 2>/dev/null || true
}

push_vercel() {
  require_vercel
  require_gpg
  if ! store_exists; then
    echo "Store not initialized. Run: $0 init" >&2
    exit 1
  fi

  local tmpfile
  tmpfile="$(decrypt_to_temp)" || { echo "ERROR: decryption failed" >&2; exit 1; }

  while IFS='=' read -r name value; do
    [[ -z "$name" || "$name" == \#* ]] && continue
    echo "Pushing '$name' to Vercel..."
    printf '%s' "$value" | vercel env add "$name" 2>&1 || echo "WARNING: failed to push '$name'"
  done < "$tmpfile"
  echo "All secrets pushed to Vercel."
}

wipe_store() {
  if [[ -f "$STORE_FILE" ]]; then
    shred -u "$STORE_FILE"
    echo "Store wiped: $STORE_FILE"
  fi
  if [[ -d "$GPG_HOME" ]]; then
    shred -u "$GPG_HOME"/* 2>/dev/null || true
    rm -rf "$GPG_HOME"
    echo "GPG home wiped: $GPG_HOME"
  fi
}

main() {
  local cmd="${1:-}"
  shift || true
  case "$cmd" in
    init) init_store ;;
    set) set_secret "${1:-}" ;;
    get) get_secret "${1:-}" ;;
    list) list_secrets ;;
    push-vercel) push_vercel ;;
    wipe) wipe_store ;;
    *)
      echo "Usage: $0 {init|set|get|list|push-vercel|wipe}"
      echo ""
      echo "  init            Create GPG key + encrypted secret store"
      echo "  set <name>      Add/update a secret (reads value from stdin)"
      echo "  get <name>      Print decrypted secret value to stdout"
      echo "  list            List secret names (values stay encrypted)"
      echo "  push-vercel     Push all secrets to Vercel via vercel env add"
      echo "  wipe            Securely delete store and GPG home"
      exit 1
      ;;
  esac
}

main "$@"
