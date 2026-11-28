# Cards Against Everyone

A mobile-first, real-time party card game in the spirit of Cards Against Humanity. Everyone plays on their own phone; the group can write its own prompts and answers in the **Card Workshop**.

## Run locally

```bash
npm install
npm start          # http://localhost:3000
npm run dev        # auto-restart on server changes
npm test           # end-to-end tests (simulated players over Socket.IO)
```

Friends on the same Wi-Fi can join via `http://<your-computer-ip>:3000`.

## Deploy

It's a single Node process (Express + Socket.IO) with no build step. Any host that supports WebSockets works.

- **Docker**: `docker build -t cae . && docker run -p 3000:3000 -v cae-data:/data cae`
- **Railway / Fly.io / Render**: deploy from the repo (the `Dockerfile` is picked up automatically), and mount a persistent volume at `/data` so community cards survive restarts.

Environment variables:

| Variable   | Default   | Purpose                                            |
|------------|-----------|----------------------------------------------------|
| `PORT`     | `3000`    | HTTP port                                          |
| `DATA_DIR` | `./data`  | Where `community.json` (player-made cards) is saved |

> Without a persistent volume, community cards are lost when the host restarts the container (e.g. Render's free tier).

## How to play

1. One person taps **Create a game** and shares the 4-letter code / invite link.
2. The host picks card packs and house rules, then starts (3+ players, Rando counts).
3. Each round the **Card Czar** reads the black card; everyone else plays white cards anonymously.
4. The Czar flips the cards one by one, picks a favorite, and its owner scores a point.
5. First to the target score wins.

House rules: blank write-in cards, Rando Cardrissian (a bot player), and Rebooting the Universe (spend a point to redraw your hand). Pick 3 cards make everyone draw 2 extra.

### Card Library (live card editing)

If the host turns on **Card editing** in the lobby (before starting), everyone gets a shared **Card Library**: every card in the selected packs, searchable and filterable. Players can fix a card's text, take cards out of the deck (and put them back), or write new ones. It's all live: you see who is in the library, which card each person is looking at, and what someone is typing while they edit or write a card. Only one person can edit a card at a time.

Changes only affect that room (official packs and community cards are never modified). During a game they apply to cards still in the deck; cards already in hands keep their text.

## Cards

- `data/packs/en-*.json` — official Cards Against Humanity packs, imported from [JSON Against Humanity](https://github.com/crhallberg/json-against-humanity) with `npm run import-packs`.
- `data/packs/fr-base.json` — an original French pack.
- Community cards — created in-app, stored in `$DATA_DIR/community.json`, and offered as the "Community Cards" pack (one per language).

## License

Cards Against Humanity content is used under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/); this project is non-commercial and not affiliated with Cards Against Humanity LLC.
