// Unknot > Supabase connection.
// Fill these two values from: Supabase dashboard > Project Settings > API.
//   url      = "Project URL"
//   anonKey  = "anon public" key  (safe to ship in the browser; row level security protects the data)
// NEVER put the "service_role" key here.
// While url/anonKey are empty the app keeps working in local-only mode (data stays in this browser).
window.UNKNOT_CLOUD = {
  url: "https://hqaowphatttgfxtmuykk.supabase.co",
  anonKey: "sb_publishable_NimsiMCl85nI2ZqNH9nifQ_yY5vGPTL",
  // set true once real payments are wired to the set-plan function, so Premium comes from the server
  paymentsLive: false,
};
