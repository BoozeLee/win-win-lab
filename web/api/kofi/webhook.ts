import { createClient } from '@supabase/supabase-js';
import { createHmac, timingSafeEqual } from 'node:crypto';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const KOFI_WEBHOOK_SECRET = process.env.KOFI_WEBHOOK_SECRET!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

function verifySignature(payload: string, signature: string): boolean {
  if (!signature) return false;
  const expected = createHmac('sha256', KOFI_WEBHOOK_SECRET).update(payload).digest('hex');
  const sigBuf = Buffer.from(signature, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length !== expBuf.length) return false;
  return timingSafeEqual(sigBuf, expBuf);
}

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
  maxDuration: 30,
};

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { 'content-type': 'application/json' } });
  }

  const signature = req.headers.get('x-kofi-signature') || req.headers.get('x-kofi-signature-256');
  const rawBody = await req.text();

  if (!verifySignature(rawBody, signature)) {
    return new Response(JSON.stringify({ error: 'Invalid signature' }), { status: 401, headers: { 'content-type': 'application/json' } });
  }

  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  const eventType = body.type || body.event;
  const idempotencyKey = body.verification_token || body.id || body.verificationToken;

  if (!eventType || !idempotencyKey) {
    return new Response(JSON.stringify({ error: 'Missing event type or idempotency key' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  const kofiUserId = String(body.from_name || body.email || body.customer_id || body.user_id || idempotencyKey);
  const { tierName, monthlyPriceCents, expiresAt } = mapTier(eventType, body);

  const { error } = await supabase.from('kofi_supporters').upsert(
    {
      kofi_user_id: kofiUserId,
      tier_name: tierName,
      tier_monthly_price_cents: monthlyPriceCents,
      expires_at: expiresAt,
      last_sync: new Date().toISOString(),
      raw_webhook_json: body,
    },
    { onConflict: 'kofi_user_id' },
  );

  if (error) {
    return new Response(JSON.stringify({ error: 'Database error', detail: error.message }), { status: 500, headers: { 'content-type': 'application/json' } });
  }

  return new Response(JSON.stringify({ status: 'processed', idempotencyKey, eventType, tier: tierName }), { status: 200, headers: { 'content-type': 'application/json' } });
}
