# Football Bingo

Live bingo for NFL and college games. Friends type a name, get a card, and squares fill themselves from the play-by-play.

- `index.html`: the phone page (GitHub Pages serves this)
- `supabase/functions/bingo/engine.js`: props, card dealing and scoring. Change `PATTERNS`, `FIRST_BONUS` or `MIX` to tune the game.
- `supabase/functions/bingo/service.js`, `index.ts`: the server. It must be redeployed after any change under `supabase/`.
- `supabase/migrations/`: the database tables
- `tools/`: calibrate prop odds, simulate scoring, replay a finished game, and preview locally

Game data comes from ESPN's unofficial public feed, which can change without notice.
