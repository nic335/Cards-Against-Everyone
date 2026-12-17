# Cards Against Everyone

**A real-time party card game for horrible friends.** Everyone plays on their own phone, a TV shows the board, and the group can write its own cards. It plays like Cards Against Humanity, in the browser, with nothing to install.

<p align="center">
  <img src="docs/screenshots/tv-winner.webp" alt="The TV screen announcing the round winner, with the black card, the played cards and the scoreboard" width="860">
</p>

<p align="center">
  <img src="docs/screenshots/home.webp" alt="Home screen" width="200">
  <img src="docs/screenshots/play.webp" alt="Picking a card: the answer previews on the black card" width="200">
  <img src="docs/screenshots/winner.webp" alt="Winning a round" width="200">
  <img src="docs/screenshots/library.webp" alt="The live Card Library" width="200">
</p>

---

## Contents

- [What is it?](#what-is-it)
- [Features](#features)
- [How to play](#how-to-play)
- [The rules](#the-rules)
- [House rules and settings](#house-rules-and-settings)
- [The TV screen](#the-tv-screen)
- [Card Library: edit cards together, live](#card-library-edit-cards-together-live)
- [Card Workshop: community cards and custom packs](#card-workshop-community-cards-and-custom-packs)
- [Card packs](#card-packs)
- [Run it yourself](#run-it-yourself)
- [Development](#development)
- [Credits and license](#credits-and-license)

---

## What is it?

Cards Against Everyone is a fill-in-the-blank party game. Each round, one player (the **Card Czar**) reads a prompt on a black card, everyone else secretly plays the funniest answer from their hand of white cards, and the Czar picks a winner.

- **One phone per player.** Open the website, type your name, enter the room code. That's it, no app or account.
- **One shared screen (optional).** Put the "stream screen" on a TV, a laptop or a Discord screen share so the room can watch the cards being revealed, with music.
- **Your own cards.** Write cards for everyone in the Card Workshop, or turn on live card editing to change the deck together with your group.

It runs as one small Node.js server that you host yourself: on your computer for a game night, or on any cloud host.

## Features

**Playing**
- Real-time multiplayer for 3 to 16 players, each on their own phone, with a 4-letter room code, an invite link, or one tap from **Open games** (public games listed on the home screen)
- The Czar flips the played cards one by one, and everyone sees each answer fill in the blank on their own black card as it is revealed
- Pick 2 and Pick 3 prompts; blank cards you write on yourself
- A drumroll before the winner is revealed, then confetti, a crown, and a snarky one-liner
- A scoreboard, and a podium with the round's best moments at the end
- Rejoin automatically after closing the tab or losing the connection; lost your session? Join again with the same name and get your seat back. A second tab never steals your game
- Every black card comes up once before any repeats, even over several games in the same room

**House rules**: Rando Cardrissian (a bot that plays random cards), Rebooting the Universe (trade a point for a new hand), Dump & Trade (everyone votes to swap their hands for new cards), time limits to play and to judge, winner judges next, blank cards, points to win, hand size, player limit, and public or private

**The TV screen**: a 16:9 board for a TV or a Discord screen share, with the room code, live scoreboard, card reveals and music. It scales to any screen and any number of players, and it can be cast to a Chromecast

**Making cards**
- **Card Library**: browse every card in the game, fix or remove cards and write new ones *together, live*, seeing who is looking at or editing what
- **Card Workshop**: write cards that everyone can use, like other people's cards, and pick the "Community Cards" pack in any game
- **Custom packs**: make your own packs, copy and move cards between packs (including from the built-in ones), edit them, and export or import them as files

**Everything else**
- 16 official English packs plus original French and Québécois packs (about 4,800 cards)
- English and French interface
- Background music for each part of the game in **7 styles** (Classic, Lounge Jazz, 8-bit Arcade, Chill, Silly Chase, EDM, Good Vibes), with two songs per part that take turns. The host picks the room's style; any player can switch to their own. Plus sound effects and vibration (all can be turned off)
- Built for phones: big touch targets, swipeable hand, and "add to home screen" support. On a computer the lobby spreads over two or three columns and grows with the window
- Safe to put online: outside visitors can be asked for a site password and a Card Workshop code, while people on your network never are ([details](#access-from-outside-your-network))

---

## How to play

### 1. Create a room and invite friends

One person opens the game, types a name and taps **Create a game**. They get a 4-letter **room code** and an **Invite friends** button that shares a link. Everyone else opens the link, or enters the code and taps **Join**.

If the host turns on **Public game**, the room is also listed under **Open games** on the home screen, so anyone can join with one tap, without the code.

<p align="center">
  <img src="docs/screenshots/home.webp" alt="Home screen with name, create and join" width="240">
  <img src="docs/screenshots/lobby.webp" alt="Lobby with room code and players" width="240">
  <img src="docs/screenshots/lobby-settings.webp" alt="Lobby settings: points to win, hand size, house rules and card packs" width="240">
</p>

The person who created the room is the **host**. In the lobby the host picks the card packs and house rules, then taps **Start game**. You need at least 3 players; Rando the bot counts as one.

On a computer the lobby uses the whole window: room code and players on the left with **Start game** under them, then the settings, then the card packs, each column scrolling on its own if it's long. It scales up on big monitors (or a zoomed-out browser); on narrower windows it becomes two columns, and on phones one.

### 2. Play your funniest card

Each round, one player is the **Card Czar**. Everyone else gets a hand of white cards (10 by default) and picks the answer that makes the black card funniest. Tap a card to select it: you see your answer filled into the black card before you commit. Tap **Play** to send it.

<p align="center">
  <img src="docs/screenshots/play.webp" alt="Picking a white card, previewed on the black card" width="240">
  <img src="docs/screenshots/judging.webp" alt="The Czar reveals the cards; everyone sees each answer on their black card" width="240">
  <img src="docs/screenshots/czar.webp" alt="The Czar picks a favorite" width="240">
</p>

### 3. The Czar judges

Once everyone has played, the Czar flips the cards over **one at a time** (they're anonymous). Each time, the answer appears on everyone's black card. The cards stay in the same order on screen while they are revealed. When all the cards are revealed, the Czar taps a favorite and confirms with **Pick this one**.

### 4. Win the round, win the game

After a short drumroll the winning card is revealed with its author's name, and that player gets **1 point**. The next round starts automatically after 8 seconds (or sooner when the Czar or the host taps **Next round**), and the next player becomes Czar.

The first player to reach the target score (7 by default) wins the game. The game-over screen shows a podium and the best moments of the game, with **Play again** and **Back to lobby** buttons.

<p align="center">
  <img src="docs/screenshots/winner.webp" alt="You won the round" width="240">
  <img src="docs/screenshots/gameover.webp" alt="Game over podium and best moments" width="240">
</p>

---

## The rules

1. **Setup.** Everyone joins the room. The host chooses packs and house rules and starts the game. Each player is dealt a hand of white cards.
2. **The Czar.** One player is the Card Czar each round. The role rotates through the players in the order they joined.
3. **The prompt.** The Czar's black card is shown to everyone. Some prompts have a blank (`____`), some are questions, and some need **2 or 3 answers** ("Pick 2", "Pick 3"). Play them in the order you want them read.
4. **Playing.** Every player except the Czar plays the required number of white cards, face down. Played cards are anonymous until the winner is announced.
5. **Pick 3.** On a Pick 3 prompt, everyone draws 2 extra cards first.
6. **Judging.** The Czar reveals every card, then picks the funniest. Its owner wins the round and scores 1 point.
7. **Refill.** Everyone draws back up to a full hand, and the next player becomes Czar. The round ends automatically after 8 seconds, or when the Czar or host taps **Next round**.
8. **Winning.** The first player to reach the target score wins.

**Blank cards.** The deck contains a few blank cards (5 by default). When you play one, you write your own answer on it.

**No repeats.** Each black card comes up once before any comes back, even across several games in the same room ("Play again"). Prompts that appear in two packs only count once.

**If someone is slow or leaves**
- Once at least 2 players have played, the host can tap **Skip the slowpokes** to start judging without the others.
- If the Czar disconnects (phone locked, app closed, lost signal), nothing happens while cards are being played. Once every card is in, everyone sees that the room is waiting for them, for up to 45 seconds. If they're still gone, the next player judges the same round (their own card goes back to their hand). If that would leave fewer than two cards, the round is cancelled, cards go back to their owners, and everyone is told why. The same hand-off happens right away if the Czar leaves the room.
- If the host's connection drops, they stay host for 2 minutes so they can come back; after that, another player becomes host. A host who taps **Leave** hands it over at once.
- A player who drops out of the lobby keeps their seat for 2 minutes. During a game, the seat waits for them.
- The host can remove a player from the lobby, or from the scores during a game.
- Closing the tab is fine: opening the game again on the same phone puts you back in your seat with your hand and score.
- Lost your session (another browser, cleared data)? Join the room again **with the same name** and you get your seat, hand and score back. This only works while that player is disconnected, so nobody can take a connected player's place.
- Opening the game in a second tab (to look at the Card Workshop, say) doesn't take over your game; it offers **Play here instead** if you want to switch.

## House rules and settings

All settings are chosen by the host in the lobby and locked once the game starts.

| Setting | Default | What it does |
|---|---|---|
| **Points to win** | 7 (1–30) | First player to this score wins. |
| **Cards in hand** | 10 (5–12) | How many white cards each player holds. |
| **Max players** | 10 (3–16) | Nobody else can join once the room has this many players. Lowering it never removes anyone. |
| **Blank cards in deck** | 5 (0–50) | Write-in cards mixed into the white deck. |
| **Rando Cardrissian** | Off | A bot that plays a random card every round. If Rando wins the game, everyone goes home in shame. |
| **Rebooting the Universe** | On | Spend 1 point to throw away your hand and draw a new one. |
| **Who judges next** | Take turns | **Take turns**: the judge (Card Czar) goes around the table in order. **Last winner**: the first judge is picked at random, then whoever won a round judges the next one. If there's no winner to hand it to (the round was cancelled, Rando won, or the winner left or dropped out), it goes to the next player in order. |
| **Dump & Trade** | Off (every 1–20 rounds) | Every X rounds (counted from the start or the last one), a **♻ Dump & Trade** button appears at the top of the game. Once every connected player has tapped it, everybody's hand is thrown away and replaced with new cards, at no cost. Tap again to take your vote back. Until then, the button counts down the rounds left. |
| **Time to play** / **Time to judge** | Off (30 s – 5 min) | A countdown shows at the top of every phone and on the TV, and turns red in the last 10 seconds. When time to play runs out, everyone who hasn't played plays random cards from their hand (never a blank) and judging starts. When time to judge runs out, every card is turned over and a random one wins. |
| **Public game** | Off | Lists the game under **Open games** on the home screen, so anyone can join with one tap instead of typing the code. Full games aren't listed. The host can switch it at any time, even mid-game. |
| **Card editing** | Off | Opens the shared, live [Card Library](#card-library-edit-cards-together-live) for this room. |
| **Room music** | Classic | The music style every phone and the TV play. The host can also change it mid-game from the Sound menu. Each player can opt out and pick their own style under **My music**. |
| **Card packs** | Base Set + Community | Any mix of the [packs](#card-packs) below. |

---

## The TV screen

Tap **Open stream screen** in the lobby (or open `/?watch=ROOMCODE`) on a TV, laptop or projector, or share that window on Discord. It shows the room code and join address, the black card, a pile of played cards, each reveal, the winner and a live scoreboard. Click **Click to start the show** once to allow sound, and press **F** for fullscreen.

It keeps the room watching between turns:
- **A seat for every player** with a little fan of face-down cards that reacts live to what they do on their phone: the cards shuffle while they flick through their hand, rise and glow when they pick one, show a pencil while they write a blank card, and turn into a ✓ once they've played. Only the *activity* is shown, never the cards themselves.
- **The Card Czar spotlight** with a crown, plus a big "Round 3 · Maya is the Card Czar" intro at the start of each round.
- **"Waiting on Alex…"** when only one or two players are left, and an **"All cards are in!"** splash before judging.
- **No spoilers:** as the Czar reveals cards, each answer shows on the TV, but the card the Czar is leaning towards stays secret until they pick the winner, and the scoreboard waits for the drumroll.
- **Fits any screen:** every part of the board (black card, seats, played cards, scoreboard, podium) measures its space and scales to fit, for any window size or shape and any number of players up to 16. The played cards are sized and arranged in columns so every submission is visible at once, with the black card and the Czar beside them.

The TV always plays the room's music style (set by the host) and shows what's playing in its header, e.g. "♪ Lounge Jazz · Bossa Antigua". When a TV screen is connected, the music moves to the TV so phones stay quiet (each phone can turn its own music back **On** in its sound settings).

<p align="center">
  <img src="docs/screenshots/tv-lobby.webp" alt="TV screen in the lobby: join address and room code" width="420">
  <img src="docs/screenshots/tv-playing.webp" alt="TV screen while players choose, with who has played" width="420">
</p>
<p align="center">
  <img src="docs/screenshots/tv-winner.webp" alt="TV screen: round winner" width="420">
  <img src="docs/screenshots/tv-gameover.webp" alt="TV screen: final podium" width="420">
</p>

### Cast it to a Chromecast

When the server has a `CAST_APP_ID` (see below), the lobby's stream panel shows a **Cast to TV** button in Chrome on Android (and desktop Chrome). Tap it, pick the Chromecast, and the TV shows the stream screen with sound while your phone stays your own hand of cards. Lock your phone, leave or rejoin, and the TV keeps going. Tap **Stop casting** to close it. iPhones can't start a cast from the browser, but anyone with an Android phone or a laptop can.

One-time setup:
1. Sign in to the [Google Cast SDK Developer Console](https://cast.google.com/publish) (one-time US$5 registration).
2. **Add new application → Custom Receiver**, with the receiver URL `https://<your-domain>/cast.html`. It must be HTTPS, which a Cloudflare tunnel already gives you.
3. Copy the 8-character **Application ID** and start the server with `CAST_APP_ID=<that id>`.
4. Until you publish the app in the console, Chromecasts only run it if they are registered there as test devices: **Add new device** with the serial number printed on the device (or in the Google Home app), then restart the Chromecast.

To check the receiver without a Chromecast, open `/cast.html?code=ABCD` in a browser.

### Slideshow: a wallpaper for the TV

Open **`/slideshow.html`** on a TV between games (or at a party) and it plays fake games on a loop with real cards: round intros, players browsing and changing their picks, the czar revealing answers, drumroll, winner and confetti, a podium after each game, then a "Join on your phone" title card. It plays the music too. No room or players needed. Press **F** for fullscreen.

It opens on a **setup screen** where you pick the language, the card packs, the music (one style, or shuffle for a new style each game), sound on/off, the speed and the rounds per game, then press **Start the show**. Your choices are remembered in that browser.

**Copy TV link** gives a link with those settings that skips the setup screen, for a TV or a computer you leave running (one click there to allow sound). You can also write the link yourself:

| Option | Example | Default |
|---|---|---|
| `go` | `?go=1` | show the setup screen |
| `lang` | `lang=fr` | the browser's language |
| `packs` | `packs=fr-quebec` | Base Set (English) or Pack Français + Pack Québécois (French) |
| `style` | `style=edm` (or `shuffle`) | `shuffle` |
| `speed` | `speed=fast`, `normal`, `slow` | `normal` |
| `rounds` | `rounds=3` (2 to 10) | `4` |
| `mute` | `mute=1` | sound on |

For example: `/slideshow.html?go=1&lang=fr&packs=fr-quebec&style=vibes&rounds=3`.

## All pages and settings (`/hub.html`)

One page lists everything, with what you may do from where you are and a few live numbers: playing (open games, the TV screen for a code, the slideshow in French or English), cards (the card manager, and the Card Workshop for writing a card quickly on a phone), settings for this device (language, your name, the Workshop code), the server (control panel, access settings, whether you are admin) and the developer tools. The home screen links to it.

## Card Library: edit cards together, live

When the host turns on **Card editing** before starting, everyone in the room gets a **Card Library** (a button in the lobby and in the game's top bar). It holds every card in the selected packs, with search and filters (black, white, changed, removed).

- **Edit** a card's text, **remove** a card from this game's deck (and put it back), or write a **new card**.
- **See everyone live.** The top of the screen shows who is in the library and what they're doing. A pinned **Live now** strip shows every card someone is looking at, editing or writing, in that person's color, with their text appearing as they type.
- **One editor per card.** While someone edits a card, others can watch but can't edit it at the same time.
- **Only this room.** Changes never touch the official packs or the community cards. Changes made before the game shape the deck; during a game they apply to cards still in the deck (cards already in hands keep their text).

<p align="center">
  <img src="docs/screenshots/library.webp" alt="Card Library with who's here and the Live now strip" width="240">
  <img src="docs/screenshots/library-card.webp" alt="Looking at a card while someone else edits it" width="240">
  <img src="docs/screenshots/library-create.webp" alt="Writing a new card" width="240">
</p>

## Card Workshop: community cards and custom packs

From the home screen (or **Add a card** in the lobby), anyone can write black or white cards in English or French. They are saved on the server and offered in every game as the **Community Cards** pack. You can browse everyone's cards, like your favorites and delete your own.

<p align="center">
  <img src="docs/screenshots/workshop.webp" alt="Card Workshop: writing a community card with a live preview" width="240">
</p>

Tips: use `_` for each blank. Black cards written in the Workshop need at least 1 and at most 3. Cards are up to 160 characters.

### Custom packs

Keep your own cards together in a pack, then pick it in the lobby like any other (it shows under **Custom packs**).

- **Make a pack** with **New pack** under **My packs**, or pick **+ New pack…** in **Save to**.
- **Add cards** by choosing the pack in **Save to** before saving a card, or with **+ Pack** on any community card.
- **Open a pack** to manage its cards: search and filter them, tap one of yours to edit it, or remove it (×). Rename or delete the pack.
- **Move cards between packs**: tap **Select**, pick cards (or **Select all**), then **Copy to…** one of your packs, **Move to…** another of your packs, or **Remove** them. Copying works from any pack (built-in, community or someone else's), so you can collect your favorite cards into one pack. Cards already in the target pack are skipped.
- **Export** downloads any pack (yours, someone else's or a built-in one) as a `.json` file in the same layout as `data/packs/*.json`. **Import** turns such a file into a new pack of yours; cards that are empty, too long or repeated are skipped. **Copy to my packs** does both in one step.

### Card manager (`/cards.html`)

A full-window page for every pack and card, made for a computer (open it from the Workshop or the control panel).

- **Packs** on the left (search, filter by language, new pack, import), **cards** in the middle, the chosen card or pack on the right.
- **All cards** lists every card of every pack at once; **Repeats only** shows the cards found in more than one pack, with the packs they are in.
- **Add many cards at once**: paste several lines in the box at the top of a pack. In **Auto**, lines with `_` become black cards and the others white.
- **In games**: click a card to see how it did in real games: how often a prompt was shown and judged, or a white card dealt, played, won and traded away, and every combination it was played in (the prompt with the answers filled in), how many times and how many times it won, the most played first. Click a card in a combination to open it. Sort the list by **Most played**, **Most wins** or **Never played first**. This is kept across games and restarts in `card-stats.json` in the data folder (written-in blank cards and Rando included; games with simulated players are not counted), and a card keeps its history when you edit its text.
- **Select** with click, Ctrl-click and Shift-click, then copy, move or delete. Or drag the cards onto a pack on the left (hold Shift to move). Double-click a card to edit it.
- **Share a pack** you made (open it, then **Who can change it** on the right): tick **Everyone can edit** so anyone with the Workshop code (or on your network) can change its cards, or **Copy the invite link** and send it to the people who should help; opening the link lets them add, change and delete its cards (in the card manager and the Workshop). Only you (and the admin) can rename the pack, delete it or change who can edit; **New link** makes the old one stop working, **Stop sharing** takes every right back. Shared packs show 👥.
- **Live with others**: everyone with the page open shows at the top right (click someone to jump to the card they are on). Colored dots show who is in which pack, the card each person has selected gets their color, and while someone edits a card you see their text as they type, or what they are writing in the "write a card" box. Changes made by others (here or in the Workshop) appear at once: the list reloads and the changed cards flash. Click your own name to change how others see you.
- **Chat** with everyone who has the page open, in the strip under the top bar. It shows the last 3 messages; **All messages** expands it to the whole conversation (and remembers that). Each message shows the pack its writer was in (click it to go there). The server keeps the last 200 messages in memory, so a page opened later sees them; a restart clears them. Press `C` to write.
- Shortcuts: `/` search, `N` write a card, `↑`/`↓` move (Shift selects), `Enter` edit, `Ctrl A` select all, `Del` delete, `Esc` clear.
- On your network (or with the admin password from outside) you can add, edit and delete cards in **every** pack: custom packs, community cards and the built-in packs. Anyone else with the Workshop code can change the packs made on their own device, and make an editable copy of any other.
- Changes to a built-in pack never touch the files in `data/packs`: they are saved in `$DATA_DIR/pack-edits.json` (the `/data` volume with Docker), so updating the game keeps them. Changed packs show ✎; **Reset to the original** puts one back as it came. Games use the changed cards.

### Hall of Fame

Open **🏆 Hall of Fame** from *All pages & settings* (or from the game over screen) at `/hall.html` to rediscover the funny ones. Pick a pack (or *All packs*) and you get:

- **Rediscover**: a random winning answer on a big card, with who won it. Tap *Another one*, or tick *Losers too* for the answers that didn't win.
- **Highlights**: the answer with the most wins, the best win rate, the favourite prompt, the answer that's always played and never wins, the top player, the best written-in card, Rando's wins and the latest win.
- **Charts**: wins per player, rounds per day, the answers with the most wins, wins out of plays for the most played answers, and who each judge picked the most.
- **Winning answers**, **Round history** (every round with every answer and who played it) and **All cards** (every card of the pack with how often it was shown, played and won; click one to see who played it and every combination it was played with). Click a player's name to see only their rounds and wins.

Totals come from `card-stats.json`; names and dates come from `round-history.json` in the data folder (the newest 5000 rounds, recorded since this page was added; games with simulated players are not recorded).

Every custom pack can be picked by everyone on the server, but only the browser that made it can change it (like community cards). Exporting it is the way to keep a copy. Packs are saved in `$DATA_DIR/custom-packs.json`.

## Access from outside your network

People on your **LAN** never need a password or code: this computer, phones and laptops on the Wi-Fi opening `http://<this-computer's-IP>:3000`, and Docker's own network. Everyone else (**outside**) can be asked for:

- **A site password** (off until you set one): a password screen before they can play at all.
- **A Card Workshop code** (on by default): 4 letters before they can write cards, like them or manage packs. Browsing and playing stay open.

Turn both on or off, set the password and get a new code in the control panel (`/admin.html`, section **Access**). The code is also printed in the server log at startup. A new password signs everyone outside out; a new code stops the old one working. Wrong guesses are limited to 10 per 15 minutes per address. A Chromecast receives a watch-only pass for its room from the phone that casts, so it needs no password.

How the server tells them apart: a connection is **LAN** when it comes from a private address (`10.x`, `172.16–31.x`, `192.168.x`, loopback) **and** carries no proxy header. Tunnels and reverse proxies (Cloudflare, nginx, Caddy…) connect from your own machine but always add a forwarding header, so their visitors count as outside. That also means a friend on your Wi-Fi who opens your public address (e.g. `cards.example.com`) counts as outside; give them the LAN address instead.

> **Port forwarding with Docker Desktop:** Docker Desktop's port relay makes *every* connection look like it comes from the Docker network, including strangers arriving through a forwarded port. Use a tunnel instead, or start the server with `TRUST_LAN=off` (everyone is treated as outside, and the control panel then needs `ADMIN_KEY`). The **Access** section shows how the server sees the browser you're using, so you can check from a phone on mobile data.

## Card packs

| Pack | Language | Black | White |
|---|---|---:|---:|
| Base Set | EN | 279 | 1270 |
| Red Box Expansion | EN | 73 | 282 |
| Blue Box Expansion | EN | 81 | 240 |
| Green Box Expansion | EN | 56 | 249 |
| Absurd Box | EN | 45 | 257 |
| Family Edition (kid-friendly) | EN | 68 | 347 |
| 90s Nostalgia, 2000s Nostalgia, College, Dad, Fantasy, Food, Geek, Science, Sci-Fi, World Wide Web | EN | 5–9 each | 21–26 each |
| Pack Français (original) | FR | 56 | 180 |
| Pack Québécois (original, adults only: joual, poutine, hiver, Bye Bye, memes d'ici, and a lot of cochonneries) | FR | 100 | 500 |
| qc2-M (original, adults only and much rougher: gore, cul, humour noir, mèmes viraux, clichés sur Montréal, Laval et les régions, fiascos et scandales du Québec) | FR | 100 | 325 |
| qc2-M Remix (qc2-M retravaillé : mêmes thèmes, cartes noires corrigées pour que tout s'accorde, cartes blanches de 6 mots max, une seule idée par carte, sans verbe à l'infinitif ni nom de ville tout seul) | FR | 100 | 439 |
| AI-optimized-french quebec culture (original, adults only: culture québécoise, cul, humour noir, satire méchante des mononcles, des boomers et des institutions; cartes blanches courtes, écrites pour marcher avec presque toutes les noires) | FR | 100 | 423 |
| Community Cards / Cartes de la communauté | EN / FR | grows as players write cards | |
| Custom packs | EN / FR | made by players in the [Card Workshop](#custom-packs) | |

The official packs come from [JSON Against Humanity](https://github.com/crhallberg/json-against-humanity) and can be re-imported with `npm run import-packs`.

**Cards added while you play.** A game reads its packs when it starts. To bring in cards added since then (new community cards, or cards added to a custom pack), the host taps **↻ Refresh card packs** in the scores sheet (the score button, top right); the new cards are shuffled into the deck, and cards already in the game are skipped. In the lobby, the same button next to **Card packs** updates the list and its counts.

---

## Run it yourself

You need [Node.js](https://nodejs.org/) 18 or newer.

```bash
npm install
npm start
```

Open <http://localhost:3000>. The server listens on every network interface, so other devices can join.

### Play with friends in the same room

Everyone on the same Wi-Fi can join at `http://<your-computer's-IP>:3000`. On Windows, find the IP with `ipconfig` (the "IPv4 Address" line), and allow Node.js through the firewall on private networks if asked.

### Play with friends anywhere

Use a tunnel to get a public `https://` link without touching your router, for example Cloudflare's free [`cloudflared`](https://github.com/cloudflare/cloudflared):

```bash
cloudflared tunnel --url http://localhost:3000
```

Set `NODE_ENV=production` when the game is reachable from the internet, so the developer tools (fake players) are turned off.

### Deploy it

It's a single Node.js process (Express + Socket.IO) with no build step, so any host with WebSocket support works.

#### With Docker Compose (easiest)

```bash
cp .env.example .env      # optional: change the port and keys in .env
docker compose up -d      # build and start; it restarts on its own after a reboot
```

Open `http://localhost:3000` (or your `HOST_PORT`). Everything you'd want to change lives in `.env`:

| Setting in `.env` | What it does |
|---|---|
| `HOST_PORT` | The port players connect to (and the one to forward on your router). The game keeps using 3000 inside the container. |
| `ADMIN_KEY` | Key for the control panel from outside your LAN. On the LAN it opens without one. Leave it empty to choose a password in the panel instead (first time: `/admin.html?pass=12341234`). |
| `DEV_KEY` | Optional: turns the developer tools (fake players) on for whoever opens `/?dev=<key>`. |
| `CAST_APP_ID` | Optional: shows **Cast to TV** in the lobby ([setup](#cast-it-to-a-chromecast)). |
| `TRUST_LAN` | Optional: `off` treats the LAN as outside too. Set it if you forward a port on your router instead of using a tunnel ([why](#access-from-outside-your-network)). |

Useful commands: `docker compose logs -f` (see what's happening), `docker compose up -d --build` (after updating the code), `docker compose down` (stop). Community cards, custom packs and access settings live in the `cae-data` volume, so they survive updates and restarts. The container has a health check, so `docker ps` (or Portainer, Unraid…) shows whether the game is healthy.

#### With plain Docker

```bash
docker build -t cards-against-everyone .
docker run -d --name cae --restart unless-stopped -p 3000:3000 -v cae-data:/data cards-against-everyone
```

To use another port, change only the left number: `-p 8080:3000` makes it `http://<your-computer>:8080`. Add `-e ADMIN_KEY=…`, `-e DEV_KEY=…` or `-e CAST_APP_ID=…` to set the options above.

#### On a hosting service

On Railway, Fly.io or Render, deploy from the repository (the `Dockerfile` is picked up automatically) and mount a persistent volume at `/data` so community cards survive restarts.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DATA_DIR` | `./data` | Where community cards (`community.json`), custom packs (`custom-packs.json`) and access settings (`access.json`) are saved |
| `NODE_ENV` | | Set to `production` to turn off the developer tools |
| `DEV_KEY` | | Turns the developer tools back on in production for whoever opens `/?dev=<key>` |
| `ADMIN_KEY` | | Lets you open the control panel (`/admin.html`) from outside your LAN, by entering this key. Without it, choose a password in the panel (first time: `/admin.html?pass=12341234`) |
| `CAST_APP_ID` | | Google Cast receiver application id; shows **Cast to TV** in the lobby ([setup](#cast-it-to-a-chromecast)) |
| `TRUST_LAN` | | Set to `off` to treat the LAN as outside too ([access](#access-from-outside-your-network)) |
| `CARD_POSTS_PER_MINUTE` | `30` | New cards and packs one address may add per minute (the admin's card manager has no limit) |

### Control panel

Open **`/admin.html`** to see every game on the server, live (refreshed every 2 seconds): games in progress, players online, TV screens, connections, uptime and memory, then one card per room with its status and round, the current black card, who has played and who everyone is waiting on, each player's score and connection, the room's settings and music, the cards left in the deck, plus **Watch** and **Copy invite** buttons.

**System** (at the top) shows how the server is doing, with a graph of the last 5 minutes for each, refreshed every 2 seconds: CPU used by the game server (and, in Docker, by the container and its CPU limit, plus the whole machine), memory (the game server, the container against its limit, the machine), responsiveness (how long the server takes before it can answer; under 50 ms feels instant), game traffic (requests per second, data in and out, live connections), network traffic of the container or machine (Linux), free disk space where cards and settings are saved, and the machine itself (cores, CPU, memory, system, load). In Docker the container's numbers are read from its cgroup, so no extra setup is needed.

**Connections** (at the bottom) lists everyone who used the server in the last 24 hours, one line per address and browser: their name when they have one (player name in a game, name in the card manager, kept after they leave), their address (tagged IPv4 or IPv6, and as this computer, a private network or the internet; **As seen / IPv4 / IPv6** shows them in one form where both exist) and device, where they are now (a game, a TV screen, the card manager), how many requests they made (API calls, pages, errors), live messages and open connections, and the data both ways. Click a line for the full browser string and the API calls they use most. **Online only** hides the rest. It is kept in memory, so a restart clears it.

It also holds the **Access** settings: the site password and the Card Workshop code ([details](#access-from-outside-your-network)).

It opens freely on your LAN. From outside (including through a tunnel or reverse proxy), it asks for the admin password: the `ADMIN_KEY` the server was started with, or else the one chosen in the panel (**Access → Admin password**, saved hashed in `access.json`).

**First run from outside:** while no admin password exists at all, open **`/admin.html?pass=12341234`** once and choose one. That setup link only lets you pick the password, and stops working as soon as one is saved (or when `ADMIN_KEY` is set). Do it right after putting the server online, since anyone who knows the link could claim the panel first.

Games live in memory: restarting the server ends the games in progress (community cards, custom packs and access settings are kept). When the server is stopped (`docker stop`, Ctrl+C), it saves anything pending and exits right away.

---

## Development

```bash
npm run dev    # restarts the server when server files change
npm test       # end-to-end tests: simulated players play full games over Socket.IO
```

**Multi-phone simulator.** Open <http://localhost:3000/dev.html> to see 3–10 phones side by side in one browser window, already in the same room, plus an optional TV screen. Developer tools (a **DEV** button in the game) can also add bots that play automatically, including as Czar.

**How it's built**

| Path | What's there |
|---|---|
| `server/index.js` | Express server, Socket.IO events, the community cards API |
| `server/game.js` | The game itself: rooms, rounds, decks, scoring, and each player's view of the game |
| `server/library.js` | The live Card Library: room edits, new cards, who's looking at what, edit locks |
| `server/cards.js` | Card packs and community cards |
| `server/bots.js` | Bot players for testing |
| `public/js/app.js` | The whole interface (plain JavaScript modules, no framework, no build step) |
| `public/js/audio.js` | Music and synthesized sound effects |
| `public/js/i18n.js` | All interface text, in English and French |
| `data/packs/` | Card packs (JSON) |
| `test/` | End-to-end tests |

When adding interface text, add it in both languages in `public/js/i18n.js`.

## Credits and license

- **Cards:** the official cards are from [Cards Against Humanity](https://www.cardsagainsthumanity.com/), used under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), via [JSON Against Humanity](https://github.com/crhallberg/json-against-humanity).
- **Music:** all tracks by Kevin MacLeod ([incompetech.com](https://incompetech.com/)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Re-encoded to 128 kbps with matched loudness. Sound effects are generated in the browser.

  | Style | Lobby | Playing | Judging | Game over |
  |---|---|---|---|---|
  | Classic | Local Forecast – Elevator, Merry Go | Fluffing a Duck, Quirky Dog | Sneaky Snitch, Amazing Plan | Monkeys Spinning Monkeys, Happy Alley |
  | Lounge Jazz | Lobby Time, Airport Lounge | Bossa Antigua, Hep Cats | Investigations, Spy Glass | Easy Lemon, George Street Shuffle |
  | 8-bit Arcade | Pixelland, Arcadia | Itty Bitty 8 Bit, Bit Quest | 8bit Dungeon Boss, Space Fighter Loop | Pixel Peeker Polka – faster, Pixel Peeker Polka – slower |
  | Chill | Wallpaper, Fretless | Carefree, Rollin at 5 | Hackbeat, Groove Grove | Sidewalk Shade, Bright Wish |
  | Silly Chase | Scheming Weasel (faster), Fun in a Bottle | 8bit Dungeon Level, Run Amok | Investigations, Hidden Agenda | Carefree, Spazzmatica Polka |
  | EDM | Electrodoodle, Club Diver | Pamgaea, Electro Cabello | Ouroboros, Volatile Reaction | Raving Energy, Neon Laser Horizon |
  | Good Vibes | Life of Riley, Daily Beetle | Feelin Good, Upbeat Forever | Funky Chunk, Funkorama | Beachfront Celebration, Cheery Monday |
- **Font:** [Inter](https://rsms.me/inter/).

This is a non-commercial fan project and is not affiliated with or endorsed by Cards Against Humanity LLC. Because it includes CC BY-NC-SA content, it may not be used commercially.
