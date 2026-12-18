# Ko-fi API Integration Plan — Secure, Full-Feature, Production-Ready

## 1. Threat Model & Security Requirements

| Asset | Threat | Mitigation |
|-------|--------|------------|
| Webhook secret | Leak → fake donations | Store in GitHub Secrets / Vercel env vars; never in code |
| Supporter database | PII exposure | Store only Ko-fi user ID + tier + expiry; no email/name unless user consents |
| API keys | Theft | Rotate quarterly; use short-lived tokens where possible |
| Webhook replay | Duplicate processing | Idempotency keys (Ko-fi `verification_token`) + DB unique constraint |
| Tier downgrade | Access after cancel | Daily cron sync + webhook `tier_changed` / `subscription_cancelled` |
| Rate limits | DoS / missed events | Exponential backoff; queue (Redis/Upstash) for webhook processing |

## 2. Architecture

```
┌─────────────┐     HTTPS POST      ┌──────────────┐     ┌─────────────┐
│   Ko-fi     │ ──────────────────▶ │  Vercel      │     │  Upstash    │
│  Webhooks   │   (verified sig)    │  /api/kofi   │ ──▶ │  Redis      │
└─────────────┘                     │  (edge fn)   │     │  (queue)    │
                                    └──────┬───────┘     └──────┬──────┘
                                           │                    │
                                    ┌──────▼───────┐     ┌──────▼──────┐
                                    │  Supabase    │     │  Worker     │
                                    │  (Postgres)  │ ◀─── │  (cron)     │
                                    └──────────────┘     └─────────────┘
                                           │
                                    ┌──────▼───────┐
                                    │  Frontend    │
                                    │  (index.html)│
                                    └──────────────┘
```

**Components:**
- **Webhook endpoint** (`/api/kofi/webhook`) — Edge function, verifies signature, enqueues to Redis
- **Worker** (cron every 5 min) — Processes queue, upserts supporter rows, handles tier changes
- **Supporter API** (`/api/supporter/status?user_id=...`) — Returns tier, expiry, perks
- **Frontend hook** — `fetch('/api/supporter/status')` on load, caches in `localStorage` (5 min TTL)
- **Daily sync cron** — Calls Ko-fi REST API to catch missed webhooks

## 3. Database Schema (Supabase / Postgres)

```sql
create table kofi_supporters (
  kofi_user_id text primary key,        -- Ko-fi's internal ID
  tier_name text not null,              -- 'Supporter', 'Pro', etc.
  tier_monthly_price_cents int not null,
  started_at timestamptz not null,
  expires_at timestamptz,               -- null = one-time / lifetime
  is_active boolean generated always as (expires_at is null or expires_at > now()) stored,
  last_sync timestamptz not null default now(),
  raw_webhook_json jsonb not null       -- audit trail
);

create index on kofi_supporters (expires_at) where is_active;
create unique index on kofi_supporters (kofi_user_id);
```

## 4. Ko-fi Webhook Events to Handle

| Event | Action |
|-------|--------|
| `donation` (one-time) | Insert supporter with `tier_name = 'One-time'`, `expires_at = now() + 30 days` (perk window) |
| `subscription_created` | Insert/upsert supporter with tier details, `expires_at = null` |
| `subscription_renewed` | Extend `expires_at` by 1 month |
| `subscription_cancelled` | Set `expires_at = now()` (immediate) or keep until period ends (your policy) |
| `tier_changed` | Update `tier_name`, `tier_monthly_price_cents` |
| `supporter_updated` | Refresh profile data |

## 5. Frontend Perks (configurable)

| Tier | Perk |
|------|------|
| One-time (≥€3) | "Thanks" badge on coach page for 30 days |
| Supporter (€3/mo) | Advanced coach mode (deeper analysis, more options) |
| Pro (€8/mo) | Priority AI coach (dedicated model), export coach maps as PDF, custom templates |
| Lifetime (€100+) | All Pro + name in credits, early access to new features |

**Implementation:** Feature flags in `localStorage` + server-side check on AI coach calls.

## 6. Secrets & Environment Variables

| Name | Where | Purpose |
|------|-------|---------|
| `KOFI_WEBHOOK_SECRET` | Vercel / GitHub Secrets | Verify `X-Kofi-Signature` header |
| `KOFI_API_TOKEN` | Vercel / GitHub Secrets | REST API calls (daily sync, tier checks) |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | Vercel / GitHub Secrets | DB writes |
| `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` | Vercel / GitHub Secrets | Webhook queue |
| `CRON_SECRET` | Vercel / GitHub Secrets | Protect worker endpoint |

## 7. Implementation Steps

