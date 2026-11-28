# Project notes

- Stack: Node + Express + Socket.IO server (`server/`), vanilla ES-module frontend (`public/`), no build step.
- Commands: `npm start`, `npm run dev`, `npm test` (spawns the server on port 3999 and plays full games with socket.io-client).
- Game state machine lives in `server/game.js` (`Room`); server sends each player a personalized view via `viewFor()`.
- Card packs: `data/packs/*.json`; community cards persist to `$DATA_DIR/community.json`.
- UI strings live in `public/js/i18n.js` (EN + FR) — add every new string to both languages.
