# Agent rules

Commands and folder layout are in `README.md`.

## Key features

A change to how one of these behaves is a long-term change. Open its PR with the `owner-review` label and do not merge it until the owner says yes. The `owner-review` check fails while a PR carries that label.

- **Map editor**: laying, moving, turning, checking and saving maps. `src/ui/maps.ts`, `src/ui/edit.ts`, `src/engine/map.ts`.
- **Play screen**: playing a game on the board. `src/ui/play.ts`, `src/ui/board.ts`.
- **Generator and bots**: the map balance score, the map generator and the bots that play. `src/mapgen/`, `src/bot/`.
