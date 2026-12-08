# Card Playground

A shared online card table for prototyping our card game. It's built for an iPad first.

The table enforces almost no rules. Players move cards between areas and change HP and energy by hand, the same way they would with paper cards. Rules get automated later, once they stop changing. It keeps a few table rules, each of which can be switched on or off (see **Table rules** below).

Pick teams on **Draft**, then place characters and play on **Battle**. The buttons in the top bar switch screens. In **New game**, choose whether both players switch together or each on their own. The AI helper can change this during the game.

The top bar menu (☰) opens the table's sheets. Tab stays inside an open sheet, and Escape closes it. Use **Cancel** to leave the card editor without saving. The **AI helper** opens beside the table so you can keep using it.

**Undo** in the top bar (or Ctrl+Z / Cmd+Z) takes back your own last move, never the other player's.

To try a design idea, tap a card and press **Edit card**. You can change its name, role, max HP, trait and abilities. The change applies to every copy of that character, for both players, and shows in the game log.

To add or remove characters, press **Cards** in the top bar's menu (☰). It lists every character in the game. Tap one to edit it, press **Copy** to start a new card from it, or **Delete** (tap twice) to remove it and all its cards from the table. **New card** makes one from scratch. A new card goes where a new game would put it (the pool, or one in each player's pool or deck), or straight into your own team. A game holds up to 60 characters.

## Table rules

**Table rules** in the menu (☰) has a switch for each rule. There are four: three limits the table keeps, which are on in a new room, and one thing the table can do for you, which is off until you turn it on. A switch changes the rule for both players straight away, and the game log says who changed what. A new game or card set keeps them as they are.

- **Turn order** (on): in a "Take turns" draft, players pick one at a time. Off: either player takes from the pool whenever they like.
- **Board limit** (on): caps how many characters each player has on the board. Off: only the free slots limit it. While no team size is set (see **Settings**), the draft still ends at that many characters, rule on or off; go back to the draft to take more.
- **Own side only** (on): players move cards and change energy only on their own side. Off: anyone can move any card they can see (never one face down to them, such as the other team or a deck), to either side.
- **Defeat at 0 HP** (off): a character on the board that drops to 0 HP moves to its owner's Defeated pile by itself. Off: it stays where it is until a player moves it.

The screen says so quietly where a rule that is off matters.

The turn marker can also do one thing by itself: with **Energy each turn** above 0 (see **Settings**), every character on the board of the player whose turn starts gains that much energy.

## Settings

**Settings** in the menu (☰) changes the table's numbers in the middle of a game, one tap each, for both players at once. The game log says who changed what, and Undo takes it back.

- **Slots per row**: more adds empty slots. Fewer packs the cards in each row into the slots left, so a card past the end moves along its row; a card that no longer fits goes back to its owner's team. With fewer slots a board can have no room left even under the board limit. The sheet says all of this before you tap.
- **Characters on the board** (the board limit): a lower limit takes nobody off the board. A player at or over it can't add anyone until they are under it. With no team size set, the draft ends at this many too.
- **Team size**: how many characters each player drafts, or **Board limit** to follow the board limit. It applies to the draft straight away: a player who already has that many is done drafting, but nobody loses a character and nobody is moved to the battle.
- **Starting energy**: the energy a card starts with. Cards already drafted keep their energy; cards not drafted yet (in the pool, a deck or dealt choices) take the new value if their energy is still the old starting energy, and every card in the next game starts with it.
- **Energy each turn**: what the turn marker gives when it passes (0 is off). It starts from the next turn, and does nothing until the turn marker is on (**Trackers & turns**).

A choice that would change something for a card or a player has a small dot: cards back to the team, cards that move along their row, a draft that ends, a board with no room left for another character (the limit, or no free slot), or cards whose energy changes. The note under the setting lists each dotted choice and what it does. The sheet asks the game engine by trying the change on a copy of the table, so it says what will really happen. **New game** has slots per row and the board limit too; the others carry over to the next game.

## Layout

**Layout** in the menu (☰) changes the table itself, for both players straight away. Each change is a line in the game log and can be undone. A new game or card set keeps the layout.

