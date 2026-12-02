// Unknot: set a person's Premium plan from the server.
//
// Browsers can never change `plan` themselves (a database trigger blocks it), so Premium
// has to be granted here, with the service role key. Point your payment provider's webhook
// at this function, or call it from your own server after a successful payment.
//
// Deploy:  supabase functions deploy set-plan --no-verify-jwt
// Secrets: supabase secrets set SET_PLAN_SECRET=<a long random string>
//          (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically)
//
// Call it:
//   POST https://<project>.functions.supabase.co/set-plan
//   headers: { "x-unknot-secret": "<SET_PLAN_SECRET>", "content-type": "application/json" }
//   body:    { "email": "person@example.com", "plan": "yearly" }      // plan: monthly | yearly | lifetime | ""  ("" cancels)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const PLANS = ["", "monthly", "yearly", "lifetime"];

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const secret = Deno.env.get("SET_PLAN_SECRET");
  if (!secret || req.headers.get("x-unknot-secret") !== secret) {
    return new Response(JSON.stringify({ error: "unauthorised" }), { status: 401, headers: { "content-type": "application/json" } });
  }

  let body: { email?: string; userId?: string; plan?: string };
  try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: "bad json" }), { status: 400 }); }

  const plan = body.plan ?? "";
  if (!PLANS.includes(plan)) return new Response(JSON.stringify({ error: "bad plan" }), { status: 400 });
  if (!body.email && !body.userId) return new Response(JSON.stringify({ error: "email or userId required" }), { status: 400 });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let userId = body.userId;
  if (!userId) {
    // find the account by email
    const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    const hit = data.users.find((u) => (u.email || "").toLowerCase() === body.email!.toLowerCase());
    if (!hit) return new Response(JSON.stringify({ error: "no such account" }), { status: 404 });
    userId = hit.id;
  }

  const { error } = await admin
    .from("profiles")
    .update({ plan, plan_since: plan ? new Date().toISOString() : null })
    .eq("id", userId);
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });

  return new Response(JSON.stringify({ ok: true, userId, plan }), { headers: { "content-type": "application/json" } });
});
