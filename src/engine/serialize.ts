// Saves and restores a game as JSON. The built map is not stored: it is rebuilt from its definition on load, with
// the valley tiles laid on it again.
import { DEFAULT_RULINGS } from "./game.ts";
import type { State } from "./game.ts";
import { buildMap } from "./map.ts";
import type { MapDef } from "./map.ts";
import { layValleys } from "./valleys.ts";

// Restores a game saved with `saveState`. Fields added after a game was saved get their defaults.
export function loadState(json: string): State {
  const raw = JSON.parse(json) as Omit<State, "map"> & { mapDef: MapDef };
  const { mapDef, ...rest } = raw;
  const state: State = { ...rest, map: buildMap(mapDef) };
  state.valleys ??= [];
  state.map = layValleys(state.map, state.valleys);
  state.heroes ??= null;
  state.config.rulings = { ...DEFAULT_RULINGS, ...state.config.rulings };
  state.turn = {
    ...state.turn,
    queue: state.turn.queue ?? [],
    marketAccess: state.turn.marketAccess ?? false,
    keepToken: state.turn.keepToken ?? false,
  };
  state.turn.moved ??= false;
  state.turn.shrine ??= null;
  state.turn.lift ??= null;
  state.turn.acted ??= true;
  state.dragons ??= [];
  state.treasures ??= {};
  state.market.muisca ??= [];
  state.market.tribe ??= [];
  for (const player of state.players) {
    player.curses ??= [];
    player.unseen ??= [];
    player.hired ??= false;
    player.stored ??= [];
    player.artifacts ??= [];
    player.treasures ??= [];
    player.lifted ??= 0;
  }

  return state;
}

// Turns a game into a JSON string that `loadState` can read back.
export function saveState(state: State): string {
  const { map, ...rest } = state;

  return JSON.stringify({ ...rest, mapDef: map.def });
}
