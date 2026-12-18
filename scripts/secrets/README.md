# Secure Secret Management — win-win-lab

Local, GPG-encrypted secret store for API keys and credentials. Nothing is ever committed to git.

## Why this approach

| Approach | Verdict | Reason |
|----------|---------|--------|
| Plain `.env` file | ❌ Rejected | Secrets in plaintext on disk |
| Shell environment variables | ❌ Rejected | Visible in `ps`, shell history, process list |
| `pass` (password-store) | ⚠️ Optional | Not installed by default on MX/Debian |
| **GPG symmetric encryption (AES-256)** | ✅ Chosen | GPG pre-installed, strong encryption, no extra packages |

## Files

- `scripts/secrets/secure-secrets.sh` — The secret management script (mode 0700)
- `scripts/secrets/winwinlab-secrets.gpg` — Encrypted store (mode 0600, gitignored)
- `scripts/secrets/.gnupg/` — Local GPG home (gitignored)

## Usage

```bash
cd /home/Kili/Projects/winwinlab/win-win-lab

# 1. Initialize (creates GPG key + empty encrypted store)
./scripts/secrets/secure-secrets.sh init

# 2. Add a secret (value read from stdin, not from command line)
./scripts/secrets/secure-secrets.sh set KOFI_WEBHOOK_SECRET
# Enter value: <type your secret, it won't echo>

# 3. Retrieve a secret (prints decrypted value to stdout)
./scripts/secrets/secure-secrets.sh get KOFI_WEBHOOK_SECRET

# 4. List secret names only (values stay encrypted)
./scripts/secrets/secure-secrets.sh list

# 5. Push all secrets to Vercel
./scripts/secrets/secure-secrets.sh push-vercel

# 6. Securely wipe everything (store + GPG home)
./scripts/secrets/secure-secrets.sh wipe
```

## Secrets needed for Vercel

| Secret | Source |
|--------|--------|
| `KOFI_WEBHOOK_SECRET` | Generate: `openssl rand -hex 32` |
| `KOFI_API_TOKEN` | Ko-fi dashboard → Developer → API Token |
| `SUPABASE_URL` | Supabase dashboard → Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase dashboard → Settings → API |
| `UPSTASH_REDIS_REST_URL` | Upstash console → Database details |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash console → Database details |
| `CRON_SECRET` | Generate: `openssl rand -hex 32` |

## Security properties

- **Encryption at rest**: Store file is GPG symmetrically encrypted with AES-256
- **File permissions**: Store (0600), script (0700), GPG home (0700)
- **No secrets on command line**: Values are read from stdin, never passed as arguments
- **Temp file shredding**: Decrypted temp files are shredded before deletion
- **Git-safe**: `.gpg` and `.gnupg/` are in `.gitignore`
- **Trail cleanup**: `trap cleanup EXIT` ensures temp files are always shredded

## OS notes (MX Linux / Debian 13 trixie)

- GPG (`gnupg`) is pre-installed — no `sudo` needed
- No systemd services required — everything runs in user space
- `vercel` CLI is installed globally via npm at `~/.local/share/npm-global/bin/vercel`
- GPG home is stored locally in the project (not `~/.gnupg`) to avoid interfering with other keys

## Backup

The encrypted store is a single file. Back it up to a secure location (encrypted USB, your password manager, etc.):

```bash
cp scripts/secrets/winwinlab-secrets.gpg /path/to/secure/backup/
```

If you lose the store and have no backup, all secrets are unrecoverable — you must regenerate them.
