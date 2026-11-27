import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return json({ error: "Authentication required" }, 401);
    }

    const authClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const {
      data: { user },
      error: authError,
    } = await authClient.auth.getUser();

    if (authError || !user) {
      return json({ error: "Invalid authentication" }, 401);
    }

    const adminClient = createClient(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { data: license, error } = await adminClient
      .from("beta_licenses")
      .select("id, status, activated_at, expires_at")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) {
      console.error("License lookup failed:", error);
      return json({ error: "License verification failed" }, 500);
    }

    if (!license) {
      return json({
        valid: false,
        reason: "NO_LICENSE",
      });
    }

    const expired =
      new Date(license.expires_at).getTime() <= Date.now();

    if (license.status !== "active" || expired) {
      if (expired && license.status === "active") {
        await adminClient
          .from("beta_licenses")
          .update({ status: "expired" })
          .eq("id", license.id);
      }

      return json({
        valid: false,
        reason: expired ? "EXPIRED" : "REVOKED",
      });
    }

    await adminClient
      .from("beta_licenses")
      .update({ last_validated_at: new Date().toISOString() })
      .eq("id", license.id);

    return json({
      valid: true,
      status: license.status,
      expires_at: license.expires_at,
    });
  } catch (error) {
    console.error("License validation error:", error);
    return json({ error: "Internal server error" }, 500);
  }
});