- **Rows on each side**: 1, 2 or 3 board rows per player (Vanguard and Rearguard to start). A new row starts empty. A row taken away sends its cards to their owner's team, and the sheet says how many will move. The board limit counts every row together. Adding a row gives you more room when the slots are full and you are still below the limit.
- **Extra piles**: each player can have up to two piles of their own (a hand, a discard pile), and there can be up to two shared piles on the table. Each has a name and is on or off. A player's own pile is **Open** (both players see its cards) or **Secret** (only its owner does; the other player sees the backs and how many there are). Shared piles are always open, and either player can take from them.
- Taking away a player's pile, or making a secret pile open, moves its cards to their owner's team first, where they stay hidden from the other player. A shared pile can only be taken away when it is empty.
- The sheet asks before moving cards from rows or piles. If the move would send a different number of cards to either team by the time you confirm, the sheet asks you to choose again.
- **Names**: every zone can be renamed (rows, team, defeated, pool, deck, choices and the piles): one line, up to 20 characters, and no two zones can share a name. The new name shows everywhere, in the log too. The sheet says why a name won't do.

On the battle screen each pile is a small stack beside the board, showing its top card and how many cards it holds. Drag a card onto the stack to put it in; tap the stack to open it and see every card, then drag one out or tap it to read it. With three rows a side, row names sit up the left edge of each row so the cards keep their size. Cards grow and shrink with the room the screen has and the number of rows and slots; when they would get too small to read, the board scrolls down rather than shrink them further.

## Trackers and turns

Trackers are numbers that live on no card: life, score, mana, the round. The turn marker shows whose turn it is and counts the turns. Both show in a strip under the top bar, on the draft and the battle screen, only once there is something in it.

- **Trackers & turns** in the menu (☰) sets them up. **Add a tracker** gives it a name, one value for each player or one shared value, and a starting value; the buttons above the form add Life, Score, Mana or Round in one tap. Each tracker can be renamed or removed (tap **Remove**, then **Confirm**). A game holds up to 10, and two can't share a name.
- In the strip, − and + change a value by one. Either player can change any value, including the other player's. Your own value comes first, marked **You**. Quick taps count as one change: one line in the game log and one undo step. The value moves as you tap; taps made while the connection is down show at once and reach the room when it comes back. Your next move (a card, a roll, **End turn**) always reaches the room after the taps before it.
- **Undo** right after tapping takes the taps back. If they haven't gone to the room yet, they are just dropped (if you tapped two trackers, only the last one tapped). If they have gone and the room hasn't answered yet, Undo goes at once and names them: the room takes back exactly those taps, and does nothing if they turned out to change nothing (say the other player already took the value to its limit) or if another move of yours (from another tab) got in after them. So it never takes back an older or different move by surprise, and moves you make after it still reach the room after it. The same goes for any move of yours the room hasn't answered yet: Undo is ready the moment you make it, even before the room has answered. Undo goes one at a time: while one is on its way, the button is off and Ctrl+Z / Cmd+Z does nothing, until the room answers. While it is on its way the value shows what the room has; the room's answer brings the value the Undo left.
- Taps are for the game they were made in. Taps waiting while the connection was down are dropped if the other player started a new game meanwhile, and taps already on their way when a new game starts are refused by the room.
- **Who goes first?** starts the turn marker at turn 1 with either player, or one picked at random. **End turn** in the strip passes it to the other player (either player can press it; pressing twice by accident ends the turn once). The sheet can also set whose turn and which number directly, or stop counting turns.
- The turn marker checks no moves: either player can still do anything at any time, and it is not the draft's Turn order rule. Its one effect is **Energy each turn** (see **Settings**): when it is above 0, passing the turn gives energy to the characters on the board of the player whose turn starts.
- A new game keeps the trackers, with every value back at its start, and stops the turn marker.

## Markers

Markers go on cards: a counter is a number (Shield 2), a tag is on or off (Stunned). Players make up their own.

