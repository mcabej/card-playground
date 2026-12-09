# Card Playground

A shared online card table for prototyping and playtesting card games, designed for iPad. Draft your team, move cards on the battle board, and track HP and energy by hand. The table has a few optional rules you can toggle as you play.

[Play online](https://joe-card-game.mcabej.workers.dev)

## Play

- To play with a friend, select **Create game room**, then **Invite player 2** to copy the invite link. To test both seats on one device, use a regular window and a private window. Rooms expire after three hours with both players disconnected.
- To play on your own, select **Practice alone** and switch sides from the top bar. The eye button shows cards hidden from the side you're playing.
- Pick characters in **Draft**, then switch to **Battle**. Open **Cards** to manage characters or tap a card and select **Edit card**. Use **Table setup** for rules, layout, trackers, and markers, and **Game** to start a new game or record results. **Undo** takes back your last move. **Roll** rolls your last dice again; the arrow beside it picks other dice, flips a coin, or picks a character at random.

## Save your work

- Open **Cards → Card sets** to save or export your characters. Saved sets live in the current browser.
- Open **Game → Save to Playtest Hub** to keep the table: card positions and settings, under a name. To play a saved table again, open it in the Playtest Hub. No passcode is needed: notes, the log and results reach the Hub by themselves.

## Playtest Hub (`/admin`)

Shared rooms and practice games automatically archive playtest notes, the full game log, results, AI chats, and table setup. Rooms also archive their saved scenarios. The archive keeps that material after the room expires following three hours with both players disconnected. A practice game is logged a couple of seconds after each change and when its tab is hidden or closed. Deleting a session in the Hub stops it from being logged again.

Select **Playtest Hub** on the start page and enter `ADMIN_PASSCODE`. When it is unset, use `AI_PASSCODE`. Set an optional separate admin passcode in `.dev.vars` for local development or with `npx wrangler secret put ADMIN_PASSCODE` on Cloudflare.

On any archived scenario, select **Launch room** to start a new shared room from that setup, or **Open in practice** to play both sides yourself. In a room or in Practice, choose **Game → Save to Playtest Hub** to add a named snapshot of the table to the session.

## Run locally

Use Node.js 26, the version used by CI.

```sh
npm ci
npm run dev
```

Open `http://localhost:5173`. To play from an iPad on the same Wi-Fi, run `npm run dev:ipad` and open the Network URL it prints.

Run `npm run lint`, `npm test`, and `npm run build` to check changes. The React app is in `src/`, the game logic is in `shared/`, and the Cloudflare Worker is in `worker/`.

### Optional AI helper

The Claude helper lets players change cards and table settings, in a shared room or in practice. Open it with the floating **AI helper** button in the bottom corner. For local development, copy [`.dev.vars.example`](.dev.vars.example) to `.dev.vars` and set `ANTHROPIC_API_KEY` and `AI_PASSCODE`. On Cloudflare, set each with `npx wrangler secret put <NAME>`. Use a long, random passcode to protect your API credit.

## Deploy

[GitHub Actions](.github/workflows/ci.yml) runs lint, tests, and build before deploying successful pushes to `master` to Cloudflare. To deploy manually, run `npx wrangler login` once, then `npm run deploy`.
