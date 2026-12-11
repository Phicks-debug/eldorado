// Where the curses of Heroes & Hexes meet shrines, treasures and caves. H is research/heroes-hexes.md,
// M is research/muisca.md, D is research/dragons.md, R is research/base-rules.md.
import { expect, test } from "bun:test";
import { DEFAULT_RULINGS, applyAction, createGame, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import type { GameMap, MapDef } from "../src/engine/map.ts";
import { officialMap } from "../src/engine/maps.ts";
import { buildMap } from "../src/engine/map.ts";
import { addDragons } from "./dragons-helpers.ts";
import { open } from "./helpers.ts";
import { heroMap, picks, setHeroBlockade, stackCurses } from "./heroes-helpers.ts";
import { shrineMap } from "./muisca-helpers.ts";

const NAMES = ["Ann", "Ben", "Cas"];
// A generated Heroes & Hexes map with a blockade seam next to a cave, written out here so a change to the generator
// cannot move the spaces the test needs.
const CAVE_BEHIND_BLOCKADE: MapDef = {
  id: "cave-behind-blockade",
  name: "Cave behind a blockade",
  placements: [
    { tile: "B", q: 0, r: 0, rot: 0 },
    { tile: "W", q: 7, r: -4, rot: 4 },
    { tile: "T", q: 11, r: -11, rot: 1 },
    { tile: "V", q: 15, r: -18, rot: 0 },
  ],
  end: { side: "water", q: 12, r: -18, rot: 5 },
  tavern: { side: "village", q: 6, r: -7, rot: 2 },
};

// H 2.5 with M 4.5: a piece moved by Voodoo did not stop there by a card, so the shrine right is gone.
test("Voodoo takes away the right to sacrifice on the shrine the Shaman stopped on", () => {
  const map = shrineMap();
  const state = game(map, { muisca: true });
  const shrine = shamanStop(state, (cell) => map.hexes[cell].shrine !== undefined);
  expect(state.turn.shrine).toBe(0);
  expect(map.hexes[shrine].shrine).toBeDefined();
  voodoo(state);

  expect(state.turn.shrine).toBeNull();
  expect(legalActions(state).some((action) => action.t === "sacrifice")).toBe(false);
});

// H 2.5 with D 4.2: the same for the right to lift a treasure next to the space the Shaman stopped on.
test("Voodoo takes away the right to lift a treasure next to the Shaman's stop", () => {
  const map = buildMap(officialMap("first-game"));
  const state = game(map, { treasures: true });
  state.treasures = {};
  const stop = shamanStop(state, (cell) => freeNeighbour(state, cell, 2) !== undefined, true);
  expect(state.turn.lift).toBe(0);
  expect(state.map.adjacent[stop].some((cell) => state.treasures[cell])).toBe(true);
  voodoo(state);

  expect(state.turn.lift).toBeNull();
  expect(legalActions(state).some((action) => action.t === "treasure")).toBe(false);
});

// H 2.5 with D 4.2: Paralysis moves the other players' pieces and leaves the active player's arrival alone.
test("an opponent moving under Paralysis does not cost the active player the treasure lift", () => {
  const map = heroMap(1);
  const state = game(map, { treasures: true });
  state.treasures = {};
  const demon = Object.keys(map.hexes).find(
    (cell) => map.hexes[cell].terrain === "demon" && (map.hexes[cell].demons ?? 1) === 1,
  ) as string;
  const from = freeNeighbour(state, demon, 0) as string;
  state.players[0].pieces[0].hex = from;
  state.treasures[freeNeighbour(state, demon, 0, from) as string] = "tr2";
  stackCurses(state, ["paralysis"]);
  applyAction(state, { t: "demon", piece: 0, to: demon });
  expect(state.turn.pending[0]?.kind).toBe("shift");
  applyAction(state, {
    t: "pick",
    option: picks(state).find((option) => option !== "skip") as string,
  });
  while (state.turn.pending.length > 0) applyAction(state, { t: "pick", option: "skip" });

  expect(state.players[0].pieces[0].hex).toBe(demon);
  expect(state.turn.lift).toBe(0);
});

// H 2.7 with R 8.2: the curse of a demon blockade comes first, so a token from the cave behind it cannot cancel it.
test("a cave behind a demon blockade is explored only after the blockade's curse", () => {
  const map = buildMap(CAVE_BEHIND_BLOCKADE);
  const state = game(map, {});
  const edge = Object.keys(map.edgeSpot).find((pair) => {
    const [from, to] = pair.split("|");

    return map.hexes[to].cave === true && open(map.hexes[from], from, map, []);
  }) as string;
  const [from, cave] = edge.split("|");
  setHeroBlockade(state, map.edgeSpot[edge], 7);
  state.caves[cave] = ["t_protection"];
  state.players[0].pieces[0].hex = from;
  state.players[0].tokens = [];
  stackCurses(state, ["misfortune"]);
  applyAction(state, { t: "blockade", spot: map.edgeSpot[edge], piece: 0 });

  expect(state.turn.pending).toEqual([]);
  expect(state.players[0].curses).toEqual(["misfortune"]);
  expect(state.players[0].tokens).toEqual(["t_protection"]);
});

// The first empty, standable neighbour of a cell that is not behind a blockade, skipping `skip` of them and `not`.
function freeNeighbour(state: State, cell: string, skip: number, not?: string): string | undefined {
  const map = state.map;
  const taken = state.players.flatMap((player) => player.pieces.map((piece) => piece.hex));

  return map.adjacent[cell].filter(
    (other) =>
      other !== not &&
      open(map.hexes[other], other, map, []) &&
      map.hexes[other].start === undefined &&
      map.hexes[other].shrine === undefined &&
      map.edgeSpot[`${cell}|${other}`] === undefined &&
      !taken.includes(other),
  )[skip];
}

function game(
  map: GameMap,
  modules: { dragons?: boolean; muisca?: boolean; treasures?: boolean },
): State {
  return createGame(map, {
    players: NAMES.map((name) => ({ name: name, bot: null })),
    caves: false,
    heroes: true,
    dragons: modules.dragons,
    muisca: modules.muisca,
    treasures: modules.treasures,
    rulings: DEFAULT_RULINGS,
    seed: 1,
    log: false,
  });
}

// Player 0 moves onto the first cell passing `wanted` with the Shaman and stops, with Voodoo as the next curse.
// With `treasure` a treasure token is laid next to that cell first. Returns the cell.
function shamanStop(state: State, wanted: (cell: string) => boolean, treasure?: boolean): string {
  const player = state.players[0];
  stackCurses(state, ["voodoo"]);
  for (const cell of Object.keys(state.map.hexes).filter(wanted)) {
    const from = freeNeighbour(state, cell, 0);
    if (from === undefined || !open(state.map.hexes[cell], cell, state.map, [])) continue;
    player.pieces[0].hex = from;
    player.hand = ["shaman", "explorer", "sailor", "traveler"];
    const move = legalActions(state).find(
      (action) => action.t === "native" && action.id === "shaman" && action.to === cell,
    );
    if (!move) continue;
    if (treasure) state.treasures[freeNeighbour(state, cell, 1, from) as string] = "tr2";
    applyAction(state, move);
    if (state.turn.active) applyAction(state, { t: "stop" });

    return cell;
  }
  throw new Error("no cell for the Shaman on this map");
}

// The player to the left makes both Voodoo moves, taking the first space offered each time.
function voodoo(state: State): void {
  expect(state.turn.pending[0]?.kind).toBe("shift");
  while (state.turn.pending[0]?.kind === "shift")
    applyAction(state, { t: "pick", option: picks(state)[0] });
}

// D 4.1 with H 2.5: a player who declines the Paralysis move has not moved, so no dragon wakes.
test("declining the Paralysis move wakes no dragon", () => {
  const map = heroMap(1);
  const state = game(map, {});
  addDragons(state);
  const demon = Object.keys(map.hexes).find(
    (cell) => map.hexes[cell].terrain === "demon" && (map.hexes[cell].demons ?? 1) === 1,
  ) as string;
  state.players[0].pieces[0].hex = freeNeighbour(state, demon, 0) as string;
  const idle = state.players[1].pieces[0].hex as string;
  const lair = Object.keys(map.hexes).find(
    (cell) =>
      map.hexes[cell].piece === map.hexes[idle].piece && map.hexes[cell].start === undefined,
  ) as string;
  state.dragons = [{ color: "green", hex: lair, awake: false }];
  stackCurses(state, ["paralysis"]);
  applyAction(state, { t: "demon", piece: 0, to: demon });
  while (state.turn.pending.length > 0) applyAction(state, { t: "pick", option: "skip" });

  expect(state.dragons[0].awake).toBe(false);
});
