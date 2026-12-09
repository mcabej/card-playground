# Card Playground

A shared online card table for prototyping our card game, designed for iPad. Draft your team, move cards on the battle board, and track HP and energy by hand. The table has a few optional rules you can toggle as you play.

[Play online](https://joe-card-game.mcabej.workers.dev)

## Play

- To play with a friend, select **Create game room**, then **Invite player 2** to copy the invite link. To test both seats on one device, use a regular window and a private window. Rooms expire after three hours with both players disconnected.
- To play on your own, select **Practice alone** and switch sides from the top bar.
- Pick characters in **Draft**, then switch to **Battle**. Tap a card and select **Edit card** to change it. Open the table menu (☰) to configure rules, layout, trackers, and markers or record results. **Undo** takes back your last move.

## Save your work

- Open **Cards → Card sets** to save or export your characters. Saved sets live in the current browser.
- Open **Scenarios** to save the current table, including card positions and settings. Room scenarios expire with the room. In practice mode, you can download scenarios as files and load them in a room or in practice.

## Run locally

Use Node.js 26, the version used by CI.

```sh
npm ci
npm run dev
```

Open `http://localhost:5173`. To play from an iPad on the same Wi-Fi, run `npm run dev:ipad` and open the Network URL it prints.

Run `npm run lint`, `npm test`, and `npm run build` to check changes. The React app is in `src/`, the game logic is in `shared/`, and the Cloudflare Worker is in `worker/`.

### Optional AI helper

The Claude helper lets players change cards and table settings in a shared room. For local development, copy [`.dev.vars.example`](.dev.vars.example) to `.dev.vars` and set `ANTHROPIC_API_KEY` and `AI_PASSCODE`. On Cloudflare, set each with `npx wrangler secret put <NAME>`. Use a long, random passcode to protect your API credit.

## Deploy

[GitHub Actions](.github/workflows/ci.yml) runs lint, tests, and build before deploying successful pushes to `master` to Cloudflare. To deploy manually, run `npx wrangler login` once, then `npm run deploy`.
