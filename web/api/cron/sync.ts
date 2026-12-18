import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const KOFI_API_TOKEN = process.env.KOFI_API_TOKEN!;
const CRON_SECRET = process.env.CRON_SECRET!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

async function fetchKoFiSupporters(cursor?: string): Promise<{ data: any[]; next_cursor?: string }> {
  const url = new URL('https://ko-fi.com/api/v2/creator/supporters');
  if (cursor) url.searchParams.set('cursor', cursor);
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${KOFI_API_TOKEN}`, 'content-type': 'application/json' },
  });
  if (!res.ok) throw new Error(`Ko-fi API error: ${res.status}`);
  const json = await res.json();
  return { data: json.data || [], next_cursor: json.pagination?.next_cursor };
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

  let totalSynced = 0;
  let cursor: string | undefined;
  let page = 0;

  do {
    page++;
    const { data, next_cursor } = await fetchKoFiSupporters(cursor);
    cursor = next_cursor;

    for (const supporter of data) {
      const kofiUserId = String(supporter.user_id || supporter.id || supporter.email);
      const tierName = supporter.tier_name || 'Supporter';
      const priceCents = Number(supporter.amount_cents || 0);
      const startedAt = supporter.created_at || new Date().toISOString();
      const expiresAt = supporter.expires_at || null;

      await supabase.from('kofi_supporters').upsert(
        {
          kofi_user_id: kofiUserId,
          tier_name: tierName,
          tier_monthly_price_cents: priceCents,
          started_at: startedAt,
          expires_at: expiresAt,
          last_sync: new Date().toISOString(),
          raw_webhook_json: supporter,
        },
        { onConflict: 'kofi_user_id' },
      );
      totalSynced++;
    }
  } while (cursor && page < 100);

  return new Response(
    JSON.stringify({ synced: totalSynced, pages: page, synced_at: new Date().toISOString() }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}
