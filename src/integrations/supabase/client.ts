import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './types';
import { createDemoClient } from '@/demo/client';
import { IS_DEMO } from '@/demo/mode';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

// In the public demo the real client is never created: see src/demo/mode.ts.
export const supabase = IS_DEMO ? (createDemoClient() as unknown as SupabaseClient<Database>) : createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: localStorage,
    persistSession: true,
    autoRefreshToken: true,
  }
});