import { createClient } from '@supabase/supabase-js';

const env =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env
    : typeof process !== 'undefined' && process.env
    ? process.env
    : {};

const supabaseUrl = env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || '';

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    supabaseUrl.startsWith('https://') &&
    !supabaseUrl.includes('your-project')
);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false // Using custom clean state for college project demo
      }
    })
  : null;

/**
 * Live health check helper
 */
export const checkSupabaseStatus = async () => {
  if (!isSupabaseConfigured || !supabase) {
    return {
      connected: false,
      mode: 'Local Engine (Awaiting Supabase .env keys)',
      url: supabaseUrl || 'Not set in environment',
      tablesCount: 0,
      usersCount: 0,
      bookingsCount: 0,
      claimsCount: 0
    };
  }

  try {
    const [usersRes, bookingsRes, claimsRes] = await Promise.all([
      supabase.from('users').select('*', { count: 'exact', head: true }),
      supabase.from('bookings').select('*', { count: 'exact', head: true }),
      supabase.from('guarantee_claims').select('*', { count: 'exact', head: true })
    ]);

    const firstError = usersRes.error || bookingsRes.error || claimsRes.error;
    if (firstError && firstError.code !== 'PGRST116') {
      throw firstError;
    }

    return {
      connected: true,
      mode: 'Live Supabase Cloud Connected (PostgreSQL 15 + PostGIS)',
      url: supabaseUrl,
      usersCount: usersRes.count || 0,
      bookingsCount: bookingsRes.count || 0,
      claimsCount: claimsRes.count || 0
    };
  } catch (err) {
    return {
      connected: false,
      mode: 'Connection Attempted but Failed',
      error: err.message,
      url: supabaseUrl
    };
  }
};
