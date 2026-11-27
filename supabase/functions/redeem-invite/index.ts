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

    // Authenticate the tester.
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

    if (!user.email || !user.email_confirmed_at) {
      return json({
        error: "Please verify your email before redeeming an invitation.",
      }, 403);
    }

    // Validate the invitation code.
    const body = await req.json();

    const code =
      typeof body.code === "string"
        ? body.code.trim().toUpperCase()
        : "";

    const codePattern = /^SA-(?:[A-F0-9]{8}-){7}[A-F0-9]{8}$/;

    if (!codePattern.test(code)) {
      console.error("Invalid invitation format:", {
        length: code.length,
        prefix: code.slice(0, 3),
        hasExpectedPrefix: code.startsWith("SA-"),
        groupLengths: code.slice(3).split("-").map((part: string) => part.length),
     });

     return json({
       error: "Invalid invitation code format",
       debug: {
         length: code.length,
         hasExpectedPrefix: code.startsWith("SA-"),
         groupLengths: code.slice(3).split("-").map((part: string) => part.length),
        },
      }, 400);
    }

    const codeHash = await hashCode(code);

    // Trusted server-side database client.
    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    // Execute the atomic database transaction.
    const { data, error } = await adminClient.rpc(
      "redeem_beta_invite",
      {
        p_user_id: user.id,
        p_email: user.email,
        p_code_hash: codeHash,
      },
    );

    if (error) {
      console.error("Invitation redemption failed:", error);

      if (error.message.includes("LICENSE_ALREADY_EXISTS")) {
        return json({
          error: "You already have a beta license.",
        }, 409);
      }

      if (error.message.includes("INVITE_NOT_FOUND_OR_EXPIRED")) {
        return json({
          error: "Invalid, expired, or already redeemed invitation.",
        }, 400);
      }

      return json({
        error: "Could not activate your beta license.",
      }, 500);
    }

    return json(data, 200);

  } catch (error) {
    console.error("Redeem invitation error:", error);

    return json({
      error: "Internal server error",
    }, 500);
  }
});