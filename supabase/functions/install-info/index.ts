// install-info: returns the install identifier shown read-only in Admin > Settings
// (support reference only - "what version / since when / which OS is this install").
// Requires a logged-in user. No write, no secrets, no tech-stack or CVE data.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization") || "";
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabase = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return json(401, { error: "login required" });

    return json(200, {
      install_id: Deno.env.get("VULNERIX_INSTALL_ID") || "",
      version: Deno.env.get("VULNERIX_VERSION") || "",
      install_date: Deno.env.get("VULNERIX_INSTALL_DATE") || "",
    });
  } catch (error) {
    return json(500, { error: (error as Error).message });
  }
});
