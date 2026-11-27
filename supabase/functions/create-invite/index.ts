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

function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));

  const token = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();

  return `SA-${token.match(/.{1,8}/g)!.join("-")}`;
}

async function hashCode(code: string): Promise<string> {
  const encoded = new TextEncoder().encode(code);

  const digest = await crypto.subtle.digest("SHA-256", encoded);

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return json({ error: "Authentication required" }, 401);
    }

    // Verify the administrator's authenticated identity.
    const authClient = createClient(supabaseUrl, anonKey, {
      global: {
        headers: { Authorization: authorization },
      },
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

    // Privileged database access stays on the server.
    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { data: admin, error: adminError } = await adminClient
      .from("beta_admins")
      .select("user_id")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle();

    if (adminError) {
      console.error("Admin lookup failed:", adminError);
      return json({ error: "Could not verify administrator" }, 500);
    }

    if (!admin) {
      return json({ error: "Administrator access required" }, 403);
    }

    const body = await req.json();

    const email =
      typeof body.email === "string"
        ? body.email.trim().toLowerCase()
        : "";

    const expiresInDays = body.expiresInDays ?? 7;

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254
    ) {
      return json({ error: "A valid email address is required" }, 400);
    }

    if (
      !Number.isInteger(expiresInDays) ||
      expiresInDays < 1 ||
      expiresInDays > 30
    ) {
      return json(
        { error: "Invitation expiry must be between 1 and 30 days" },
        400,
      );
    }

    const code = generateCode();
    const codeHash = await hashCode(code);

    const expiresAt = new Date(
      Date.now() + expiresInDays * 24 * 60 * 60 * 1000,
    ).toISOString();

    const { data: invitation, error: insertError } = await adminClient
      .from("beta_invites")
      .insert({
        email,
        code_hash: codeHash,
        status: "pending",
        expires_at: expiresAt,
        created_by: user.id,
      })
      .select("id, email, status, expires_at, created_at")
      .single();

    if (insertError) {
      console.error("Invitation creation failed:", insertError);
      return json({ error: "Could not create invitation" }, 500);
    }

    // The plaintext code is returned only once.
    return json({
      success: true,
      invitation: {
        ...invitation,
        code,
      },
    }, 201);
  } catch (error) {
    console.error("Create invitation error:", error);
    return json({ error: "Internal server error" }, 500);
  }
});