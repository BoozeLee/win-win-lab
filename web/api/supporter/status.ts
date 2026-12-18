import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const PERK_MAP: Record<string, string[]> = {
  'One-time': ['thanks-badge', '30-day-perk-window'],
  Supporter: ['advanced-coach', 'thanks-badge', 'priority-support'],
  Pro: ['advanced-coach', 'pdf-export', 'custom-templates', 'priority-support', 'early-access'],
  Lifetime: ['advanced-coach', 'pdf-export', 'custom-templates', 'priority-support', 'early-access', 'name-in-credits'],
};

export const config = {
  runtime: 'edge',
  maxDuration: 10,
};

export default async function handler(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('user_id');

  if (!userId) {
    return new Response(JSON.stringify({ error: 'Missing user_id parameter' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }

  const { data, error } = await supabase
    .from('kofi_supporters')
    .select('kofi_user_id, tier_name, tier_monthly_price_cents, started_at, expires_at, is_active, last_sync')
    .eq('kofi_user_id', userId)
    .single();

  if (error || !data) {
    return new Response(JSON.stringify({ error: 'Supporter not found', user_id: userId }), { status: 404, headers: { 'content-type': 'application/json' } });
  }

  const perks = PERK_MAP[data.tier_name] || [];
  const isActive = data.is_active;

  return new Response(
    JSON.stringify({
      user_id: data.kofi_user_id,
      tier: data.tier_name,
      monthly_price_cents: data.tier_monthly_price_cents,
      started_at: data.started_at,
      expires_at: data.expires_at,
      is_active: isActive,
      perks,
      last_sync: data.last_sync,
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'public, max-age=300, stale-while-revalidate=60',
      },
    },
  );
}
