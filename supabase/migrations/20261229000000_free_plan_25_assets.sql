-- v3.2.1: the Free plan allows 25 assets (was 10). Basic (50) and Advance (100) are unchanged.
CREATE OR REPLACE FUNCTION public.plan_entitlements(p_plan text)
 RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE coalesce(p_plan, 'free')
    WHEN 'advance' THEN '{"plan":"advance","name":"Advance","asset_limit":100,"report_frequency":"daily","support_hours":12,"remote_updates":true}'::jsonb
    WHEN 'basic'   THEN '{"plan":"basic","name":"Basic","asset_limit":50,"report_frequency":"weekly","support_hours":24,"remote_updates":false}'::jsonb
    ELSE                '{"plan":"free","name":"Free","asset_limit":25,"report_frequency":"monthly","support_hours":null,"remote_updates":false}'::jsonb
  END
$$;

-- The fallback for a server without any plan row now follows the Free plan instead of a second fixed number.
CREATE OR REPLACE FUNCTION public.effective_asset_limit() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(max(plan_asset_limit(plan)), plan_asset_limit('free')) FROM user_plans
$function$;
NOTIFY pgrst, 'reload schema';
