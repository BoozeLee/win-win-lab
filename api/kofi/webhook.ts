import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const KOFI_WEBHOOK_SECRET = process.env.KOFI_WEBHOOK_SECRET!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
const encoder = new TextEncoder();

async function verifySignature(rawBody: string, signature: string): Promise<boolean> {
  if (!signature) return false;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(KOFI_WEBHOOK_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const sigBytes = Uint8Array.from(signature.match(/.{2}/g)!, (byte) => parseInt(byte, 16));
    const dataBuf = encoder.encode(rawBody);
    return await crypto.subtle.verify("HMAC", key, sigBytes, dataBuf);
  } catch {
    return false;
  }
}

function parseFormUrlEncoded(body: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const pair of body.split('&')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = decodeURIComponent(pair.slice(0, idx));
    const val = decodeURIComponent(pair.slice(idx + 1));
    result[key] = val;
  }
  return result;
}

function mapTier(eventType: string, payload: any): { tierName: string; monthlyPriceCents: number; expiresAt: string | null } {
  const priceCents = Number(payload.amount_cents || 0);
  switch (eventType) {
    case 'Tip':
      return { tierName: 'One-time', monthlyPriceCents: priceCents, expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString() };
    case 'Subscription':
      return { tierName: payload.tier_name || 'Supporter', monthlyPriceCents: priceCents, expiresAt: null };
    case 'Commission':
      return { tierName: 'Commission', monthlyPriceCents: priceCents, expiresAt: null };
    case 'Shop Order':
      return { tierName: 'Shop Order', monthlyPriceCents: priceCents, expiresAt: null };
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

  if (!await verifySignature(rawBody, signature)) {
    return new Response(JSON.stringify({ error: 'Invalid signature' }), { status: 401, headers: { 'content-type': 'application/json' } });
  }

  const form = parseFormUrlEncoded(rawBody);
  const dataJson = form.data;
  if (!dataJson) {
    return new Response(JSON.stringify({ error: 'Missing data field' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  let body: any;
  try {
    body = JSON.parse(dataJson);
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid data JSON' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  if (body.is_public === false) {
    return new Response(JSON.stringify({ status: 'ignored_private' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  const eventType = body.type;
  const idempotencyKey = body.message_id || body.id || body.verification_token;

  if (!eventType || !idempotencyKey) {
    return new Response(JSON.stringify({ error: 'Missing type or message_id' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  const kofiUserId = String(body.from_name || body.email || body.customer_id || body.user_id || idempotencyKey);
  const { tierName, monthlyPriceCents, expiresAt } = mapTier(eventType, body);

  const { error } = await supabase.from('kofi_supporters').upsert(
    {
      kofi_user_id: kofiUserId,
      tier_name: tierName,
      tier_monthly_price_cents: monthlyPriceCents,
      started_at: new Date().toISOString(),
      expires_at: expiresAt,
      last_sync: new Date().toISOString(),
      raw_webhook_json: body,
    },
    { onConflict: 'kofi_user_id' },
  );

  if (error) {
    return new Response(JSON.stringify({ error: 'Database error', detail: error.message }), { status: 500, headers: { 'content-type': 'application/json' } });
  }

  return new Response(JSON.stringify({ status: 'processed', idempotencyKey, eventType, tier: tierName, is_public: body.is_public }), { status: 200, headers: { 'content-type': 'application/json' } });
}
