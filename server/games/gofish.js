// Go Fish (Pêche / Va à la pêche): a standard 52-card deck, 2 to 6 players. Each player gets 7
// cards (5 with 4 or more players); the rest is the pond. On your turn you ask another player for
// a rank you already hold. If they have any, they hand them all over and you ask again. If not,
// "Go Fish!": you draw from the pond; drawing the rank you asked for lets you go again, anything
// else ends your turn. Four of a rank make a book, laid down at once. A player whose hand runs
// empty draws a card from the pond on their turn (with an empty pond they are out). The game ends
// when all 13 books are down; the most books wins (ties share the win).
//
// ---------- Contract with the client (public/js/gofish.js) ----------
// Game id 'gofish'. Cards are strings: rank + suit, ranks A 2 3 4 5 6 7 8 9 10 J Q K, suits C D H S
// ('10H', 'QS', 'AC').
//
// Client -> server (socket.io, each with an ack callback { ok, error? }):
//   fish:ask { targetId, rank }       on your turn; you must hold that rank, target must hold cards.
//                                     ack { ok, got: n, drew: bool } (got 0 = Go Fish)
//   fish:addBot / fish:removeBot { playerId }   host, lobby or game over
//   game:start, game:lobby, settings:update { maxPlayers 2-6, turnTime, lang }, room:game { game }
//   (shared with the other games)
//
// Server -> client: 'state' with viewFor(playerId):
//   { game: 'gofish', code, lang, phase: 'lobby' | 'playing' | 'gameOver', round, hostId,
//     settings: { maxPlayers, turnTime, musicStyle, public }, screens, simSpeed,
//     seats: [playerId...] (turn order), turn: playerId | null,
//     pond: number (cards left to draw),
//     moveNo: number (changes on every move),
//     lastAsk: null | { n, askerId, targetId, rank, got, fished, drewMatch, card?, again }
//        got = cards handed over (0 = Go Fish); fished = drew from the pond;
//        drewMatch = the drawn card was the asked rank (then card = that card, shown to all);
//        again = the asker plays again.
//     log: [{ n, kind, ... }] last 12, newest last; kinds:
//        ask   { playerId, targetId, rank, got }
//        fish  { playerId, match, card? }        (card only when match)
//        book  { playerId, rank }
//        draw  { playerId }                       (empty hand refilled from the pond)
//        out   { playerId }                       (no cards and the pond is empty)
//     turnEndsIn: ms | null (time limit), awayEndsIn: ms | null (current player dropped out),
//     gameWinnerId: playerId | null, winners: [playerId...] (all tied winners, at game over),
//     results: null | [{ playerId, name, books, ranks }] best first (game over),
//     players: [{ id, name, connected, isBot, sim, score (= books), cards, books: [rank...], out }],
//     me: null | { id, hand: [card...] sorted by rank, canAsk: [rank...] (ranks you hold),
//                  drew: card | null (what you drew from the pond on your last Go Fish, until the next move) } }
//
// Bots: added by the host (isBot) or the dev's sim players; they remember who asked for what.
// Settings: turnTime (seconds, 0 = off) asks for you when time runs out; a player who dropped out
// on their turn is played for after FISH_AWAY_MS (20 s).
