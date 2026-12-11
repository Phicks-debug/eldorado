// Shared setup for the Heroes & Hexes tests. Expected results in those tests come from research/heroes-hexes.md, cited as "H n".
import { DEFAULT_RULINGS, applyAction, createGame, legalActions } from "../src/engine/game.ts";
import type { Action, HeroesState, Pending, Rulings, State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import type { GameMap, MapDef, Terrain } from "../src/engine/map.ts";
import { OFFICIAL_MAPS } from "../src/engine/maps.ts";
import { generateMap } from "../src/mapgen/generate.ts";
import { BLOCKADE_TABLE, findChain } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";

const NAMES = ["Ann", "Ben", "Cas", "Dee"];
const LANDSCAPES = ["jungle", "village", "water"];
const STANDABLE = ["jungle", "village", "water", "rubble", "basecamp"];

// Seeds of the generated Heroes & Hexes maps the scenes are searched on. Each map has the start tile, three of the
// S to X sides and the hero tavern.
export const HERO_SEEDS = [1, 2, 3, 4, 5, 6];

// A scene the HERO_SEEDS maps lack terrain for is searched on the generated maps after them, up to this seed.
const LAST_SCENE_SEED = 30;

// The ten heroes (H 2.3), the four familiars (H 2.2), the four new market cards (H 2.1) and the four new cave
// tokens (H 2.6) by engine id.
export const HEROES = [
  "amelia",
  "christopher",
  "scrooge",
  "mary",
  "magellan",
  "henry",
  "nathan",
  "gertrude",
  "isabella",
  "lara",
];
export const FAMILIARS = ["polly", "leeroy", "luna", "frank"];
export const NEW_MARKET_CARDS = ["cave_explorer", "geologist", "shaman", "canoer"];
export const NEW_TOKENS = ["t_banisher", "t_protection", "t_geologist", "t_market"];

// The terrain a symbol pays for (R 5.1).
export const TERRAIN_OF: Record<string, Terrain> = {
  machete: "jungle",
  coin: "village",
  paddle: "water",
};

export interface HeroCrossing {
  state: State;
  spot: number;
  from: string;
  to: string;
}

export interface HeroOptions {
  players?: number;
  seed?: number;
  rulings?: Partial<Rulings>;
  // Which side of the tavern lies on the generated maps. Default: as generated.
  side?: "village" | "rubble";
  // Search the official base game layouts (with Heroes & Hexes switched on) instead of the generated Heroes maps.
  base?: boolean;
  // Keep the cave tokens in the caves. By default they are moved to the supply so no scene picks one up by accident.
  keepCaves?: boolean;
}

export interface HeroScene {
  state: State;
  cells: string[];
}

export interface HeroScenes {
  state: State;
  chains: string[][];
}

const generated = new Map<number, MapDef>();

// Cell test: a mountain with a cave.
export const cave: CellTest = (hex) => hex.cave === true;

// Cell test: a demon space that is not a tunnel space.
export const demon: CellTest = (hex) => hex.terrain === "demon" && !hex.tunnel;

// Cell test: a mountain that is not a cave.
export const emptyMountain: CellTest = (hex) => hex.terrain === "mountain" && !hex.cave;

// Cell test: a jungle, village, water, rubble or base camp cell that is not a start, finish or tavern space.
export const plain: CellTest = (hex) =>
  STANDABLE.includes(hex.terrain) && !hex.finish && !hex.tavern;

// Cell test: a space with a single symbol that is not a demon space, start, finish or tavern space.
export const single: CellTest = (hex, cell, map, chain) =>
  plain(hex, cell, map, chain) && hex.cost === 1;

// Cell test: one of the three hero tavern spaces.
export const tavern: CellTest = (hex) => hex.tavern === true;

// Cell test: a tunnel space.
export const tunnel: CellTest = (hex) => hex.tunnel === true;

// Cell test: any space a piece can be put on by a move that ignores space requirements, tavern spaces left out.
export const walkable: CellTest = (hex, cell, map, chain) =>
  plain(hex, cell, map, chain) || hex.terrain === "demon";

// Moves one curse from the face-down pile to the player, as if it had been drawn earlier.
export function afflict(state: State, index: number, curse: string): void {
  takeOne(heroesOf(state).curses, curse);
  state.players[index].curses.push(curse);
}

// Cell test: the cell passes `test` and none of its neighbours passes `other`.
export function awayFrom(test: CellTest, other: CellTest): CellTest {
  return (hex, cell, map, chain) =>
    test(hex, cell, map, chain) &&
    !map.adjacent[cell].some((next) => other(map.hexes[next], next, map, chain));
}

// Cell test: a jungle, village or water cell with the given cost, off the tavern.
export function costing(cost: number): CellTest {
  return (hex) =>
    LANDSCAPES.includes(hex.terrain) && hex.cost === cost && !hex.finish && !hex.tavern;
}

// Every curse token in the game: the pile, the box of lifted curses, in front of players and one being looked at.
export function curseTotal(state: State): number {
  const heroes = heroesOf(state);
  let total = heroes.curses.length + heroes.lifted.length;
  for (const player of state.players) total += player.curses.length;
  for (const pending of state.turn.pending) if (pending.kind === "protect") total += 1;

  return total;
}

// Cell test: a demon or tunnel space with exactly `count` demon symbols.
export function demons(count: number, test: CellTest = demon): CellTest {
  return (hex, cell, map, chain) => test(hex, cell, map, chain) && (hex.demons ?? 1) === count;
}

// Every demon card in the game: the demon pile and the players' cards. Demon cards never go to the box (H 2.4).
export function demonTotal(state: State): number {
  let total = heroesOf(state).demons;
  for (const player of state.players) {
    for (const pile of [player.draw, player.hand, player.discard, player.played])
      total += pile.filter((id) => id === "demon").length;
  }

  return total;
}

// Enters the demon or tunnel space `to` with the piece of the player to move.
export function enter(state: State, to: string, piece: number = 0): void {
  applyAction(state, { t: "demon", piece: piece, to: to });
}

// Puts four base game cave tokens from the supply on a cave.
export function fillCave(state: State, at: string): void {
  const supply = heroesOf(state).supply;
  const stack: string[] = [];
  for (const token of supply.filter((id) => !NEW_TOKENS.includes(id)).slice(0, 4)) {
    takeOne(supply, token);
    stack.push(token);
  }
  if (stack.length < 4) throw new Error("the supply has too few base game cave tokens");
  state.caves[at] = stack;
}

// Cell test: a cell of one terrain and cost that is not a start, finish or tavern space.
export function ground(terrain: Terrain, cost: number): CellTest {
  return (hex) => hex.terrain === terrain && hex.cost === cost && !hex.finish && !hex.tavern;
}

// Takes `count` demon cards from the demon pile into a player's hand.
export function handDemons(state: State, index: number, count: number): void {
  heroesOf(state).demons -= count;
  for (let i = 0; i < count; i++) state.players[index].hand.push("demon");
}

// Finds a blockade spot on a Heroes map with a cell on each side that pass the tests, puts player 0's piece on the
// `from` cell and places the numbered blockade there. Blockades 7 and 8 are the demon blockades (H 2.7).
export function heroCrossing(
  fromTest: CellTest,
  toTest: CellTest,
  blockade: number,
  options: HeroOptions = {},
): HeroCrossing {
  for (const map of heroMaps(options)) {
    const state = heroGame(map, options);
    for (let spot = 0; spot < map.spots.length; spot++) {
      for (const [a, b] of map.spots[spot].edges) {
        for (const [from, to] of [
          [a, b],
          [b, a],
        ]) {
          if (!fromTest(map.hexes[from], from, map, [])) continue;
          if (!toTest(map.hexes[to], to, map, [from])) continue;
          state.players[0].pieces[0].hex = from;
          setHeroBlockade(state, spot, blockade);

          return { state: state, spot: spot, from: from, to: to };
        }
      }
    }
  }
  throw new Error("no Heroes map has the blockade crossing this test needs");
}

// The Heroes & Hexes piles of a game.
export function heroesOf(state: State): HeroesState {
  if (!state.heroes) throw new Error("this game is played without Heroes & Hexes");

  return state.heroes;
}

// A new Heroes & Hexes game. Defaults: 3 players, seed 1, default rulings, cave tokens moved to the supply.
export function heroGame(map: GameMap, options: HeroOptions = {}): State {
  const state = createGame(map, {
    players: NAMES.slice(0, options.players ?? 3).map((name) => ({ name: name, bot: null })),
    caves: false,
    seed: options.seed ?? 1,
    rulings: { ...DEFAULT_RULINGS, ...options.rulings },
    log: false,
    heroes: true,
  });
  if (!options.keepCaves) {
    const heroes = heroesOf(state);
    for (const cave of Object.keys(state.caves)) heroes.supply.push(...state.caves[cave].splice(0));
  }

  return state;
}

// The generated Heroes & Hexes map for a seed. The tavern side can be chosen.
export function heroMap(seed: number, side?: "village" | "rubble"): GameMap {
  let def = generated.get(seed);
  if (!def) {
    def = generateMap({ tiles: 3, strips: 0, seed: seed, attempts: 8, heroes: true }).def;
    generated.set(seed, def);
  }
  const tavernDef = def.tavern;
  if (!tavernDef) throw new Error("the generated Heroes map has no tavern");

  return buildMap(side ? { ...def, tavern: { ...tavernDef, side: side } } : def);
}

// The maps a scene is searched on.
export function heroMaps(options: HeroOptions = {}): GameMap[] {
  if (options.base) return OFFICIAL_MAPS.map((def) => buildMap(def));

  return HERO_SEEDS.map((seed) => heroMap(seed, options.side));
}

// A Heroes game on the first map that has a chain of cells passing the tests. Player 0's piece stands on the first cell.
export function heroScene(tests: CellTest[], options: HeroOptions = {}): HeroScene {
  const found = heroScenes([tests], options);

  return { state: found.state, cells: found.chains[0] };
}

// Like heroScene with several chains: the first piece of player n stands on the first cell of chain n. No cell is
// used twice. Chains beyond the number of players only reserve their cells.
export function heroScenes(chains: CellTest[][], options: HeroOptions = {}): HeroScenes {
  for (const map of sceneMaps(options)) {
    const used: string[] = [];
    const found: string[][] = [];
    for (const tests of chains) {
      const cells = findChain(
        map,
        tests.map(
          (test): CellTest =>
            (hex, cell, at, chain) =>
              !used.includes(cell) && test(hex, cell, at, chain),
        ),
      );
      if (!cells) break;
      used.push(...cells);
      found.push(cells);
    }
    if (found.length < chains.length) continue;
    const state = heroGame(map, options);
    found.forEach((cells, index) => {
      if (index < state.players.length) state.players[index].pieces[0].hex = cells[0];
    });

    return { state: state, chains: found };
  }
  throw new Error("no map has the terrain this test needs");
}

// Every hero card in the game: the hero pile, the three on offer, the players' cards and the box.
export function heroTotal(state: State): number {
  const isHero = (id: string): boolean => HEROES.includes(id);
  let total = heroesOf(state).heroPile.length + state.removed.filter(isHero).length;
  for (const pending of state.turn.pending) {
    if (pending.kind === "hero") total += pending.options.length;
  }
  for (const player of state.players) {
    for (const pile of [player.draw, player.hand, player.discard, player.played])
      total += pile.filter(isHero).length;
  }

  return total;
}

// Takes a hero from the hero pile into a player's hand, as if hired at the tavern.
export function hire(state: State, index: number, hero: string): void {
  takeOne(heroesOf(state).heroPile, hero);
  state.players[index].hand.push(hero);
  state.players[index].hired = true;
}

// The kinds of legal actions the acting player has, each kind once.
export function kinds(state: State): Action["t"][] {
  return [...new Set(legalActions(state).map((action) => action.t))].sort();
}

// Cell test: the cell passes `test` and has a neighbour that passes `other` and is not part of the chain.
export function nextTo(test: CellTest, other: CellTest): CellTest {
  return (hex, cell, map, chain) =>
    test(hex, cell, map, chain) &&
    map.adjacent[cell].some(
      (next) => !chain.includes(next) && other(map.hexes[next], next, map, chain),
    );
}

// Lets the players before `index` end their turns, so that player `index` is the one to move.
export function passTo(state: State, index: number): void {
  while (state.current !== index) applyAction(state, { t: "end", discard: [] });
}

// The choice the game waits for, or undefined.
export function pendingNow(state: State): Pending | undefined {
  return state.turn.pending[0];
}

// Answers the pending choice.
export function pick(state: State, option: string): void {
  applyAction(state, { t: "pick", option: option });
}

// The options of the `pick` actions the acting player has.
export function picks(state: State): string[] {
  const out: string[] = [];
  for (const action of legalActions(state)) if (action.t === "pick") out.push(action.option);

  return out;
}

// Puts a face-up blockade on a spot. Numbers 7 and 8 are the demon blockades (H 2.7).
export function setHeroBlockade(state: State, spot: number, blockade: number): void {
  const demonCost = blockade === 8 ? state.config.rulings.blockade8Demons : 1;
  state.blockades[spot] =
    blockade >= 7
      ? { number: blockade, terrain: "demon", cost: demonCost, owner: null }
      : {
          number: blockade,
          terrain: BLOCKADE_TABLE[blockade].terrain,
          cost: BLOCKADE_TABLE[blockade].cost,
          owner: null,
        };
}

// Orders the face-down curse pile so that the listed curses are drawn next, the first one first.
export function stackCurses(state: State, curses: string[]): void {
  const pile = heroesOf(state).curses;
  for (const curse of curses) takeOne(pile, curse);
  for (const curse of curses.slice().reverse()) pile.push(curse);
}

// Orders the face-down hero pile so that the listed heroes are its top cards, the first one on top.
export function stackHeroes(state: State, heroes: string[]): void {
  const pile = heroesOf(state).heroPile;
  for (const hero of heroes) takeOne(pile, hero);
  for (const hero of heroes.slice().reverse()) pile.push(hero);
}

// Orders the cave token supply so that the listed tokens are taken next, the first one first.
export function stackSupply(state: State, tokens: string[]): void {
  const supply = heroesOf(state).supply;
  for (const token of tokens) takeOne(supply, token);
  for (const token of tokens.slice().reverse()) supply.push(token);
}

// Moves one cave token from the supply (or a cave) to a player, face up in front of them.
export function takeToken(state: State, index: number, token: string): void {
  const heroes = heroesOf(state);
  const piles = [heroes.supply, ...Object.values(state.caves)];
  const pile = piles.find((stack) => stack.includes(token));
  if (!pile) throw new Error(`no ${token} is left in the supply or the caves`);
  takeOne(pile, token);
  state.players[index].tokens.push(token);
}

// Every cave token in the game: caves, supply, in front of players and the box of used tokens.
export function tokenTotal(state: State): number {
  let total = state.usedTokens.length + heroesOf(state).supply.length;
  for (const pile of Object.values(state.caves)) total += pile.length;
  for (const player of state.players) total += player.tokens.length;

  return total;
}

// Two tunnel spaces of one tile that do not touch, the second with `count` demon symbols when a count is given.
export function tunnelPair(map: GameMap, count?: number): [string, string] | null {
  for (const from of Object.keys(map.tunnels)) {
    for (const to of map.tunnels[from]) {
      if (map.adjacent[from].includes(to)) continue;
      if (count === undefined || (map.hexes[to].demons ?? 1) === count) return [from, to];
    }
  }

  return null;
}

// The maps a scene is searched on: heroMaps first, then one more generated map at a time up to LAST_SCENE_SEED.
function* sceneMaps(options: HeroOptions): Generator<GameMap> {
  yield* heroMaps(options);
  if (options.base) return;
  for (let seed = HERO_SEEDS[HERO_SEEDS.length - 1] + 1; seed <= LAST_SCENE_SEED; seed++) {
    yield heroMap(seed, options.side);
  }
}

function takeOne(list: string[], id: string): void {
  const at = list.indexOf(id);
  if (at < 0) throw new Error(`${id} is not in that pile`);
  list.splice(at, 1);
}
