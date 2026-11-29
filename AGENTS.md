# Project notes

- Stack: Node + Express + Socket.IO server (`server/`), vanilla ES-module frontend (`public/`), no build step.
- Commands: `npm start`, `npm run dev`, `npm test` (spawns the server on port 3999 and plays full games with socket.io-client).
- Game state machine lives in `server/game.js` (`Room`); server sends each player a personalized view via `viewFor()`.
- Card packs: `data/packs/*.json`; community cards persist to `$DATA_DIR/community.json`, custom packs to `$DATA_DIR/custom-packs.json`.
- Access for outside visitors (site password, Card Workshop code, LAN detection) lives in `server/access.js`; settings persist to `$DATA_DIR/access.json`.
- UI strings live in `public/js/i18n.js` (EN + FR) — add every new string to both languages.
- The TV screen (`Stream()` in `app.js`) sizes everything in `--u` units; areas marked `.st-box > .st-fit` are shrunk to fit by `fitBox`, and the played cards by `fitSubs`. Don't give TV elements fixed px or vh sizes.
- On a computer, the lobby and home screen are scaled with the window by `fitPage` (`--fit`); the lobby's three-column layout lives in the `.lobby-cols` rules in `style.css`.
