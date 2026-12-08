# Card Playground

A shared online card table for prototyping our card game. It's built for an iPad first.

The table enforces no rules. Players move cards between areas and change HP and energy by hand, the same way they would with paper cards. Rules get automated later, once they stop changing.

**Undo** in the top bar (or Ctrl+Z / Cmd+Z) takes back your own last move, never the other player's.

To try a design idea, tap a card and press **Edit card**. You can change its name, role, max HP, trait and abilities. The change applies to every copy of that character, for both players, and shows in the game log.

To add or remove characters, press **Cards** in the top bar's menu (☰). It lists every character in the game. Tap one to edit it, press **Copy** to start a new card from it, or **Delete** (tap twice) to remove it and all its cards from the table. **New card** makes one from scratch. A new card goes where a new game would put it (the pool, or one in each player's pool or deck), or straight into your own team. A game holds up to 60 characters.

## Card sets

A room is deleted after 3 hours idle, and every new room starts with the sample cards. To keep the cards you wrote, save them as a card set: press **Cards** in the menu, then the **Card sets** tab.

- **Save set** keeps the current characters in this browser under a name. Saving under a name that is already there asks before replacing it.
- **Saved in this browser** lists your saved sets, plus the built-in **Sample cards**. **Load** replaces every character and starts a new game with the same settings, for both players, so it asks first. **Delete** takes two taps.
- **Export file** downloads the characters as a `.json` file, to keep or send to someone. **Import file** loads one back (it asks first too). A file that isn't a card set says what is wrong with it.

Saved sets live only in the browser that saved them, and private browsing may not keep them. Export a file for anything you want to keep for sure.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
npm run dev:ipad   # same, but reachable from an iPad on the same Wi-Fi (use the Network URL it prints)
npm test           # game model tests
```

## Playing together

1. On the start page, enter your name and press **Create game room**.
2. Press **Invite player 2** (it copies the invite link) and send it to the other player, or tell them the room code.
3. Each browser gets its own seat and keeps it after a refresh. A third browser is told the room is full.
4. A room is deleted once nobody has been connected for 3 hours. Its code then opens a new game with both seats free.

To try both seats on one computer, use two different browsers, or one normal window and one private window. Two tabs in the same browser count as the same player.

## Dev mode

By default the app behaves like the live version: you play one side. Dev mode adds testing tools: a **Practice alone** button on the start page that runs the whole game in one tab with a switch to play either side.

- Turn it on: add `?dev=1` to the URL (works on the iPad), or press Ctrl+Shift+D.
- Turn it off: the **Exit** button in the top bar, `?dev=0`, or Ctrl+Shift+D again.
- It's remembered per browser.

## Deploying

The live site is https://joe-card-game.mcabej.workers.dev.

GitHub Actions (`.github/workflows/ci.yml`) lints, tests and builds every pull request and every push to `master`. A push to `master` that passes is deployed to Cloudflare automatically, so merging a PR is all it takes.

The deploy uses two repo secrets, `CLOUDFLARE_API_TOKEN` (an "Edit Cloudflare Workers" token) and `CLOUDFLARE_ACCOUNT_ID`. To deploy by hand instead, run `npx wrangler login` once, then `npm run deploy`.

## How it's built

| Folder | What's in it |
| --- | --- |
| `shared/` | The game model: state, actions and `applyAction`. Used by both the app and the server. |
| `src/` | The React app: the board, cards and card sheet. |
| `shared/protocol.ts` | Messages between a browser and its room, and the checks on everything a browser sends. |
| `worker/` | The Cloudflare Worker. Each game room is a Durable Object that holds the game, applies every action with the shared rules and sends the new state to both players. |

Every change on the table is an **action** (`move`, `adjustHp`, `adjustEnergy`, `randomPick`, `draw`, `offer`, `newGame`, `editCharacter`, `addCharacter`, `removeCharacter`, `loadCharacters`). `applyAction(state, action)` returns the next state. The game log, undo and live sync all build on this: browsers send actions, the room applies them.

To add a new kind of change, add an action to `shared/game.ts`, handle it in `reduce`, and add a test in `shared/game.test.ts`.