### Phase 1: Infrastructure (30 min)
1. Create Supabase project → run schema SQL
2. Create Upstash Redis (free tier)
3. Add all secrets to Vercel project settings
4. Add `KOFI_WEBHOOK_SECRET` to Ko-fi webhook config (Ko-fi dashboard → Webhooks)

### Phase 2: Webhook Endpoint (45 min)
`web/api/kofi/webhook.ts` (Vercel Edge Function):
- Verify `X-Kofi-Signature` = HMAC-SHA256(body, `KOFI_WEBHOOK_SECRET`)
- Parse JSON, validate required fields
- Push to Upstash list `kofi:webhook:queue` with idempotency key
- Return 200 within 5s (Ko-fi retries on timeout)

### Phase 3: Worker (30 min)
`web/api/kofi/worker.ts` (Vercel Cron, every 5 min):
- Pop from queue (batch 10)
- For each: upsert `kofi_supporters` based on event type
- Log errors to separate queue for manual review
- Return processed count

### Phase 4: Supporter Status API (20 min)
`web/api/supporter/status.ts` (Edge, public):
- Accept `user_id` (from frontend `localStorage` or auth)
- Query Supabase → return `{ tier, expires_at, perks[] }`
- Cache-Control: `public, max-age=300, stale-while-revalidate=60`

### Phase 5: Frontend Integration (30 min)
- Add `checkSupporterStatus()` to `index.html` (runs on load)
- Store result in `localStorage` with 5-min TTL
- Gate advanced coach features: `if (supporter?.tier === 'Pro') enablePDFExport()`
- Show tier badge in UI

### Phase 6: Daily Sync Cron (15 min)
`web/api/kofi/sync.ts` (Vercel Cron, daily 03:00):
- Call Ko-fi REST: `GET /api/creator/supporters` (paginated)
- Upsert all rows → catches missed webhooks
- Log discrepancies

### Phase 7: Testing & Hardening (30 min)
- Simulate webhook with `curl` + valid signature
- Test tier upgrade/downgrade/cancel flows
- Verify idempotency (send same webhook twice)
- Load test worker (100 events)
- Rotate `KOFI_WEBHOOK_SECRET` → update Ko-fi dashboard → verify

## 8. Monitoring & Alerting

| Check | Tool | Alert |
|-------|------|-------|
| Webhook 2xx rate | Vercel Analytics | < 99% over 1h |
| Worker queue depth | Upstash metrics | > 100 pending |
| Supporter count drift | Daily cron log | > 5% diff vs Ko-fi dashboard |
| API latency p95 | Vercel | > 500ms |

## 9. Rollback Plan

| Component | Rollback |
|-----------|----------|
| Webhook secret | Keep old secret valid for 24h (Ko-fi allows multiple) |
| Worker bug | Disable cron → manual queue drain → redeploy |
| DB migration | Supabase point-in-time recovery (PITR) |
| Frontend gate | Feature flag in `localStorage` → disable perks instantly |

## 10. Handover Checklist

- [ ] All secrets in Vercel/GitHub (not in repo)
- [ ] Webhook URL configured in Ko-fi dashboard
- [ ] Supabase schema applied + RLS policies (service role only)
- [ ] Upstash Redis connected
- [ ] Vercel crons deployed (worker + sync)
- [ ] Test webhook received + processed (check logs)
- [ ] Frontend shows correct tier for test account
- [ ] Daily sync runs + logs to Vercel
- [ ] Documentation in `docs/kofi-integration.md` with:
  - Architecture diagram
  - Secret rotation procedure
  - Incident runbook (webhook failures, queue backlog, tier sync drift)
  - Ko-fi dashboard links + API docs

## 11. Estimated Costs (monthly)

| Service | Free Tier | Paid If Needed |
|---------|-----------|----------------|
| Vercel | Unlimited personal | $20/team (Pro) |
| Supabase | 500 MB DB, 50k MAU | $25 (Pro) |
| Upstash Redis | 10k requests/day, 256 MB | $0.50/100k req |
| Ko-fi | 5% + Stripe fees | — |

**Total: $0–$25/mo** depending on traffic.

---

## Next Steps

1. **Confirm stack**: Supabase + Upstash + Vercel (all have generous free tiers)
2. **Create Supabase project** → share URL + anon key (service role key stays secret)
3. **Create Upstash Redis** → share REST URL + token
4. **I'll implement Phases 2–6** in the repo (`web/api/kofi/`, `web/api/supporter/`)
5. **You add secrets to Vercel** + configure Ko-fi webhook
6. **Test end-to-end** with a real donation

Want me to start with Phase 2 (webhook endpoint)?