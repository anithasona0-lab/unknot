// Speech-to-text for the voice journal. Needs the secret ELEVENLABS_API_KEY (Supabase > Edge Functions > Secrets).
// GET  -> { ready: boolean }  (the app uses this to decide between this and the browser's own engine)
// (called with the public apikey header only)
// POST ?lang=ml|en -> body is one short audio clip; returns { text, lang }. The language is fixed to what the person chose, so other languages are never guessed.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const key = Deno.env.get("ELEVENLABS_API_KEY");
  if (req.method === "GET") return json({ ready: !!key });
  if (!key) return json({ error: "no_key" }, 503);
  const lang = new URL(req.url).searchParams.get("lang") === "ml" ? "ml" : "en";
  const buf = await req.arrayBuffer();
  if (buf.byteLength < 1500) return json({ text: "", lang: "" });
  if (buf.byteLength > 3_000_000) return json({ error: "too_large" }, 413);
  const type = (req.headers.get("content-type") || "audio/webm").split(";")[0];
  const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : type.includes("wav") ? "wav" : "webm";
  const fd = new FormData();
  fd.append("file", new Blob([buf], { type }), `clip.${ext}`);
  fd.append("model_id", "scribe_v1");
  fd.append("language_code", lang);
  fd.append("tag_audio_events", "false");
  const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": key }, body: fd });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: "upstream", status: r.status }, 502);
  return json({ text: (j.text || "").trim(), lang: j.language_code || "" });
});
