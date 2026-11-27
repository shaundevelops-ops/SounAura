import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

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
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: { user }, error: authError } = await authClient.auth.getUser();
    if (authError || !user || !user.email_confirmed_at) {
      return json({ error: "A confirmed authenticated account is required" }, 401);
    }

    const serviceClient = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: admin, error: adminError } = await serviceClient
      .from("beta_admins")
      .select("user_id")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle();

    if (adminError) {
      console.error("Admin lookup failed:", adminError);
      return json({ error: "Could not verify administrator access" }, 500);
    }
    if (!admin) return json({ error: "Administrator access required" }, 403);

    const { data: invitations, error: inviteError } = await serviceClient
      .from("beta_invites")
      .select("id, email, status, expires_at, created_at")
      .order("created_at", { ascending: false })
      .limit(30);

    if (inviteError) {
      console.error("Invitation history lookup failed:", inviteError);
      return json({ error: "Could not load invitation history" }, 500);
    }

    return json({ isAdmin: true, invitations: invitations ?? [] });
  } catch (error) {
    console.error("Admin dashboard error:", error);
    return json({ error: "Internal server error" }, 500);
  }
});