- **Markers** in the menu (☰) lists the marker types. Add one with a name and a kind, or tap a button for Shield, Poison, Stunned or Exhausted. Each new type gets the next free colour. Each can be renamed or removed; removing asks first, as it takes that marker off every card. A game holds up to 20, and two can't share a name.
- Tap a card to set its markers: − and + for a counter (0 to 99), **On / Off** for a tag. With no marker types yet, the card offers **Add a marker type…**. Quick taps on a counter count as one change: one line in the game log and one undo step. They work like the trackers' taps: they still go out if you close the sheet, and Undo takes them back the same way. Each tap of **On / Off** is sent at once as its own change.
- Either player can change the markers on any card they can see, on either side, whatever the table rules.
- On the card, each marker is a small chip in its colour: a round one with the counter's number, a square one with the tag's first letter. When there are more than fit, the last chip says how many more (+2), and on a very small card a two-digit counter shows as 9+; the card's sheet lists them all. A face-down card shows none.
- A new game keeps the marker types, and the cards start without markers.

## Dice, coin and random pick

The dice button in the top bar rolls dice for both players to see. The room rolls them, so neither player can steer a result.

- One tap on the dice button rolls the same dice again (it starts at **1d6**). The arrow beside it opens the rest: how many dice (up to 10) and which die (d4, d6, d8, d10, d12, d20 or d100), **Flip a coin**, and **Pick a character at random** from your board, the other player's, or both. Only characters on the board rows count, never a team, a deck or anything face down. This browser remembers the dice you chose last.
- Every result shows to both players in a banner at the bottom of the screen: who did it, each die and the total, heads or tails, or the picked character's name and row, with that card ringed wherever it is, even if it moves. It goes away after a few seconds, or as soon as anyone taps the screen, and taps go straight through it to the table.
- Every result is also a line in the game log, and Undo takes a roll back like any move. A result shows only once, when it happens: not on opening or reloading the table or after the connection comes back, and not when an undo brings an older one back.

## Notes

Write down what you notice while you play, without leaving the table. The **Write a note** box is at the top of the game log, on the draft and the battle screen.

- Type a line and press Enter or **Send**. A note can be up to 200 characters; a counter shows near the end. It goes into the log for both players, in time order with the moves, marked **Note** with who wrote it.
- The box clears only once the note is in the log. If the connection is down, it keeps what you typed and says so: tap **Send** again when it is back.
- A full log drops the oldest moves first, so notes stay. Undo takes back your last note like a move.
- **Copy** puts the whole log on the clipboard as plain text, one line per entry with the time. Where the browser won't allow that, the text shows in a box to select and copy by hand. **Download** saves the same text as a `.txt` file named with the date. Either way you only get your own view: the other player's hidden cards are never named.

## Results

Keep score across games. **Results** in the menu (☰) has it all, for both players.

- **Who won this game?** records the result in one tap: either player, or **Draw**. It shows which one is recorded. The same tap again changes nothing, even if names or cards changed since; another one corrects this game's result rather than adding a second. A new game, card set or scenario starts a new one.
- Each game has a number, a new one with every new game, card set or scenario (Undo brings the old one back). A number is never used twice: a game started after undoing a new game gets the next unused number, so numbers can skip. A tap is for the game it was made in: if the other player starts a new game while it is on its way, the room refuses it rather than give the new game the old one's winner.
- A result keeps who won, the players' names then, the draft mode, the turn number (if turns are counted) and the characters each side had on the board and in Defeated.
- The sheet lists the games, newest first, with the wins for each player and the draws, and a table per character: games, won, lost, drawn, and how often its cards ended up in Defeated. A game where both sides had the same character counts twice for it, once per side. If a winner's seat has another name now, it also shows wins by the name at the time.
- **Remove last** takes back the newest result, for a mis-tap. **Clear all** asks once more first: **Keep them** takes its place and the red button appears to its left, so a double tap can't confirm it. If the results change before then, it stops asking and has to be tapped again. Both are moves, so Undo brings results back.
- Both name the results the player saw. If those results have changed, the room refuses the change and the sheet asks you to check the list. Two taps on **Remove last** against the same list remove one result. Once the updated list appears, **Remove last** acts on that list.
- A room keeps the last 50 results, and they go when the room is deleted after 3 hours idle.

## AI helper

Players can ask an AI (Claude) to change the game in plain words, for example "make it 3 on the board with 4 slots per row", "give every Mage 2 less HP", "add a healer with 5 HP and one cheap heal" or "replace the cards with 8 pirate-themed characters". The change shows up for both players at once.

