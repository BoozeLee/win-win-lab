import { createClient } from '@supabase/supabase-js';
import { Redis } from '@upstash/redis';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const UPSTASH_REDIS_REST_URL = process.env.UPSTASH_REDIS_REST_URL!;
const UPSTASH_REDIS_REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN!;
const CRON_SECRET = process.env.CRON_SECRET!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
const redis = new Redis({ url: UPSTASH_REDIS_REST_URL, token: UPSTASH_REDIS_REST_TOKEN });

const BATCH_SIZE = 10;

function mapTier(eventType: string, payload: any): { tierName: string; monthlyPriceCents: number; expiresAt: string | null } {
  const priceCents = Number(payload.amount_cents || 0);
  switch (eventType) {
    case 'donation':
      return { tierName: 'One-time', monthlyPriceCents: priceCents, expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString() };
    case 'subscription_created':
      return { tierName: payload.tier_name || 'Supporter', monthlyPriceCents: priceCents, expiresAt: null };
    case 'subscription_renewed':
      return { tierName: payload.tier_name || 'Supporter', monthlyPriceCents: priceCents, expiresAt: null };
    case 'tier_changed':
      return { tierName: payload.new_tier_name || payload.tier_name || 'Supporter', monthlyPriceCents: Number(payload.new_amount_cents || priceCents), expiresAt: null };
    case 'subscription_cancelled':
      return { tierName: payload.tier_name || 'Supporter', monthlyPriceCents: priceCents, expiresAt: new Date().toISOString() };
    default:
      return { tierName: 'Unknown', monthlyPriceCents: 0, expiresAt: null };
  }
}

export const config = {
  runtime: 'edge',
  maxDuration: 300,
};

export default async function handler(req: Request): Promise<Response> {
  const auth = req.headers.get('authorization');
  if (auth !== `Bearer ${CRON_SECRET}`) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'content-type': 'application/json' } });
  }

  const processed: string[] = [];
  const failed: string[] = [];

  for (let i = 0; i < BATCH_SIZE; i++) {
    const raw = await redis.lpop('kofi:webhook:queue');
    if (!raw) break;

    let entry: any;
    try {
      entry = JSON.parse(raw);
    } catch {
      failed.push('parse-error');
      continue;
    }

    const { eventType, payload, idempotencyKey } = entry;
    const kofiUserId = String(payload.from_name || payload.email || payload.customer_id || payload.user_id || idempotencyKey);

    const { tierName, monthlyPriceCents, expiresAt } = mapTier(eventType, payload);

    const { error } = await supabase.from('kofi_supporters').upsert(
      {
        kofi_user_id: kofiUserId,
        tier_name: tierName,
        tier_monthly_price_cents: monthlyPriceCents,
        expires_at: expiresAt,
        last_sync: new Date().toISOString(),
        raw_webhook_json: payload,
      },
      { onConflict: 'kofi_user_id' },
    );

    if (error) {
      failed.push(idempotencyKey);
      await redis.rpush('kofi:webhook:failed', JSON.stringify({ ...entry, error: error.message, failedAt: new Date().toISOString() }));
    } else {
      processed.push(idempotencyKey);
    }
  }

  const queueLength = await redis.llen('kofi:webhook:queue');

  return new Response(
    JSON.stringify({
      processed: processed.length,
      failed: failed.length,
      remaining: queueLength,
      processedIds: processed,
      failedIds: failed,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}
