# Tutor workspace

A desktop page that shows one worked experiment (Thévenin equivalents, Experiment 2) above a tutor chat, with a reference sidebar on the right. It is a prototype: the content is fixed, a sent message gets a canned reply marked `Preview reply · the live tutor is not connected yet`, and nothing is written to the database. Phone has no tutor: `mode=tutor` is ignored there.

## Sub-features

- `tutor-nav`: `Tutor` opens the workspace at `?mode=tutor`. Its header has `Graph` (back to the reader and graph) and `Progress` (the same, with Practice open). Entering and leaving each add a history entry.
- `experiment`: the `A–B wire` toggle switches both circuits between `A–B shorted by a wire` and `A–B open`. `Normal` shows 3 questions, `Larger` shows 8.
- `chat`: Enter sends and Shift+Enter breaks the line. Images are attached with `Attach image`, by paste, or by drop. The handle above the chat resizes it, and `Expand` / `Restore` switches between the full and the fitted height.
- `reference`: the `Unit Toolkit` tab searches and filters 8 formulas. The `Articles` tab shows 3 built-in passages, and any graph node's Wikipedia article through `From your graph…` (shown once a node has an article).
- `tutor-lock`: the `Tutor lock` select covers one or both tabs with `Locked for this check`.
- `sidebar`: D, or `Close reference (D)`, collapses the sidebar to the `Reference rail`; a rail button opens it again. D types a letter while a text field has focus. The sidebar is resized by its left edge, and a drag below 200 px collapses it.
- `tutor-persist`: the conversation and the draft survive leaving the tutor and coming back, but not a reload. A reload keeps the sidebar's tab, width and open state (`lg:ui:tutorLayout`).

## How to get to it (user POV)

- Desktop: click `Tutor` at the right of the reader's top bar, beside `Practice`.

## Driving it with Playwright

Journey: `journeys/tutor.mjs` (1440×900), on a fresh run. It calls neither Claude nor Wikipedia.

- **Open.** `getByRole('button', { name: 'Tutor', exact: true })`, then wait for `getByRole('heading', { name: 'Short the terminals', level: 1 })`. `history.length` grows by 1.
- **Chat.** The reply box is `getByRole('textbox', { name: 'Reply' })` and the conversation is `getByRole('region', { name: 'Tutor chat' })`.
- **Reference.** The open sidebar is `getByRole('complementary', { name: 'Reference' })`; the collapsed one is `getByRole('navigation', { name: 'Reference rail' })`.
- **Leave.** The header buttons are in `getByRole('navigation', { name: 'Primary' })`.
- **Stored state.** `GET /api/graph` is the same before and after, since the tutor stores nothing.

Not driven: image attachments, drag resizing, and `From your graph…`, which fetches from Wikipedia.

## Gotchas

- Blur the reply box before pressing D.
- The progress line under the header (`Branch A · 67%`) is a fixed number, not Practice data.