- **AI helper** in the menu (☰) opens the chat beside the table (under it on an upright iPad), so you can watch the table change and keep playing while it is open. **Close** hides it; what you typed stays. Tap an example to start from it. On a computer, Enter sends and Shift+Enter starts a new line; on an iPad's on-screen keyboard, Return starts a new line and **Send** sends.
- The first time you send, it asks for the passcode. This browser remembers it, so you enter it once; a wrong one is forgotten and asked for again, and **Forget passcode** at the top of the chat clears it. Practice alone has no room, so the helper only explains that it needs one.
- It can change the settings, rows, rules, screen sync, zone names and piles. It can add, rename and remove marker types and trackers, and edit, add, remove or replace characters. A new game or replacing the characters clears the table.
- The helper can stop counting turns. It can start turns with a chosen or random first player while the marker is off and both boards are empty. It can start turns once per game in a request, including in a fresh game it starts during that request.
- It never plays. It can't see where cards are or what is in a pile, move or draft cards, put markers on cards, change HP, energy or a tracker's value, end a turn or set whose turn it is, roll dice, write notes or record who won. It can't save, load, rename or delete scenarios either. A marker type's colour and kind, and a tracker's start and scope, are set when it is added and can't be changed later, by hand or by the helper.
- It is told what both players already know: the settings, rules, layout and zone names, which piles are secret, which screen each player is on, the turn marker, marker types, trackers (not their values), the characters, the players' names and the game number. Never where a card is, what a pile holds, the log, results or saved scenarios. Its replies go to both players.
- Every change goes through the same checks as a player's. While the AI works, its changes stay on its own copy of the game; when it finishes, they all reach the table at once, after a line in the game log saying who asked. Moves made in the meantime stay, and the whole request is one undo step for the player who asked. A change that no longer fits (say its character was deleted meanwhile) is left out, and the reply says which. If the request fails, times out or is cut short, nothing changes.
- The chat is shared by both players and kept with the room. One request runs at a time, with up to 80 changes (enough to edit each of 60 characters, with some fixes).
- It needs a passcode. After 5 wrong ones in a row from one seat, the room stops checking that seat's passcodes for 10 minutes; the other seat is not affected. The lock is per room and per seat, so it only slows guessing down: the passcode itself must be long and random. A room can ask at most 20 times an hour, both players together. Every request costs Anthropic API usage on the owner's account.

The model is the `AI_MODEL` var in `wrangler.jsonc`. The API key and passcode are secrets. Without them the helper says it is not set up.

