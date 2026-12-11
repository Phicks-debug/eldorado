// Decides how far the play screen may undo: only actions that showed the player nothing new can be taken back.
import type { State } from "../engine/game.ts";

// A fingerprint of everything face down. It changes when a card is drawn, a pile is shuffled, a cave token is
// taken, or a curse, hero or Muisca card is turned over. Undo is offered only while it stays the same.
export function hiddenKey(state: State): string {
  const heroes = state.heroes;

  return [
    state.seed,
    state.players.map((player) => player.draw.length).join(","),
    Object.values(state.caves)
      .map((stack) => stack.length)
      .join(","),
    heroes ? `${heroes.heroPile.length},${heroes.curses.length},${heroes.supply.length}` : "",
    state.market.tribe.length,
  ].join("|");
}
