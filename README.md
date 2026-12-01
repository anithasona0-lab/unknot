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
