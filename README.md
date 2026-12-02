# Unknot

A journaling app for people who overthink. Instead of a blank page, Unknot asks how you feel first, then asks one gentle question at a time.

This repository is a clickable web version of the core flow, built from the Unknot Figma designs.

## What works

- **Onboarding:** splash, intro slides, privacy promise, your name, intentions, reminder preference
- **Adaptive check-in:** lighter moods get a short reflection; heavier moods get a guided sequence (what makes it feel true, what doesn't quite fit, a different perspective, and "what would you tell a friend?"), then a before/after mood check
- **My Journal:** entries grouped by day, entry detail, delete with confirmation
- **Mood Calendar:** a month of check-ins shown as colour, not scores
- **Thought Echo:** resurfaces an earlier, similar thought alongside what you told yourself then
- **Profile:** name, gentle reminders toggle, remove sample entries, start over

Entries are saved in the browser's local storage only. Nothing is sent to a server. The app opens with a few entries marked "Sample" so the journal, calendar and Thought Echo have something to show.

Voice entry, accounts, premium and the AI conversation are designed in Figma but not built here.

## Run locally

It is a static site with no build step:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Design

- Type: Poppins (headings), Manrope (body), Inria Serif italic (accent words), Righteous (wordmark)
- Illustrations and mood faces are exported from the Figma file as SVG in `assets/`

UX/UI design, research and content: Anitha. Tools: Figma.

## Going live with Supabase

The app works with no backend at all (everything stays in the browser). Adding Supabase gives
real accounts, cloud backup and sync between devices.

### 1. Create the tables

Supabase dashboard → **SQL Editor** → **New query** → paste all of `supabase/schema.sql` → **Run**.

That creates `profiles`, `entries` and `user_settings`, turns on row level security so each person
can only ever read and write their own rows, adds a private `avatars` storage bucket, and adds
`delete_my_account()` for the "Delete account" button.

### 2. Connect the app

Dashboard → **Project Settings → API**, then copy the two values into `supabase-config.js`:

```js
window.UNKNOT_CLOUD = {
  url: "https://YOUR-PROJECT.supabase.co",   // Project URL
  anonKey: "eyJhbGci...",                    // anon public key
  paymentsLive: false,
};
```

The `anon` key is meant to be public; row level security is what protects the data.
**Never** put the `service_role` key in this file.

### 3. Email settings

Dashboard → **Authentication → Providers → Email**:

- **Confirm email ON** (recommended): after signing up people type the 6 digit code from their email.
- **Confirm email OFF**: sign-up goes straight to Home.

Both work; the app handles each. Under **Authentication → URL Configuration**, set the Site URL to
your live address (e.g. `https://unknot-olive.vercel.app`) and add it to Redirect URLs.

Supabase's built-in email is rate limited (a few messages per hour) and is for testing only. For
real users, add your own SMTP under **Authentication → Emails → SMTP Settings**.

In **Authentication → Emails → Magic Link / Confirm signup**, make sure the template includes the
code (`{{ .Token }}`), since the app asks for a 6 digit code rather than a link.

### 4. Google and Apple sign-in (optional)

**Authentication → Providers**, enable Google and/or Apple and paste their client ID and secret.
Until then those buttons show the "No internet" screen, as before.

### 5. Premium (optional)

People cannot give themselves Premium: a database trigger ignores any `plan` change coming from a
browser. Grant it from the server instead:

```bash
supabase functions deploy set-plan --no-verify-jwt
supabase secrets set SET_PLAN_SECRET=<a long random string>
```

Then have your payment provider's webhook POST to the function (see the comments in
`supabase/functions/set-plan/index.ts`). Once real payments are wired up, set
`paymentsLive: true` in `supabase-config.js` so the app trusts the server's plan.
Until then the checkout screen stays a preview and the plan is remembered locally.

### What syncs

| Feature | Where it goes |
|---|---|
| Sign up, log in, log out, password reset | Supabase Auth |
| Name, email, intentions, onboarding, plan | `profiles` |
| Journal entries, photos, moods, reflections, favourite / archive / hidden | `entries` |
| Settings, reminders, preferences | `user_settings` |
| Profile photo | `avatars` storage bucket (private) |
| Delete account | `delete_my_account()` removes everything |

Saving is local-first: writes hit this device straight away and are pushed about a second later,
retried when you come back online, and pulled again when the tab regains focus. Logging in on a new
device restores the whole journal.