- Local dev: copy `.dev.vars.example` to `.dev.vars` and fill in both values (`.dev.vars` is not committed).
- Deployed Worker: run `npx wrangler secret put ANTHROPIC_API_KEY` and `npx wrangler secret put AI_PASSCODE`, and paste each value when asked. Use a long, random passcode (a password manager's, 20 characters or more): anyone with it can spend API credit.

## Card sets

A room is deleted after 3 hours idle, and every new room starts with the sample cards. To keep the cards you wrote, save them as a card set: press **Cards** in the menu, then the **Card sets** tab.

- **Save set** keeps the current characters in this browser under a name. Saving under a name that is already there asks before replacing it.
- **Saved in this browser** lists your saved sets, plus the built-in **Sample cards**. **Load** replaces every character and starts a new game with the same settings, for both players, so it asks first. **Delete** takes two taps.
- **Export file** downloads the characters as a `.json` file, to keep or send to someone. **Import file** loads one back (it asks first too). A file that isn't a card set says what is wrong with it.

Saved sets live only in the browser that saved them, and private browsing may not keep them. Export a file for anything you want to keep for sure.

## Scenarios

A scenario is the whole table saved once ("turn 5, both boards full, Mage at 2 HP") to come back to: the characters, every setting, the markers and trackers, the turn marker and where every card is. It keeps nothing about the players: no names, log or results.

- In a room, scenarios are saved in the room, for both players. Either player can save the table under a name, load, rename or delete any saved one, and both see the same list (name, when it was saved and who saved it). A room keeps up to 10, and two can't share a name. They are deleted with the room, after 3 hours idle.
- Loading replaces the table for both players, as a move of the player who loaded it: it is in the game log, and that player can undo it. Decks are shuffled on loading, so nobody knows what comes next from having played it before.
- A saved scenario holds both players' hands and decks, so a room never sends one to a browser: each player only ever sees their own view of the loaded table. That is why a room's scenarios can't be exported.
- In practice mode, scenarios are saved in this browser (up to 10, and private browsing may not keep them), and each can be exported as a `.json` file. A scenario file can be imported in practice mode or in a room.
- A save, load, rename or delete that can't be done says why.

**Scenarios** in the table menu (☰) opens the screen for them:

- **Save the table now**: the name box starts as the turn and the time ("Turn 5 · 8 Dec, 14:32"); change it if you like and tap **Save** or press Enter. A refused name (taken, too long) or a full list says why under the box, and the name stays there until the save shows up in the list.
- The list shows the newest first, with when each was saved and, in a room, who saved it, and how many there are ("7 of 10"). When it is full, it says to delete one first.
- **Load** asks first, as it replaces the whole table for both players; **Undo** in the top bar brings the old table back. The screen closes after loading, so the table is in view. **Rename** edits the name in place. **Delete** asks first. A load or delete is only of the name you confirmed: if the other player renamed it meanwhile, it is refused and says so.
- **Load from a file** reads a scenario file, says what is wrong with one that isn't a scenario or is too big, and asks before replacing the table; in a room the screen waits for the room to replace it, and says so if it didn't, or if the connection dropped first. In practice mode each saved scenario also has **Download**; a room says why it has none.
- In a room, one change to the list is sent at a time: the buttons wait while the room answers, and if no answer comes within 10 seconds or the connection drops first, the screen says so, so you can check the list and try again. Closed and opened again while a change still waits, the screen shows how it ends.

Card ids never go back, not on undo, a new game, a card set or a scenario: a move the other browser sent just before can't land on a different card that took an old id.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
npm run dev:ipad   # same, but reachable from an iPad on the same Wi-Fi (use the Network URL it prints)
npm test           # game model, room protocol and app logic tests
```

## Playing together

1. On the start page, enter your name and press **Create game room**.
2. Press **Invite player 2** (it copies the invite link) and send it to the other player, or tell them the room code.
3. Each browser gets its own seat and keeps it after a refresh. A third browser is told the room is full.
4. A room is deleted once nobody has been connected for 3 hours. Its code then opens a new game with both seats free.

To try both seats on one computer, use two different browsers, or one normal window and one private window. Two tabs in the same browser count as the same player. To play both sides without a room, use **Practice alone** (below).

## Practising alone

To try an idea on your own, press **Practice alone** on the start page (no name needed). The whole game runs in that tab: **Player 1 / Player 2** in the top bar switches which side you play. Nothing is shared or saved online, and a reload starts a fresh game.

**Show hidden cards** in the menu (☰) shows everything on the table: the other side's team and choices, and both decks. It is off at the start, and only practice has it. In a room, each browser only ever gets its own player's view.

## Dev mode

Dev mode is a switch for testing tools that are not ready for everyone. It currently adds nothing beyond its **Dev mode** badge in the top bar. (Practising alone used to live here; it is now on the start page for everyone.)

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
| `shared/aiTools.ts`, `shared/aiHelper.ts` | The AI helper's tools (one entry per tool, each turned into an action) and its tool loop. |
| `worker/` | The Cloudflare Worker. Each game room is a Durable Object that holds the game, applies every action with the shared rules and sends the new state to both players. |

Every change on the table is an **action** (`move`, `adjustHp`, `adjustEnergy`, `randomPick`, `draw`, `offer`, `newGame`, `editCharacter`, `addCharacter`, `removeCharacter`, `loadCharacters`, `addNote`, `recordResult`, `removeLastResult`, `clearResults`). `applyAction(state, action)` returns the next state. The game log, undo and live sync all build on this: browsers send actions, the room applies them.

To add a new kind of change, add an action to `shared/game.ts`, handle it in `reduce`, and add a test in `shared/game.test.ts`.
