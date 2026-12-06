# Project notes

- Stack: Node + Express + Socket.IO server (`server/`), vanilla ES-module frontend (`public/`), no build step.
- Commands: `npm start`, `npm run dev`, `npm test` (spawns the server on port 3999 and plays full games with socket.io-client).
- Game state machine lives in `server/game.js` (`Room`); server sends each player a personalized view via `viewFor()`.
- Card packs: `data/packs/*.json`; community cards persist to `$DATA_DIR/community.json`, custom packs to `$DATA_DIR/custom-packs.json`.
- Access for outside visitors (site password, Card Workshop code, LAN detection) lives in `server/access.js`; settings persist to `$DATA_DIR/access.json`.
- The card manager page (`/cards.html`, `public/js/cards.js`) sends `x-card-manager: 1`; for an admin, `viewerOf()` in `server/index.js` then returns `cards.ADMIN_OWNER`, which may change every custom pack and community card. Pack creation and imports always use the device id (`deviceOf()`).
- Custom packs can be shared by their maker: `editAll` (everyone with Workshop access) or `editors` (devices that opened the invite link, `invite` token). Card changes go through `editPack()` (maker, editors, admin); rename, delete and sharing through `ownPack()` (maker, admin). Summaries carry `mine` (maker) and `canEdit`.
- `/hub.html` (`public/js/hub.js`, data from `GET /api/hub`) lists every page and setting; the home screen's former Workshop link points there. Add new pages to it.
- `server/visitors.js` counts requests, data and live messages per visitor (address + user agent) for the control panel's Connections list (`connections` in `/api/admin/status`); names come from `socketInfo()` in `server/index.js`.
- `server/monitor.js` samples CPU, memory, event-loop delay, traffic, network and disk every 2 s (5 min kept) for the control panel's System section (`monitor` in `/api/admin/status`); container numbers come from cgroup v2/v1 and /proc (MONITOR_CGROUP_ROOT / MONITOR_PROC_ROOT move them for tests).
- Card manager live view: sockets send `mgr:state` (pack, selected card, inline-edit draft, "write a card" text) and get `mgr:people`; every successful change under `/api/custom-packs`, `/api/community` and `/api/packs` emits `mgr:changed { packs, by, name }` (see `changedPacks()` in `server/index.js`; `packs: null` = reload the pack list). The page sends `x-mgr-sid` so it can skip its own changes.
- Card manager chat: `mgr:chat { text }` (only after `mgr:state`, 300 characters, 5 per 5 seconds) is sent to everyone as `{ id, name, text, at, view }`; a page gets the last 200 as `mgr:chatlog` when it joins. In memory only.
- Built-in packs are never written: the admin's changes to them are an overlay in `$DATA_DIR/pack-edits.json` (`packEdits` in `server/cards.js`, keyed by "type:original text"); `builtinCards()` applies it, and `getPackCards()`/`getPack()` go through it. Built-in card ids are `o<index>` for shipped cards, a UUID for added ones.
- Dump & Trade (`settings.dumpTrade` = every N rounds, 0 = off): `voteDump()`/`checkDump()` in `game.js`, socket `game:dump { on }`; when every connected human (not sim bots) voted, every hand is redrawn at its current size. The view carries `dump { readyIn, votes, needed, count }`.
- UI strings live in `public/js/i18n.js` (EN + FR) — add every new string to both languages.
- The TV screen (`Stream()` in `app.js`) sizes everything in `--u` units; areas marked `.st-box > .st-fit` are shrunk to fit by `fitBox`, and the played cards by `fitSubs`. Don't give TV elements fixed px or vh sizes.
- On a computer, the lobby and home screen are scaled with the window by `fitPage` (`--fit`); the lobby's three-column layout lives in the `.lobby-cols` rules in `style.css`.
