// Rules engine for The Quest for El Dorado. Rule sources are in research/base-rules.md; section numbers are cited as (R n).
// Use: createGame(map, config), then loop over legalActions(state) and applyAction(state, action) until state.over.
// Heroes & Hexes rules are sourced in research/heroes-hexes.md, cited as (H n).
// Dangers & Muisca rules are sourced in research/muisca.md, cited as (M n).
// Dragons and Treasures rules are sourced in research/dragons.md, cited as (D n).
import {
  BOARD_START,
  CARDS,
  CURSES,
  FREE_MOVES,
  STARTING_DECK,
  TERRAIN_SYMBOL,
  TOKENS,
  TREASURES,
  colorsOf,
  isToken,
  playable,
} from "./cards.ts";
import type { FreeMove, Sym } from "./cards.ts";
import { BLOCKADES, PIECES, downstream } from "./map.ts";
import type { GameMap, Hex, Terrain } from "./map.ts";
import { VALLEYS, layValleys, owlTurns, valleyCells, valleySpots } from "./valleys.ts";
import type { Valley } from "./valleys.ts";

// Cards played for their text with no target to choose.
const PLAIN_PLAYS = [
  "cartographer",
  "compass",
  "scientist",
  "travel_log",
  "cave_explorer",
  "magellan",
  "lara",
];
const HAND_SIZE = 4;
// The highest seed. The shuffle and the map generator keep 32 bits of a seed.
export const MAX_SEED = 4294967295;
const HERO_OFFER = 3;
const MUISCA_STORE = 2;
// Dragons and Treasures: dragon colours with the terrain that gives a second step, treasures per player at setup,
// and treasures that qualify for the win (D 4.1, 4.2).
export const DRAGON_HOME: Record<string, string> = {
  green: "jungle",
  yellow: "village",
  blue: "water",
  purple: "mountain",
};
const TREASURES_EACH = 3;
const TREASURE_GOAL = 4;
// Actions and search size used to check that a piece on a skull space can still leave it this turn.
const ESCAPE_ACTIONS = [
  "move",
  "step",
  "stop",
  "cards",
  "native",
  "blockade",
  "demon",
  "dragon",
  "lift",
  "treasure",
];
// Plays with a known outcome that can open a way off a skull space.
const ESCAPE_PLAYS = [
  "t_symbol",
  "t_pass",
  "flare_gun",
  "t_dragon",
  "dragon_whisperer",
  "metal_detector",
];
const ESCAPE_NODES = 150;
const UNKNOWN_TOKEN = "";
// A curse nobody has seen yet, in a copy made by `blind`. Once drawn there it lies on `lifted`.
const UNKNOWN_CURSE = "";

export const DEFAULT_RULINGS: Rulings = {
  moveAfterBuy: false,
  transmitterFillsVacancy: false,
  enterStartSpaces: false,
  blockade8Demons: 1,
  forcedMovesReachElDorado: true,
  swampLeftover: false,
  sacrificeAnyTime: false,
  muiscaTokenOwnBoard: true,
  polishDragons: false,
  spentTreasuresCount: false,
};

// `copy` names the stored Muisca card a Muisca cave token plays. `store` puts a Muisca card on the expedition board.
// `sacrifice` gives a card to a shrine for its artifact.
// `dragon` plays a card to move the dragon of its colour. `treasure` lifts the treasure on `cell` with those cards.
// `native` starts any move that ignores space requirements (Native, Geologist, Shaman, some heroes). `demon` enters a
// demon or tunnel space by drawing curses. `pick` answers a pending choice. `boost` plays a familiar for its higher
// value and removes it from the game. `piece` on a play names the piece that lifts with the Metal Detector when two
// of your pieces stand next to that treasure.
export type Action =
  | { t: "move"; id: string; sym: Sym; piece: number; to: string; boost?: boolean; copy?: string }
  | { t: "step"; to: string }
  | { t: "stop" }
  | { t: "cards"; piece: number; to: string; cards: string[] }
  | { t: "native"; id: string; piece: number; to: string }
  | { t: "demon"; piece: number; to: string }
  | {
      t: "blockade";
      spot: number;
      piece: number;
      id?: string;
      sym?: Sym;
      cards?: string[];
      native?: string;
      boost?: boolean;
      copy?: string;
    }
  | { t: "play"; id: string; target?: string; cards?: string[]; piece?: number }
  | { t: "buy"; target: string; pay: Payment[] }
  | { t: "choose"; cards: string[] }
  | { t: "pick"; option: string }
  | { t: "lift"; curse: string; cards: string[] }
  | { t: "store"; id: string }
  | { t: "sacrifice"; piece: number; id: string }
  | { t: "dragon"; id: string; color: string; to: string }
  | { t: "treasure"; piece: number; cell: string; cards: string[] }
  | { t: "end"; discard: string[] };

// Something that must happen once the pending choices are answered.
export type Effect =
  | { kind: "curse"; player: number; piece: number }
  | { kind: "arrive"; player: number; piece: number; at: string };

// A choice the game waits for. `player` is who must answer, which can be someone other than the current player.
export type Pending =
  | { kind: "remove"; player: number; max: number; only?: string; moveTo?: string }
  | { kind: "protect"; player: number; curse: string; piece: number }
  | { kind: "hero"; player: number; options: string[] }
  | {
      kind: "shift";
      player: number;
      owner: number;
      piece: number;
      left: number;
      optional: boolean;
    }
  | { kind: "dragon"; player: number; color: string; draw?: boolean }
  | { kind: "valley"; player: number; valley: number; at: string; options: number[] };

// `sym` is "free" for a move that ignores space requirements; `left` then counts steps instead of power.
export interface ActiveMove {
  id: string;
  sym: Sym | "free";
  left: number;
  piece: number;
}

export interface BlockadeState {
  number: number;
  terrain: Terrain;
  cost: number;
  owner: number | null;
}

export interface Config {
  players: PlayerConfig[];
  caves: boolean;
  seed: number;
  rulings: Rulings;
  log: boolean;
  // Play with the Heroes & Hexes expansion. Always on when the map uses its terrain pieces.
  heroes?: boolean;
  // Play with the Muisca tribe cards and cave tokens of Dangers & Muisca. Its terrain modules come with the map.
  muisca?: boolean;
  // Modules of Dragons, Treasures & Mysteries. Dragons and treasure tokens are placed at random by the setup rules.
  dragons?: boolean;
  treasures?: boolean;
  // Mysteries: valley tiles face down, or with `valleysUp` face up from the start as the rules' variant (D 4.3).
  mysteries?: boolean;
  valleysUp?: boolean;
}

// Heroes & Hexes piles. The top of each pile is the end of the array.
export interface HeroesState {
  heroPile: string[];
  demons: number;
  curses: string[];
  lifted: string[];
  supply: string[];
}

export interface Market {
  board: (string | null)[];
  piles: Record<string, number>;
  // Muisca tribe: the two face-up cards left of the board and the face-down stack (M 4.6).
  muisca: (string | null)[];
  tribe: string[];
}

export interface Payment {
  id: string;
  half: boolean;
  boost?: boolean;
  copy?: string;
}

// One way to pay with a card or token in `cheapestPayment`: the coins it brings, what giving it up costs, and the
// slot of the card or token, so a card with two ways to pay is used once.
interface PayOption extends Payment {
  value: number;
  loss: number;
  slot: number;
}

export interface Piece {
  hex: string | null;
  finished: boolean;
  caveLock: string[];
}

export interface Player {
  name: string;
  bot: string | null;
  draw: string[];
  hand: string[];
  discard: string[];
  // Cards in the discard pile the other players did not see go there: hand cards discarded at the end of a turn.
  // The rulebook says played cards go face up (R 4 phase 2) and says nothing about discarded hand cards. Emptied
  // when the discard pile is shuffled into the draw pile.
  unseen: string[];
  played: string[];
  tokens: string[];
  blockades: number[];
  pieces: Piece[];
  // Heroes & Hexes: black-border curses in front of the player, and whether a hero was hired.
  curses: string[];
  hired: boolean;
  // Dangers & Muisca: Muisca cards stored on the expedition board, and artifact colours collected at shrines.
  stored: string[];
  artifacts: string[];
  // Treasures: tokens lifted and not yet used, and how many were lifted in all.
  treasures: string[];
  lifted: number;
}

export interface PlayerConfig {
  name: string;
  bot: string | null;
}

// Answers to rule questions the rulebooks leave open (R 10). Each one is a switch so a simulation can test both readings.
export interface Rulings {
  // May a movement card be played after buying? The rulebook says to move first, then buy. Cave tokens and the
  // Native may still move a piece after a purchase either way (owner's choice, R 12 item 1).
  moveAfterBuy: boolean;
  // Does a pile next to the board move onto a vacant spot when the Transmitter takes from it?
  transmitterFillsVacancy: boolean;
  // May a piece move back onto a starting space? No cost is printed on them.
  enterStartSpaces: boolean;
  // Curses drawn to take blockade 8. The rulebooks say one for each new blockade (H 2.7, PL "1 znacznik"); 2 counts
  // the two demon faces that most 2018 printings of blockade 8 show.
  blockade8Demons: number;
  // May Voodoo, Paralysis or Lara O'Malley move a piece onto a finishing space? The texts only say "adjacent unoccupied space".
  forcedMovesReachElDorado: boolean;
  // May leftover power of a card that already moved enter a swamp space of exactly that power? (M 4.4)
  swampLeftover: boolean;
  // May a sacrifice be made at any time while standing on a shrine (Polish rulebook), or only right after stopping there (English)?
  sacrificeAnyTime: boolean;
  // May the "any player's board" Muisca token play a card on your own board? Polish says any player, another source says opponent.
  muiscaTokenOwnBoard: boolean;
  // Dragons and Treasures follow the English rulebook by default. True switches to the Polish readings (D 4.5):
  // a dragon wakes when a piece enters its tile (not when it stops there, and not from the next space), the purple
  // dragon also gets its second step on a demon space, the Guide takes single-symbol blockades, a treasure can
  // only be lifted after stopping next to it (not at the start of the turn, Metal Detector included).
  polishDragons: boolean;
  // Do treasures already used still count towards the four needed to win? No text settles it (D 4.2).
  spentTreasuresCount: boolean;
}

// One of the four dragons. A dormant dragon is ignored until a piece wakes it (D 4.1).
export interface Dragon {
  color: string;
  hex: string;
  awake: boolean;
}

// A card or cave token used for its power. `copy` is the stored Muisca card a Muisca token plays.
interface Source {
  id: string;
  boost: boolean;
  copy?: string;
}

export interface State {
  map: GameMap;
  config: Config;
  seed: number;
  players: Player[];
  current: number;
  round: number;
  turn: Turn;
  market: Market;
  blockades: (BlockadeState | null)[];
  caves: Record<string, string[]>;
  // Dragons on the map, and treasure tokens by the cell they lie on. Both empty when the module is off.
  dragons: Dragon[];
  treasures: Record<string, string>;
  // Mysteries: the valley tiles on the map. Empty when the module is off.
  valleys: Valley[];
  removed: string[];
  usedTokens: string[];
  heroes: HeroesState | null;
  finalRound: boolean;
  finished: number[];
  over: boolean;
  winner: number | null;
  log: string[];
}

export interface Turn {
  active: ActiveMove | null;
  bought: boolean;
  passOccupied: boolean;
  anySymbol: boolean;
  lastItem: string | null;
  pending: Pending[];
  queue: Effect[];
  // Market Access token played: the next purchase may take a card that is not on the board.
  marketAccess: boolean;
  // Dr. Ian Magellan played: the next cave token used is not removed.
  keepToken: boolean;
  // A piece was moved by the card or token being played. Rapids and shrines act only then (M 4.3, 4.5).
  moved: boolean;
  // The piece that just stopped on a shrine and may sacrifice there.
  shrine: number | null;
  // The piece that just stopped next to a treasure and may lift it, and whether the turn has seen an action yet.
  lift: number | null;
  acted: boolean;
}

// Returns the index of the player who must act now.
export function actor(state: State): number {
  return state.turn.pending.length > 0 ? state.turn.pending[0].player : state.current;
}

// Applies one action. Throws when the action is not legal, unless `trusted` skips the check (bots pass their own legal actions).
export function applyAction(state: State, action: Action, trusted: boolean = false): void {
  if (state.over) throw new Error("the game is over");
  if (!trusted) assertLegal(state, action);
  const index = actor(state);
  const player = state.players[index];
  if (action.t !== "sacrifice" && action.t !== "pick" && action.t !== "choose")
    state.turn.shrine = null;
  const detector = action.t === "play" && action.id === "metal_detector";
  if (action.t !== "treasure" && action.t !== "pick" && action.t !== "choose" && !detector)
    state.turn.lift = null;

  switch (action.t) {
    case "move": {
      const power = spend(state, player, action.id, action.boost, action.copy);
      state.turn.active = { id: action.id, sym: action.sym, left: power, piece: action.piece };
      if (!offerDemonRemoval(state, index, action.id, action.to)) stepTo(state, index, action.to);
      break;
    }
    case "step":
      stepTo(state, index, action.to);
      break;
    case "stop":
      completeMovement(state, index, (state.turn.active as ActiveMove).piece);
      break;
    case "cards": {
      const hex = state.map.hexes[action.to];
      for (const id of action.cards) {
        takeFrom(player.hand, id);
        if (hex.terrain === "basecamp") removeCard(state, id);
        else player.played.push(id);
      }
      clearCardFlags(state);
      note(
        state,
        `${player.name} pays ${plural(action.cards.length, "card")} to enter ${spaceName(state, action.to)}`,
      );
      movePiece(state, index, action.piece, action.to);
      completeMovement(state, index, action.piece);
      break;
    }
    case "native":
      spend(state, player, action.id);
      state.turn.active = {
        id: action.id,
        sym: "free",
        left: FREE_MOVES[action.id].steps,
        piece: action.piece,
      };
      stepTo(state, index, action.to);
      break;
    case "demon": {
      note(state, `${player.name} moves onto ${spaceName(state, action.to)}`);
      movePiece(state, index, action.piece, action.to);
      for (let i = 0; i < demonCount(state.map.hexes[action.to]); i++) {
        state.turn.queue.push({ kind: "curse", player: index, piece: action.piece });
      }
      state.turn.queue.push({ kind: "arrive", player: index, piece: action.piece, at: action.to });
      break;
    }
    case "blockade":
      removeBlockade(state, index, action);
      break;
    case "play":
      playEffect(state, index, action);
      break;
    case "buy":
      buy(state, index, action);
      break;
    case "choose": {
      for (const id of action.cards) {
        takeFrom(player.hand, id);
        removeCard(state, id);
      }
      if (action.cards.length > 0)
        note(state, `${player.name} removes ${action.cards.map(nameOf).join(", ")} from the game`);
      const waiting = state.turn.pending.shift();
      if (waiting?.kind === "remove" && waiting.moveTo) stepTo(state, index, waiting.moveTo);
      break;
    }
    case "pick":
      applyPick(state, index, action.option);
      break;
    case "lift":
      liftCurse(state, index, action);
      break;
    case "store":
      takeFrom(player.hand, action.id);
      player.stored.push(action.id);
      note(state, `${player.name} stores ${nameOf(action.id)} on the expedition board`);
      break;
    case "sacrifice": {
      const color = state.map.hexes[player.pieces[action.piece].hex as string].shrine as string;
      takeFrom(player.hand, action.id);
      removeCard(state, action.id);
      player.artifacts.push(color);
      state.turn.shrine = null;
      note(state, `${player.name} sacrifices ${nameOf(action.id)} and takes the ${color} artifact`);
      break;
    }
    case "dragon":
      takeFrom(player.hand.includes(action.id) ? player.hand : player.stored, action.id);
      player.played.push(action.id);
      clearCardFlags(state);
      note(state, `${player.name} plays ${nameOf(action.id)} to move the ${action.color} dragon`);
      moveDragon(state, index, action.color, action.to, true);
      break;
    case "treasure":
      for (const id of action.cards.toSorted((a, b) => Number(isToken(b)) - Number(isToken(a)))) {
        if (isToken(id)) {
          useToken(state, player, id);
        } else {
          takeFrom(player.hand, id);
          removeCard(state, id);
        }
      }
      takeTreasure(state, index, action.piece, action.cell);
      break;
    case "end":
      endTurn(state, index, action.discard);
      break;
  }
  if (action.t !== "end") state.turn.acted = true;
  drain(state);
}

// Where the current on `from` leads when no piece is in the way, or null when it does not carry there: across a
// standing blockade, onto a treasure or a dragon, or into a dragon's vicinity (M 4.3, D 4.4).
export function carried(state: State, from: string): string | null {
  const to = downstream(state.map, from);
  if (to === null) return null;
  const spot = state.map.edgeSpot[`${from}|${to}`];
  if (spot !== undefined && state.blockades[spot]?.owner === null) return null;
  if (state.treasures[to] !== undefined || state.dragons.some((dragon) => dragon.hex === to))
    return null;

  return dragonZone(state).has(to) ? null : to;
}

// Copies everything that changes during play. The map and config are shared.
export function cloneState(state: State): State {
  return {
    map: state.map,
    config: state.config,
    seed: state.seed,
    players: state.players.map((player) => ({
      name: player.name,
      bot: player.bot,
      draw: player.draw.slice(),
      hand: player.hand.slice(),
      discard: player.discard.slice(),
      unseen: player.unseen.slice(),
      played: player.played.slice(),
      tokens: player.tokens.slice(),
      blockades: player.blockades.slice(),
      pieces: player.pieces.map((piece) => ({
        hex: piece.hex,
        finished: piece.finished,
        caveLock: piece.caveLock.slice(),
      })),
      curses: player.curses.slice(),
      hired: player.hired,
      stored: player.stored.slice(),
      artifacts: player.artifacts.slice(),
      treasures: player.treasures.slice(),
      lifted: player.lifted,
    })),
    current: state.current,
    round: state.round,
    turn: {
      active: state.turn.active ? { ...state.turn.active } : null,
      bought: state.turn.bought,
      passOccupied: state.turn.passOccupied,
      anySymbol: state.turn.anySymbol,
      lastItem: state.turn.lastItem,
      pending: state.turn.pending.map((pending) => ({ ...pending })),
      queue: state.turn.queue.map((effect) => ({ ...effect })),
      marketAccess: state.turn.marketAccess,
      keepToken: state.turn.keepToken,
      moved: state.turn.moved,
      shrine: state.turn.shrine,
      lift: state.turn.lift,
      acted: state.turn.acted,
    },
    market: {
      board: state.market.board.slice(),
      piles: { ...state.market.piles },
      muisca: state.market.muisca.slice(),
      tribe: state.market.tribe.slice(),
    },
    blockades: state.blockades.map((blockade) => (blockade ? { ...blockade } : null)),
    caves: Object.fromEntries(
      Object.entries(state.caves).map(([cell, stack]) => [cell, stack.slice()]),
    ),
    removed: state.removed.slice(),
    usedTokens: state.usedTokens.slice(),
    dragons: state.dragons.map((dragon) => ({ ...dragon })),
    treasures: { ...state.treasures },
    valleys: state.valleys.map((valley) => ({ ...valley })),
    heroes: state.heroes
      ? {
          heroPile: state.heroes.heroPile.slice(),
          demons: state.heroes.demons,
          curses: state.heroes.curses.slice(),
          lifted: state.heroes.lifted.slice(),
          supply: state.heroes.supply.slice(),
        }
      : null,
    finalRound: state.finalRound,
    finished: state.finished.slice(),
    over: state.over,
    winner: state.winner,
    log: state.config.log ? state.log.slice() : [],
  };
}

// Sets up a new game (R 2, 3.4, 7.2, 8.1, 9.3; H 3.1). Player 0 holds the starting player hat.
export function createGame(map: GameMap, config: Config): State {
  const count = config.players.length;
  const problem = setupProblem(map, count, config.dragons === true, config.treasures === true);
  if (problem) throw new Error(problem);
  const heroes = config.heroes === true || map.sets.includes("heroes");
  const sets = heroes ? ["base", "heroes"] : ["base"];
  if (config.muisca) sets.push("muisca");
  if (config.dragons) sets.push("dragons");
  if (config.treasures) sets.push("treasures");
  if (config.mysteries) sets.push("mysteries");

  const state: State = {
    map: map,
    config: config,
    seed: config.seed >>> 0,
    players: [],
    current: 0,
    round: 1,
    turn: newTurn(),
    market: { board: BOARD_START.slice(), piles: {}, muisca: [], tribe: [] },
    blockades: [],
    caves: {},
    removed: [],
    usedTokens: [],
    dragons: [],
    treasures: {},
    valleys: [],
    heroes: null,
    finalRound: false,
    finished: [],
    over: false,
    winner: null,
    log: [],
  };

  for (const def of Object.values(CARDS)) {
    if (sets.includes(def.set) && def.kind === "market") state.market.piles[def.id] = def.copies;
  }

  const pool = BLOCKADES.slice();
  if (heroes) {
    pool.push(
      { number: 7, terrain: "demon", cost: 1 },
      { number: 8, terrain: "demon", cost: config.rulings.blockade8Demons },
    );
  }
  const blockades = shuffle(state, pool);
  state.blockades = map.spots.map(() => {
    const blockade = blockades.pop();

    return blockade
      ? { number: blockade.number, terrain: blockade.terrain, cost: blockade.cost, owner: null }
      : null;
  });

  const bag: string[] = [];
  if (config.caves || heroes) {
    for (const def of Object.values(TOKENS)) {
      if (sets.includes(def.set)) for (let i = 0; i < def.copies; i++) bag.push(def.id);
    }
    shuffle(state, bag);
    for (const cave of map.caves) state.caves[cave] = bag.splice(0, 4);
  }

  if (config.mysteries) placeValleys(state, config.valleysUp === true);
  if (config.treasures) placeTreasures(state, config.players.length);
  if (config.dragons) placeDragons(state);

  if (config.muisca) {
    state.market.tribe = shuffle(state, cardsOfKind("muisca"));
    for (let slot = 0; slot < MUISCA_STORE; slot++) refillMuisca(state, slot);
  }

  const familiars = heroes ? shuffle(state, cardsOfKind("familiar")) : [];
  if (heroes) {
    const curses: string[] = [];
    for (const def of Object.values(CURSES))
      for (let i = 0; i < def.copies; i++) curses.push(def.id);
    state.heroes = {
      heroPile: shuffle(state, cardsOfKind("hero")),
      demons: CARDS.demon.copies,
      curses: shuffle(state, curses),
      lifted: [],
      supply: bag,
    };
  }

  config.players.forEach((entry, index) => {
    const starts = count === 2 ? [map.starts[index], map.starts[index + 2]] : [map.starts[index]];
    const player: Player = {
      name: entry.name,
      bot: entry.bot,
      draw: shuffle(state, [...STARTING_DECK, ...familiars.slice(index, index + 1)]),
      hand: [],
      discard: [],
      unseen: [],
      played: [],
      tokens: [],
      blockades: [],
      pieces: starts.map((cell) => ({ hex: cell, finished: false, caveLock: [] })),
      curses: [],
      hired: false,
      stored: [],
      artifacts: [],
      treasures: [],
      lifted: 0,
    };
    state.players.push(player);
    drawCards(state, player, HAND_SIZE);
  });

  return state;
}

// An action in words, for buttons. A space is named by its terrain, as the board shows it.
export function describe(state: State, action: Action): string {
  const text = wording(state, action);

  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Every action the acting player may take. `buy` lists one cheapest payment per card and `end` lists keep-all and
// discard-all; applyAction also accepts any other valid payment or discard choice.
// A piece may not end the turn on a skull space, and may only enter one if it can still leave this turn (M 4.1).
export function legalActions(state: State): Action[] {
  const raw = rawActions(state);
  const index = actor(state);
  if (raw.length === 0 || !skullRule(state, index)) return raw;
  const safe = raw.filter((action) => skullSafe(state, index, action));

  return safe.length > 0 ? safe : raw;
}

// Cards the current player could buy right now if they had the coins (R 3.5).
export function buyable(state: State): string[] {
  const vacancy = state.market.board.includes(null) || state.turn.marketAccess;

  return Object.keys(state.market.piles).filter(
    (id) =>
      state.market.piles[id] > 0 &&
      (vacancy || state.market.board.includes(id) || state.market.muisca.includes(id)),
  );
}

// The payment that reaches `price` while giving up the least. Returns null when the player cannot afford it.
// It uses a Change Symbol already played (R 8.4) and Muisca tokens that copy a stored coin card (M 3.2),
// but never a familiar's special ability, which costs the card.
export function cheapestPayment(state: State, index: number, price: number): Payment[] | null {
  const player = state.players[index];
  const options: PayOption[] = [];
  const coins = !lethargic(player, "coin");
  for (const id of [...player.hand, ...player.stored]) {
    const def = CARDS[id];
    if (blocked(player, id)) continue;
    if (def.symbols.includes("coin") && coins) {
      options.push({
        id: id,
        half: false,
        value: def.power,
        loss: def.item ? 4 : 1 + def.power * 0.1,
        slot: options.length,
      });
      continue;
    }
    options.push({
      id: id,
      half: true,
      value: 0.5,
      loss: id === "demon" ? 0.2 : 1 + def.power * 0.1,
      slot: options.length,
    });
  }
  for (const id of player.tokens) {
    if (!coins || blocked(player, id)) continue;
    if (TOKENS[id].symbols.includes("coin")) {
      options.push({ id: id, half: false, value: TOKENS[id].power, loss: 2, slot: options.length });
      continue;
    }
    const copy = copyOptions(state, index, id)
      .filter((card) => CARDS[card].symbols.includes("coin"))
      .sort((a, b) => CARDS[b].power - CARDS[a].power)[0];
    if (copy)
      options.push({
        id: id,
        half: false,
        copy: copy,
        value: CARDS[copy].power,
        loss: 2,
        slot: options.length,
      });
  }
  // A single-use coin card may also pay half a coin and stay in the deck (R 6, 10). Both ways share its slot.
  for (const option of options.slice()) {
    const def = CARDS[option.id];
    if (!option.half && def?.item)
      options.push({ ...option, half: true, value: 0.5, loss: 1 + def.power * 0.1 });
  }
  if (options.length > 14) options.length = 14;

  let best = cheapestSet(options, price);
  if (!state.turn.anySymbol || !coins) return best.pay;
  for (const [at, option] of options.entries()) {
    const def = CARDS[option.id];
    // A single-use coin card's half-coin option is its twin, not a card Change Symbol could turn into coins.
    if (!option.half || def.power === 0 || (def.item && def.symbols.includes("coin"))) continue;
    const full = { ...option, half: false, value: def.power, loss: def.item ? 4 : option.loss };
    const found = cheapestSet(
      options.map((other, index) => (index === at ? full : other)),
      price,
    );
    if (found.loss < best.loss) best = found;
  }

  return best.pay;
}

// The subset of payment options that reaches `price` while giving up the least, using each slot once.
function cheapestSet(options: PayOption[], price: number): { pay: Payment[] | null; loss: number } {
  let best: Payment[] | null = null;
  let bestLoss = Infinity;
  for (let mask = 1; mask < 1 << options.length; mask++) {
    let value = 0;
    let loss = 0;
    let slots = 0;
    for (let bit = 0; bit < options.length; bit++) {
      if (mask & (1 << bit)) {
        value += options[bit].value;
        loss += options[bit].loss;
        if (slots & (1 << options[bit].slot)) value = -Infinity;
        slots |= 1 << options[bit].slot;
      }
    }
    if (value < price) continue;
    loss += (value - price) * 0.01;
    if (loss < bestLoss) {
      bestLoss = loss;
      best = [];
      for (let bit = 0; bit < options.length; bit++) {
        if (!(mask & (1 << bit))) continue;
        const { id, half, copy } = options[bit];
        best.push(copy ? { id: id, half: half, copy: copy } : { id: id, half: half });
      }
    }
  }

  return { pay: best, loss: bestLoss };
}

// Cells a piece standing on `from` may step onto, before any cost is paid (R 5.4, 7.3).
// Tunnel spaces on the same terrain tile count as adjacent (H 3.4). El Dorado needs every artifact (M 4.5).
export function targets(state: State, from: string, index: number = actor(state)): string[] {
  const out: string[] = [];
  for (const to of reach(state, from)) {
    const hex = state.map.hexes[to];
    if (hex.terrain === "mountain") continue;
    if (hex.terrain === "start" && !state.config.rulings.enterStartSpaces) continue;
    if (hex.finish && !canFinish(state, index)) continue;
    if (!state.turn.passOccupied && occupied(state, to)) continue;
    if (barred(state, from, to)) continue;
    out.push(to);
  }

  return out;
}

// Stored Muisca cards a Muisca cave token may play: your own board, or any player's (M 3.2).
export function copyOptions(state: State, index: number, token: string): string[] {
  if (token === "t_muisca_own") return state.players[index].stored;
  if (token !== "t_muisca_any") return [];
  const own = state.config.rulings.muiscaTokenOwnBoard;

  return state.players.flatMap((player, at) => (at === index && !own ? [] : player.stored));
}

// The vicinity of every awake dragon: the spaces next to it, where pieces may not move (D 4.1).
export function dragonZone(state: State): Set<string> {
  const zone = new Set<string>();
  for (const dragon of state.dragons) {
    if (!dragon.awake) continue;
    for (const cell of state.map.adjacent[dragon.hex]) {
      const spot = state.map.edgeSpot[`${dragon.hex}|${cell}`];
      if (spot === undefined || state.blockades[spot]?.owner !== null) zone.add(cell);
    }
  }

  return zone;
}

// --- private helpers ---

function actionKey(action: Action): string {
  const fields = action as Record<string, unknown>;
  const cards = Array.isArray(fields.cards)
    ? (fields.cards as string[]).slice().sort().join("+")
    : "";

  return [
    action.t,
    fields.id,
    fields.sym,
    fields.piece,
    fields.to,
    fields.spot,
    fields.target,
    fields.native,
    cards,
    fields.boost ? "boost" : "",
    fields.option,
    fields.curse,
    fields.copy,
    fields.color,
    fields.cell,
  ].join("|");
}

function activeActions(state: State, index: number, active: ActiveMove): Action[] {
  const out: Action[] = [];
  const piece = state.players[index].pieces[active.piece];
  if (piece.hex !== null && active.sym === "free") {
    const rule = FREE_MOVES[active.id];
    if (active.left > 0) {
      for (const to of freeTargets(state, piece.hex, rule)) out.push({ t: "step", to: to });
      for (const spot of adjacentSpots(state, piece.hex)) {
        if (freeBlockade(state, active.id, state.blockades[spot] as BlockadeState))
          out.push({ t: "blockade", spot: spot, piece: active.piece });
      }
    }
  } else if (piece.hex !== null) {
    for (const to of targets(state, piece.hex)) {
      const hex = state.map.hexes[to];
      const swamp =
        hex.terrain === "swamp" && state.config.rulings.swampLeftover && hex.cost === active.left;
      if (swamp || (TERRAIN_SYMBOL[hex.terrain] === active.sym && hex.cost <= active.left))
        out.push({ t: "step", to: to });
    }
    for (const spot of adjacentSpots(state, piece.hex)) {
      const blockade = state.blockades[spot] as BlockadeState;
      if (TERRAIN_SYMBOL[blockade.terrain] === active.sym && blockade.cost <= active.left) {
        out.push({ t: "blockade", spot: spot, piece: active.piece });
      }
    }
  }
  out.push({ t: "stop" });

  return out;
}

function adjacentSpots(state: State, from: string): number[] {
  const out: number[] = [];
  for (const to of state.map.adjacent[from]) {
    const spot = state.map.edgeSpot[`${from}|${to}`];
    if (spot !== undefined && state.blockades[spot]?.owner === null && !out.includes(spot))
      out.push(spot);
  }

  return out;
}

// What a played card or token is aimed at, in words: a market card, a dragon and its new space, a treasure or two.
function aim(state: State, target: string): string {
  if (target.includes(":")) {
    const [color, to] = target.split(":");

    return ` to move the ${color} dragon to ${spaceName(state, to)}`;
  }
  if (target.includes("|")) {
    const [first, second] = target.split("|");

    return ` to swap the treasures on ${spaceName(state, first)} and ${spaceName(state, second)}`;
  }
  if (state.map.hexes[target]) return ` to lift the treasure on ${spaceName(state, target)}`;

  return ` taking ${nameOf(target)}`;
}

// Carries out a drawn curse (H 2.5). Red curses act at once and are lifted; black curses stay with the player.
function applyCurse(state: State, index: number, pieceIndex: number, id: string): void {
  const heroes = state.heroes as HeroesState;
  const player = state.players[index];
  const count = state.players.length;
  if (!CURSES[id].red) {
    player.curses.push(id);

    return;
  }

  heroes.lifted.push(id);
  if (id === "torment" && heroes.demons > 0) {
    heroes.demons -= 1;
    player.discard.push("demon");
  }
  if (id === "paralysis") {
    for (let offset = 1; offset < count; offset++) {
      const other = (index + offset) % count;
      state.players[other].pieces.forEach((piece, at) => {
        if (piece.hex !== null)
          state.turn.pending.push({
            kind: "shift",
            player: other,
            owner: other,
            piece: at,
            left: 1,
            optional: true,
          });
      });
    }
  }
  if (id === "voodoo" && player.pieces[pieceIndex].hex !== null) {
    state.turn.pending.push({
      kind: "shift",
      player: (index + 1) % count,
      owner: index,
      piece: pieceIndex,
      left: 2,
      optional: false,
    });
  }
}

// Answers the first pending choice: Curse Protection, the hero to hire, or where a forced move goes.
function applyPick(state: State, index: number, option: string): void {
  const pending = state.turn.pending[0];
  const player = state.players[index];
  const heroes = state.heroes as HeroesState;

  if (pending.kind === "dragon") {
    state.turn.pending.shift();
    if (option !== "skip") moveDragon(state, index, pending.color, option, false);
    if (pending.draw) drawCards(state, player, 1);

    return;
  }
  if (pending.kind === "protect") {
    state.turn.pending.shift();
    if (option === "protect") {
      useToken(state, player, "t_protection");
      heroes.lifted.push(pending.curse);
      note(state, `${player.name} uses Curse Protection against ${CURSES[pending.curse].name}`);
    } else {
      applyCurse(state, index, pending.piece, pending.curse);
    }
  } else if (pending.kind === "hero") {
    state.turn.pending.shift();
    player.hand.push(option);
    player.hired = true;
    heroes.heroPile = shuffle(state, [
      ...heroes.heroPile,
      ...pending.options.filter((id) => id !== option),
    ]);
    note(state, `${player.name} hires ${nameOf(option)}`);
  } else if (pending.kind === "shift") {
    const owner = state.players[pending.owner];
    const piece = owner.pieces[pending.piece];
    if (option === "skip") {
      state.turn.pending.shift();

      return;
    }
    note(
      state,
      `${player.name} moves ${pending.owner === index ? "their" : `${owner.name}'s`} piece to ${spaceName(state, option)}`,
    );
    const moved = state.turn.moved;
    movePiece(state, pending.owner, pending.piece, option);
    state.turn.moved = moved && pending.owner !== state.current;
    if (pending.owner === state.current) forfeitStop(state, pending.piece);
    pending.left -= 1;
    const here = piece.hex;
    piece.caveLock = piece.caveLock.filter(
      (cave) => here !== null && state.map.adjacent[here].includes(cave),
    );
    if (pending.left > 0 && shiftTargets(state, pending).length > 0) return;
    state.turn.pending.shift();
    if (here !== null) wakeDragons(state, here, true);
    if (here !== null && state.config.rulings.polishDragons)
      revealValleys(state, pending.owner, here);
  } else if (pending.kind === "valley") {
    state.turn.pending.shift();
    turnValley(state, index, pending.valley, Number(option));
  }
}

function assertLegal(state: State, action: Action): void {
  const index = actor(state);
  const player = state.players[index];
  const free = state.turn.pending.length === 0 && state.turn.active === null;

  if (action.t === "end") {
    if (!free) throw new Error("finish the current move or choice first");
    if (!isSubset(action.discard, player.hand))
      throw new Error("you can only discard cards from your hand");
    if (!legalActions(state).some((legal) => legal.t === "end"))
      throw new Error("a piece may not end the turn on a skull space");

    return;
  }

  if (action.t === "buy") {
    if (!free) throw new Error("finish the current move or choice first");
    if (state.turn.bought) throw new Error("you may buy only one card per turn");
    if (!buyable(state).includes(action.target))
      throw new Error(`${nameOf(action.target)} cannot be bought right now`);
    const cards = action.pay.filter((pay) => !isToken(pay.id)).map((pay) => pay.id);
    const tokens = action.pay.filter((pay) => isToken(pay.id)).map((pay) => pay.id);
    if (!isSubset(cards, [...player.hand, ...player.stored]) || !isSubset(tokens, player.tokens))
      throw new Error("you do not hold those cards");
    if (paymentValue(state, player, action.pay) < CARDS[action.target].cost)
      throw new Error("that payment is not enough");
    if (skullRule(state, index) && !skullSafe(state, index, action))
      throw new Error("that payment would leave a piece on a skull space");

    return;
  }

  const wanted = actionKey(action);
  if (!legalActions(state).some((legal) => actionKey(legal) === wanted))
    throw new Error(`illegal action: ${describe(state, action)}`);
}

// True when a piece may not make this step because of a dragon or a treasure token: nobody enters a treasure or
// dragon space, and nobody moves into, inside or out of a dragon's vicinity (D 4.1, 4.2). `rule` is the free move used.
function barred(state: State, from: string, to: string, rule?: FreeMove): boolean {
  if (state.treasures[to] !== undefined || state.dragons.some((dragon) => dragon.hex === to))
    return true;
  if (state.dragons.length === 0) return rule?.vicinity === true;
  const zone = dragonZone(state);
  const near = zone.has(from) || zone.has(to);
  if (rule?.dragons) return rule.vicinity && !near;

  return near;
}

// A copy of the state without what the player cannot know: which cave tokens lie in the caves, the cards still
// to draw, and the face-down curse, hero and cave token piles of Heroes & Hexes.
function blind(state: State, index: number): State {
  const copy = cloneState(state);
  for (const cave of Object.keys(copy.caves))
    copy.caves[cave] = copy.caves[cave].map(() => UNKNOWN_TOKEN);
  copy.usedTokens = [];
  copy.players[index].draw = [];
  copy.players[index].discard = [];
  copy.players[index].unseen = [];
  copy.valleys = copy.valleys.map((valley) =>
    valley.rot === null ? { ...valley, tile: "" } : valley,
  );
  if (copy.heroes) {
    const drawn = copy.heroes.lifted.filter((id) => id === UNKNOWN_CURSE);
    const pile = copy.heroes.curses.length + copy.heroes.lifted.length - drawn.length;
    copy.heroes = {
      ...copy.heroes,
      heroPile: [],
      curses: Array<string>(pile).fill(UNKNOWN_CURSE),
      lifted: drawn,
      supply: [],
    };
  }

  return copy;
}

// True when a curse stops the player from using this card or cave token at all (H 2.5).
function blocked(player: Player, id: string): boolean {
  if (player.curses.length === 0) return false;
  if (isToken(id)) return player.curses.includes("cave_fever");

  return (
    player.curses.includes("misfortune") ||
    (CARDS[id].color === "purple" && player.curses.includes("misery"))
  );
}

function buy(state: State, index: number, action: Extract<Action, { t: "buy" }>): void {
  const player = state.players[index];
  const tokensFirst = action.pay.toSorted((a, b) => Number(isToken(b.id)) - Number(isToken(a.id)));
  for (const pay of tokensFirst) {
    if (pay.half) {
      takeFrom(player.hand.includes(pay.id) ? player.hand : player.stored, pay.id);
      player.played.push(pay.id);
    } else {
      spend(state, player, pay.id, pay.boost, pay.copy);
    }
  }
  state.turn.anySymbol = false;
  const items = action.pay.filter(
    (pay) => !pay.half && !isToken(pay.id) && (CARDS[pay.id].item || pay.boost),
  );
  state.turn.lastItem = items.length > 0 ? items[items.length - 1].id : null;

  const market = state.market;
  const slot = market.board.indexOf(action.target);
  market.piles[action.target] -= 1;
  if (market.muisca.includes(action.target)) {
    refillMuisca(state, market.muisca.indexOf(action.target));
  } else if (slot >= 0) {
    if (market.piles[action.target] === 0) market.board[slot] = null;
  } else if (market.piles[action.target] > 0 && !state.turn.marketAccess) {
    market.board[market.board.indexOf(null)] = action.target;
  }
  player.discard.push(action.target);
  state.turn.bought = true;
  state.turn.marketAccess = false;
  const paid = action.pay.length > 0 ? ` with ${payText(action.pay)}` : "";
  note(state, `${player.name} buys ${nameOf(action.target)}${paid}`);
}

// True when the player can still get every piece off the skull spaces this turn with what they hold now.
// Cave tokens not yet found and cards not yet drawn do not count, and a curse not yet seen may close every way
// off (M 4.1, M 7, H 2.5).
function canEscape(state: State, index: number): boolean {
  const start = blind(state, index);
  const seen = new Set<string>();
  let nodes = 0;
  const visit = (node: State): boolean => {
    if (node.over) return true;
    if (actor(node) !== index) return false;
    const choosing = node.turn.pending.length > 0;
    if (!choosing && node.turn.active === null && !onSkull(node, index)) return true;
    if (node.heroes?.lifted.includes(UNKNOWN_CURSE)) return false;
    const actions = rawActions(node).filter(
      (action) =>
        choosing ||
        ESCAPE_ACTIONS.includes(action.t) ||
        (action.t === "play" && ESCAPE_PLAYS.includes(action.id)),
    );
    const urgency = (action: Action): number => {
      if (action.t === "stop") return 2;
      const at =
        "piece" in action && action.piece !== undefined
          ? node.players[index].pieces[action.piece].hex
          : null;

      return at !== null && touchesSkull(node, at) ? 1 : 0;
    };
    actions.sort((a, b) => urgency(b) - urgency(a));
    for (const action of actions) {
      if (++nodes > ESCAPE_NODES) return false;
      const child = cloneState(node);
      applyAction(child, action, true);
      const id = escapeKey(child, index);
      if (seen.has(id)) continue;
      seen.add(id);
      if (visit(child)) return true;
    }

    return false;
  };

  return visit(start);
}

// El Dorado opens only to a player holding the artifact of every shrine on the map (M 4.5).
function canFinish(state: State, index: number): boolean {
  const artifacts = state.players[index].artifacts;

  return state.map.shrines.every((color) => artifacts.includes(color));
}

function canPower(state: State, player: Player, source: Source, sym: Sym, cost: number): boolean {
  if (lethargic(player, sym)) return false;
  const value = sourceValue(source);
  if (value.power < cost) return false;

  return value.symbols.includes(sym) || (state.turn.anySymbol && !isToken(source.id));
}

function cardsOfKind(kind: string): string[] {
  return Object.values(CARDS)
    .filter((def) => def.kind === kind)
    .map((def) => def.id);
}

function clearCardFlags(state: State): void {
  state.turn.anySymbol = false;
  state.turn.lastItem = null;
}

// Distinct multisets of `size` cards from a hand, as sorted id lists.
function combos(hand: string[], size: number): string[][] {
  const ids = distinct(hand).sort();
  const counts = ids.map((id) => hand.filter((other) => other === id).length);
  const out: string[][] = [];
  const pick = (from: number, left: number, current: string[]): void => {
    if (left === 0) {
      out.push(current.slice());

      return;
    }
    for (let i = from; i < ids.length; i++) {
      const used = current.filter((id) => id === ids[i]).length;
      if (used >= counts[i]) continue;
      current.push(ids[i]);
      pick(i, left - 1, current);
      current.pop();
    }
  };
  if (size <= hand.length) pick(0, size, []);

  return out;
}

// Called when the movement for one card or token ends (R 8.2). The piece may then explore caves next to it.
function completeMovement(state: State, index: number, pieceIndex: number): void {
  const turn = state.turn;
  const active = turn.active;
  turn.active = null;
  const player = state.players[index];
  const piece = player.pieces[pieceIndex];
  if (active && FREE_MOVES[active.id]?.curseAfter && state.heroes) {
    turn.queue.push({ kind: "curse", player: index, piece: pieceIndex });
  }
  const moved = turn.moved;
  turn.moved = false;
  const pushed = moved && piece.hex !== null ? pushTarget(state, index, piece.hex) : null;
  if (pushed) {
    note(state, `The current carries ${player.name} to ${spaceName(state, pushed)}`);
    movePiece(state, index, pieceIndex, pushed);
    turn.moved = false;
  }
  if (piece.hex === null) return;

  const here = piece.hex;
  revealValleys(state, index, here);
  if (moved && state.map.hexes[here].shrine) turn.shrine = pieceIndex;
  wakeDragons(state, here, true);
  if (moved && treasuresNear(state, here).length > 0) turn.lift = pieceIndex;
  const near = state.map.adjacent[here].filter((cell) => {
    if (!state.map.hexes[cell].cave) return false;
    const spot = state.map.edgeSpot[`${here}|${cell}`];

    return spot === undefined || state.blockades[spot]?.owner !== null;
  });
  for (const cave of near) {
    if (piece.caveLock.includes(cave)) continue;
    piece.caveLock.push(cave);
    const token = state.caves[cave]?.pop();
    if (token !== undefined && token !== UNKNOWN_TOKEN) {
      player.tokens.push(token);
      note(state, `${player.name} explores a cave and finds ${nameOf(token)}`);
    }
  }
  piece.caveLock = piece.caveLock.filter((cave) => near.includes(cave));

  const heroes = state.heroes;
  if (heroes && state.map.hexes[here].tavern && !player.hired && heroes.heroPile.length > 0) {
    state.turn.pending.push({
      kind: "hero",
      player: index,
      options: heroes.heroPile.splice(-HERO_OFFER),
    });
  }
}

function demonCount(hex: Hex): number {
  return hex.demons ?? 1;
}

function describePick(state: State, option: string): string {
  const pending = state.turn.pending[0];
  if (pending?.kind === "protect") {
    return option === "protect"
      ? `use Curse Protection against ${CURSES[pending.curse].name}`
      : `accept ${CURSES[pending.curse].name}`;
  }
  if (pending?.kind === "hero") return `hire ${nameOf(option)}`;
  if (pending?.kind === "dragon") {
    return option === "skip"
      ? `leave the ${pending.color} dragon there`
      : `move the ${pending.color} dragon on to ${spaceName(state, option)}`;
  }
  if (pending?.kind === "valley") {
    const valley = { ...state.valleys[pending.valley], rot: Number(option) };
    const shown = layValleys(state.map, [valley]);
    const next = state.map.adjacent[pending.at].filter((cell) =>
      valleyCells(valley).includes(cell),
    );

    return `turn the valley tile to show ${next.map((cell) => spaceLabel(shown.hexes[cell])).join(" and ")} next to your piece`;
  }
  if (pending?.kind === "shift") {
    return option === "skip"
      ? "leave the piece where it is"
      : `move ${state.players[pending.owner].name}'s piece to ${spaceName(state, option)}`;
  }

  return option;
}

// The pieces that may lift the treasure on `cell` with the Metal Detector.
export function detectorNear(state: State, index: number, cell: string): number[] {
  return detectorPieces(state, index).filter((at) =>
    treasuresNear(state, state.players[index].pieces[at].hex as string).includes(cell),
  );
}

// A count with its noun: "1 card", "2 cards".
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

// Why a game for `count` players with these modules cannot be set up on `map`, or null when it can (D 4.1, 4.2).
export function setupProblem(
  map: GameMap,
  count: number,
  dragons: boolean,
  treasures: boolean,
): string | null {
  if (count < 2 || count > 4) return "the game is for 2 to 4 players";
  const lairs = terrainTiles(map).length;
  const needed = Object.keys(DRAGON_HOME).length;
  if (dragons && lairs < needed)
    return `the Dragons module needs ${needed} terrain tiles besides the starting tile, this map has ${lairs}`;
  if (treasures && lairs === 0)
    return "the Treasures module needs a terrain tile besides the starting tile";

  return null;
}

// The terrain tiles besides the starting tile, as indexes into the placements. Strips are no terrain tiles.
// The Dragons module needs four of them (D 4.1).
export function terrainTiles(map: GameMap): number[] {
  return map.def.placements
    .map((_, at) => at)
    .filter((at) => at > 0 && PIECES[map.def.placements[at].tile].kind === "large");
}

// Pieces that may use the Metal Detector: any piece next to a treasure, or under the Polish reading only the one
// that just stopped there, because the card waives the cost and not the stop (D 3.1, 4.2).
function detectorPieces(state: State, index: number): number[] {
  if (state.config.rulings.polishDragons) return liftPieces(state, index);

  return state.players[index].pieces.flatMap((piece, at) => (piece.hex !== null ? [at] : []));
}

function distinct(list: string[]): string[] {
  return [...new Set(list)];
}

// Empty spaces next to a dragon it may move to: no piece, dragon or treasure there, and no blockade in between.
// Mountains are allowed (D 4.1).
function dragonSteps(state: State, dragon: Dragon): string[] {
  return state.map.adjacent[dragon.hex].filter((to) => {
    const spot = state.map.edgeSpot[`${dragon.hex}|${to}`];
    if (spot !== undefined && state.blockades[spot]?.owner === null) return false;
    const hex = state.map.hexes[to];
    if (hex.finish || hex.start !== undefined || hex.mist) return false;
    if (state.treasures[to] !== undefined || occupied(state, to)) return false;

    return !state.dragons.some((other) => other.hex === to);
  });
}

// Play targets "colour:cell" for a card or token that moves a dragon by the normal dragon rules.
function dragonTargets(state: State): string[] {
  return state.dragons.flatMap((dragon) =>
    dragon.awake ? dragonSteps(state, dragon).map((to) => `${dragon.color}:${to}`) : [],
  );
}

// Runs queued effects until one needs a choice. A forced move with no legal space is dropped.
function drain(state: State): void {
  while (!state.over) {
    const pending = state.turn.pending[0];
    if (pending) {
      if (pending.kind !== "shift" || shiftTargets(state, pending).length > 0) return;
      state.turn.pending.shift();
      continue;
    }
    const effect = state.turn.queue.shift();
    if (!effect) return;
    if (effect.kind === "curse") drawCurse(state, effect.player, effect.piece);
    else if (state.players[effect.player].pieces[effect.piece].hex === effect.at)
      completeMovement(state, effect.player, effect.piece);
  }
}

function drawCards(state: State, player: Player, count: number): void {
  for (let i = 0; i < count; i++) {
    if (player.draw.length === 0) {
      if (player.discard.length === 0) return;
      player.draw = shuffle(state, player.discard);
      player.discard = [];
      player.unseen = [];
    }
    player.hand.push(player.draw.pop() as string);
  }
}

// Draws the top curse (H 2.5). A player holding Curse Protection first decides whether to use it (H 2.6).
function drawCurse(state: State, index: number, pieceIndex: number): void {
  const heroes = state.heroes;
  if (!heroes) return;
  if (heroes.curses.length === 0) {
    heroes.curses = shuffle(state, heroes.lifted);
    heroes.lifted = [];
  }
  const id = heroes.curses.pop();
  if (id === UNKNOWN_CURSE) heroes.lifted.push(id);
  if (!id) return;
  const player = state.players[index];
  note(state, `${player.name} draws the curse ${CURSES[id].name}`);
  if (player.tokens.includes("t_protection") && !blocked(player, "t_protection")) {
    state.turn.pending.push({ kind: "protect", player: index, curse: id, piece: pieceIndex });
  } else {
    applyCurse(state, index, pieceIndex, id);
  }
}

function endTurn(state: State, index: number, discard: string[]): void {
  const player = state.players[index];
  player.discard.push(...player.played);
  player.played = [];
  for (const id of discard) {
    takeFrom(player.hand, id);
    player.discard.push(id);
    player.unseen.push(id);
  }
  drawCards(state, player, Math.max(0, HAND_SIZE - player.hand.length));
  state.turn = newTurn();
  state.current = (index + 1) % state.players.length;
  if (state.current !== 0) return;

  if (state.finalRound) {
    state.finished = state.finished.filter((seat) => qualified(state, seat));
    if (state.finished.length > 0) {
      finishGame(state);

      return;
    }
    state.finalRound = false;
  }
  state.round += 1;
}

function escapeKey(state: State, index: number): string {
  const player = state.players[index];
  const active = state.turn.active;

  return [
    player.pieces.map((piece) => piece.hex ?? "x").join(";"),
    player.hand.slice().sort().join("+"),
    player.tokens.slice().sort().join("+"),
    player.stored.join("+"),
    active ? `${active.id}:${active.left}:${active.piece}` : "",
    state.blockades.map((blockade) => (blockade ? (blockade.owner ?? "-") : "")).join(""),
    JSON.stringify(state.turn.pending),
    `${state.turn.anySymbol}${state.turn.passOccupied}${player.curses.length}${player.treasures.length}`,
    state.dragons.map((dragon) => `${dragon.hex}${dragon.awake}`).join(";"),
    Object.keys(state.treasures).join(";"),
    Object.values(state.caves)
      .map((stack) => stack.length)
      .join(""),
  ].join("|");
}

function finishGame(state: State): void {
  state.over = true;
  state.winner = pickWinner(state);
  const names = state.finished.map((seat) => state.players[seat].name);
  if (state.winner !== null) note(state, `${state.players[state.winner].name} wins`);
  else if (names.length > 0) note(state, `${names.join(" and ")} share the victory`);
  else note(state, "The game ends with no winner");
}

// A piece moved by a curse loses the right to sacrifice or lift a treasure where it had stopped (H 2.5).
function forfeitStop(state: State, pieceIndex: number): void {
  if (state.turn.shrine === pieceIndex) state.turn.shrine = null;
  if (state.turn.lift === pieceIndex) state.turn.lift = null;
}

// Play targets "colour:cell" for the Flare Gun: any empty space of the terrain tile an awake dragon stands on (D 3.1).
function flareTargets(state: State): string[] {
  const out: string[] = [];
  for (const dragon of state.dragons) {
    const tile = state.map.hexes[dragon.hex].piece;
    if (!dragon.awake || tile < 0) continue;
    for (const [cell, hex] of Object.entries(state.map.hexes)) {
      if (hex.piece !== tile || hex.start !== undefined || occupied(state, cell)) continue;
      if (state.treasures[cell] !== undefined) continue;
      if (state.dragons.some((other) => other.hex === cell)) continue;
      out.push(`${dragon.color}:${cell}`);
    }
  }

  return out;
}

function freeBlockade(state: State, id: string, blockade: BlockadeState): boolean {
  const rule = FREE_MOVES[id];
  if (id === "guide" && state.config.rulings.polishDragons) return blockade.cost === 1;

  return rule.blockades === "any" || (rule.blockades === "single" && blockade.cost === 1);
}

// Cells a move that ignores space requirements may enter from `from` (R 5.5; H 2.1, 2.3).
function freeTargets(state: State, from: string, rule: FreeMove): string[] {
  const out: string[] = [];
  for (const to of reach(state, from)) {
    const hex = state.map.hexes[to];
    const mountain = hex.terrain === "mountain";
    if (hex.terrain === "start" && !state.config.rulings.enterStartSpaces) continue;
    if (mountain && (hex.mist || !rule.mountain || (state.caves[to]?.length ?? 0) > 0)) continue;
    if (rule.valley && !hex.valley) continue;
    if (hex.finish && !canFinish(state, actor(state))) continue;
    if (rule.geologist && !mountain && hex.terrain !== "demon") continue;
    if (rule.single && (hex.terrain === "demon" ? demonCount(hex) : hex.cost) !== 1) continue;
    if (occupied(state, to) && !rule.occupied && !state.turn.passOccupied) continue;
    if (barred(state, from, to, rule)) continue;
    out.push(to);
  }

  return out;
}

function isSubset(part: string[], whole: string[]): boolean {
  const pool = whole.slice();
  for (const id of part) {
    const at = pool.indexOf(id);
    if (at < 0) return false;
    pool.splice(at, 1);
  }

  return true;
}

function lethargic(player: Player, sym: Sym): boolean {
  return player.curses.includes(`lethargy_${sym}`);
}

// True when no standing blockade lies between two neighbouring spaces.
function linked(state: State, a: string, b: string): boolean {
  const spot = state.map.edgeSpot[`${a}|${b}`];

  return spot === undefined || state.blockades[spot]?.owner !== null;
}

// Pieces that may lift a treasure now: the one that just stopped next to it, or under the English rulebook any
// piece at the very start of the turn (D 4.2).
function liftPieces(state: State, index: number): number[] {
  if (Object.keys(state.treasures).length === 0) return [];
  const turn = state.turn;
  const early = !turn.acted && !state.config.rulings.polishDragons;

  return state.players[index].pieces.flatMap((piece, at) =>
    piece.hex !== null && (early || turn.lift === at) ? [at] : [],
  );
}

// Lifts a black-border curse by giving up the cards or cave tokens it asks for, unused (H 2.5).
function liftCurse(state: State, index: number, action: Extract<Action, { t: "lift" }>): void {
  const player = state.players[index];
  for (const id of action.cards) {
    if (isToken(id)) {
      takeFrom(player.tokens, id);
      state.usedTokens.push(id);
    } else {
      takeFrom(player.hand, id);
      player.played.push(id);
    }
  }
  takeFrom(player.curses, action.curse);
  (state.heroes as HeroesState).lifted.push(action.curse);
  clearCardFlags(state);
  note(state, `${player.name} lifts ${CURSES[action.curse].name}`);
}

// Every set of cards and cave tokens that lifts one curse. Lethargy takes symbol power, with no spare card or token.
function liftOptions(player: Player, curse: string): string[][] {
  const def = CURSES[curse];
  if (curse === "misfortune") return combos(player.hand, 2);
  if (curse === "cave_fever") return distinct(player.tokens).map((id) => [id]);
  if (curse === "misery")
    return distinct(player.hand.filter((id) => CARDS[id].color === "purple")).map((id) => [id]);

  const sym = def.symbol as Sym;
  const amount = def.amount as number;
  const pool = [...player.hand, ...player.tokens].filter(
    (id) => playable(id).symbols.includes(sym) && playable(id).power > 0,
  );
  const out: string[][] = [];
  for (let size = 1; size <= amount; size++) {
    for (const cards of combos(pool, size)) {
      const powers = cards.map((id) => playable(id).power);
      const total = powers.reduce((sum, power) => sum + power, 0);
      if (total >= amount && total - Math.min(...powers) < amount) out.push(cards);
    }
  }

  return out;
}

// Moves a dragon one space. With `bonus`, landing on terrain of its colour offers one more step (D 4.1).
function moveDragon(state: State, index: number, color: string, to: string, bonus: boolean): void {
  const dragon = state.dragons.find((entry) => entry.color === color) as Dragon;
  dragon.hex = to;
  note(state, `The ${color} dragon moves to ${spaceName(state, to)}`);
  const terrain = state.map.hexes[to].terrain;
  const home =
    terrain === DRAGON_HOME[color] ||
    (color === "purple" && terrain === "demon" && state.config.rulings.polishDragons);
  if (bonus && home && dragonSteps(state, dragon).length > 0)
    state.turn.pending.push({ kind: "dragon", player: index, color: color });
}

function movePiece(state: State, index: number, pieceIndex: number, to: string): boolean {
  const player = state.players[index];
  const piece = player.pieces[pieceIndex];
  piece.hex = to;
  state.turn.moved = true;
  if (!state.map.hexes[to].finish) return wakeDragons(state, to, false);

  piece.hex = null;
  piece.finished = true;
  piece.caveLock = [];
  note(state, `${player.name} reaches El Dorado`);
  if (player.pieces.every((other) => other.finished)) qualify(state, index);

  return false;
}

function nameOf(id: string): string {
  if (id === "treasure") return "a treasure";

  return (isToken(id) ? TOKENS[id]?.name : CARDS[id]?.name) ?? id;
}

function newTurn(): Turn {
  return {
    active: null,
    bought: false,
    passOccupied: false,
    anySymbol: false,
    lastItem: null,
    pending: [],
    queue: [],
    marketAccess: false,
    keepToken: false,
    moved: false,
    shrine: null,
    lift: null,
    acted: false,
  };
}

function note(state: State, text: string): void {
  if (state.config.log) state.log.push(text);
}

function occupied(state: State, cell: string): boolean {
  for (const player of state.players) {
    for (const piece of player.pieces) if (piece.hex === cell) return true;
  }

  return false;
}

// Mary Ripley: before moving with her, any number of demon cards in hand may go back to the demon pile (H 2.3).
// True when that choice is now pending. With `to`, the piece moves there once the choice is made.
function offerDemonRemoval(state: State, index: number, id: string, to?: string): boolean {
  const count = state.players[index].hand.filter((card) => card === "demon").length;
  if (id !== "mary" || count === 0) return false;
  state.turn.pending.push({ kind: "remove", player: index, max: count, only: "demon", moveTo: to });

  return true;
}

function onSkull(state: State, index: number): boolean {
  return state.players[index].pieces.some(
    (piece) => piece.hex !== null && state.map.hexes[piece.hex].skull === true,
  );
}

function paymentValue(state: State, player: Player, pay: Payment[]): number {
  let total = 0;
  let wild = state.turn.anySymbol;
  for (const entry of pay) {
    if (blocked(player, entry.id))
      throw new Error(`a curse stops you from using ${nameOf(entry.id)}`);
    if (entry.half) {
      if (isToken(entry.id)) throw new Error("a cave token cannot be used as half a coin");
      total += 0.5;
      continue;
    }
    if (lethargic(player, "coin")) throw new Error("a curse stops you from using coins");
    if (
      entry.copy &&
      !copyOptions(state, state.players.indexOf(player), entry.id).includes(entry.copy)
    )
      throw new Error(`${nameOf(entry.copy)} is not on an expedition board you may use`);
    const source = playable(entry.copy ?? entry.id);
    if (entry.boost && CARDS[entry.id]?.boost === undefined)
      throw new Error(`${nameOf(entry.id)} has no special ability`);
    const power = entry.boost ? (CARDS[entry.id].boost as number) : source.power;
    if (source.symbols.includes("coin")) total += power;
    else if (wild && !isToken(entry.id) && source.power > 0) {
      total += power;
      wild = false;
    } else throw new Error(`${nameOf(entry.id)} has no coin value`);
  }

  return total;
}

// A payment in words for the log, the same cards grouped: "Traveler ×2, Explorer ½ ×2".
function payText(pay: Payment[]): string {
  const counts = new Map<string, number>();
  for (const entry of pay) {
    const label = `${nameOf(entry.id)}${entry.half ? " ½" : ""}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  return [...counts].map(([label, count]) => (count > 1 ? `${label} ×${count}` : label)).join(", ");
}

function pendingActions(state: State, pending: Pending): Action[] {
  const player = state.players[pending.player];
  const out: Action[] = [];
  switch (pending.kind) {
    case "remove": {
      const pool = pending.only ? player.hand.filter((id) => id === pending.only) : player.hand;
      for (let size = 0; size <= Math.min(pending.max, pool.length); size++) {
        for (const cards of combos(pool, size)) out.push({ t: "choose", cards: cards });
      }
      break;
    }
    case "protect":
      out.push({ t: "pick", option: "protect" }, { t: "pick", option: "accept" });
      break;
    case "hero":
      for (const id of pending.options) out.push({ t: "pick", option: id });
      break;
    case "shift":
      for (const to of shiftTargets(state, pending)) out.push({ t: "pick", option: to });
      if (pending.optional || out.length === 0) out.push({ t: "pick", option: "skip" });
      break;
    case "dragon": {
      const dragon = state.dragons.find((entry) => entry.color === pending.color) as Dragon;
      for (const to of dragonSteps(state, dragon)) out.push({ t: "pick", option: to });
      out.push({ t: "pick", option: "skip" });
      break;
    }
    case "valley":
      for (const rot of pending.options) out.push({ t: "pick", option: String(rot) });
      break;
  }

  return out;
}

// Tiebreak (R 9.2): most blockades, then the highest blockade number. Tied players without a blockade share the
// victory, so there is no single winner: the Polish rulebooks' rule, chosen by the owner over the English "first
// to arrive wins" (R 9.2, D 4.2).
function pickWinner(state: State): number | null {
  if (state.finished.length === 0) return null;
  const bare = state.finished.every((seat) => state.players[seat].blockades.length === 0);
  if (state.finished.length > 1 && bare) return null;
  const ranked = state.finished.slice().sort((a, b) => {
    const first = state.players[a].blockades;
    const second = state.players[b].blockades;
    if (first.length !== second.length) return second.length - first.length;
    if (first.length > 0) return Math.max(...second) - Math.max(...first);

    return state.finished.indexOf(a) - state.finished.indexOf(b);
  });

  return ranked[0];
}

// Setup (D 4.1): the four dormant dragons go on different terrain tiles, never the starting tile or a strip, on
// any space. `createGame` refuses a map with fewer such tiles.
function placeDragons(state: State): void {
  const map = state.map;
  const tiles = shuffle(state, terrainTiles(map));
  const colors = shuffle(state, Object.keys(DRAGON_HOME));
  for (const tile of tiles.slice(0, colors.length)) {
    const cells = Object.keys(map.hexes).filter(
      (cell) =>
        map.hexes[cell].piece === tile &&
        !map.hexes[cell].mist &&
        state.treasures[cell] === undefined,
    );
    if (cells.length === 0) continue;
    state.dragons.push({
      color: colors.pop() as string,
      hex: shuffle(state, cells.sort())[0],
      awake: false,
    });
  }
}

// Setup (D 4.2): three random treasures per player, one per terrain tile from the tile nearest El Dorado back to
// the first, then round again. Never on a mountain, a strip or the starting tile, and never where the tokens
// would cut the route: the players choose the spaces, and no player would wall off El Dorado. Tokens that find no
// space stay in the box, and the log says so.
function placeTreasures(state: State, players: number): void {
  const map = state.map;
  const ids = shuffle(state, Object.keys(TREASURES)).slice(0, TREASURES_EACH * players);
  const tiles = terrainTiles(map).reverse();
  for (let at = 0; ids.length > 0 && at < tiles.length * TREASURES_EACH * 4; at++) {
    const tile = tiles[at % tiles.length];
    const cells = Object.keys(map.hexes).filter((cell) => {
      const hex = map.hexes[cell];

      return (
        hex.piece === tile && hex.terrain !== "mountain" && state.treasures[cell] === undefined
      );
    });
    const cell = shuffle(state, cells.sort()).find((option) => routeOpen(state, option));
    if (cell) state.treasures[cell] = ids.pop() as string;
  }
  if (ids.length > 0)
    note(state, `${ids.length} treasures found no space on a terrain tile and stay in the box`);
}

// Setup (D 4.3): one valley tile at random on each terrain tile besides the starting tile, face down, or face up in
// a random turn under the variant. Valley tiles come before treasures and dragons, which then only go on uncovered
// spaces. Tiles left over go back to the box.
function placeValleys(state: State, open: boolean): void {
  const tiles = shuffle(state, Object.keys(VALLEYS));
  const homes = shuffle(state, terrainTiles(state.map)).slice(0, tiles.length);
  const spots = valleySpots(state.map, homes, (cells) => shuffle(state, cells)[0]);
  for (const center of spots) {
    if (center === null) continue;
    const rot = open ? shuffle(state, [0, 1, 2, 3, 4, 5])[0] : null;
    state.valleys.push({ tile: tiles.pop() as string, center: center, rot: rot });
  }
  state.map = layValleys(state.map, state.valleys);
}

function playEffect(state: State, index: number, action: Extract<Action, { t: "play" }>): void {
  const player = state.players[index];
  const kept = state.turn.lastItem;
  spend(state, player, action.id);
  note(state, `${player.name} plays ${nameOf(action.id)}`);

  switch (action.id) {
    case "dragon_whisperer":
    case "t_dragon": {
      const [color, to] = (action.target as string).split(":");
      moveDragon(state, index, color, to, true);
      const second = state.turn.pending.find((pending) => pending.kind === "dragon");
      if (action.id !== "dragon_whisperer") break;
      if (second) second.draw = true;
      else drawCards(state, player, 1);
      break;
    }
    case "flare_gun": {
      const [color, to] = (action.target as string).split(":");
      moveDragon(state, index, color, to, false);
      break;
    }
    case "metal_detector": {
      const cell = action.target as string;
      const piece = action.piece ?? detectorNear(state, index, cell)[0];
      takeTreasure(state, index, piece, cell);
      break;
    }
    case "t_swap": {
      const [first, second] = (action.target as string).split("|");
      const held = state.treasures[first];
      state.treasures[first] = state.treasures[second];
      state.treasures[second] = held;
      break;
    }
    case "cartographer":
      drawCards(state, player, 2);
      break;
    case "compass":
      drawCards(state, player, 3);
      break;
    case "scientist":
      drawCards(state, player, 1);
      state.turn.pending.push({ kind: "remove", player: index, max: 1 });
      break;
    case "travel_log":
      drawCards(state, player, 2);
      state.turn.pending.push({ kind: "remove", player: index, max: 2 });
      break;
    case "transmitter": {
      const target = action.target as string;
      const market = state.market;
      const slot = market.board.indexOf(target);
      market.piles[target] -= 1;
      if (market.muisca.includes(target)) refillMuisca(state, market.muisca.indexOf(target));
      if (slot >= 0 && market.piles[target] === 0) market.board[slot] = null;
      if (
        slot < 0 &&
        market.piles[target] > 0 &&
        state.config.rulings.transmitterFillsVacancy &&
        market.board.includes(null)
      ) {
        market.board[market.board.indexOf(null)] = target;
      }
      player.discard.push(target);
      break;
    }
    case "cave_explorer":
      takeSupply(state, player);
      break;
    case "magellan":
      takeSupply(state, player);
      state.turn.keepToken = true;
      break;
    case "henry": {
      const target = action.target as string;
      const market = state.market;
      market.piles[target] -= 1;
      if (market.muisca.includes(target)) refillMuisca(state, market.muisca.indexOf(target));
      else if (market.piles[target] === 0) market.board[market.board.indexOf(target)] = null;
      player.draw.push(target);
      break;
    }
    case "lara":
      state.players.forEach((other, owner) => {
        if (owner === index) return;
        other.pieces.forEach((piece, pieceIndex) => {
          if (piece.hex !== null)
            state.turn.pending.push({
              kind: "shift",
              player: index,
              owner: owner,
              piece: pieceIndex,
              left: 1,
              optional: false,
            });
        });
      });
      break;
    case "t_banisher":
      takeFrom(player.hand, "demon");
      state.players[Number(action.target)].discard.push("demon");
      break;
    case "t_market":
      state.turn.marketAccess = true;
      break;
    case "t_draw":
      drawCards(state, player, 1);
      break;
    case "t_pass":
      state.turn.passOccupied = true;
      break;
    case "t_symbol":
      state.turn.anySymbol = true;
      break;
    case "t_keep":
      takeFrom(state.removed, kept as string);
      player.played.push(kept as string);
      state.turn.lastItem = null;
      break;
    case "t_remove": {
      const id = (action.cards as string[])[0];
      takeFrom(player.hand, id);
      removeCard(state, id);
      break;
    }
    case "t_replace": {
      const cards = action.cards as string[];
      for (const id of cards) {
        takeFrom(player.hand, id);
        player.played.push(id);
      }
      drawCards(state, player, cards.length);
      break;
    }
  }
}

// True when the player still qualifies as the round ends: in El Dorado, or holding four treasures (D 4.2).
function qualified(state: State, index: number): boolean {
  const player = state.players[index];

  return (
    player.pieces.every((piece) => piece.finished) ||
    (state.config.treasures === true && treasureCount(state, player) >= TREASURE_GOAL)
  );
}

// Marks a player as qualified to win and starts the final round. The game ends at once only when the last player
// of the round is the first to qualify (R 9.1; D 4.2).
function qualify(state: State, index: number): void {
  if (state.finished.includes(index)) return;
  state.finished.push(index);
  state.finalRound = true;
  const last = index === state.players.length - 1 && index === state.current;
  if (last && state.finished.length === 1) finishGame(state);
}

// The actions the rules allow before the skull check of `legalActions`.
function rawActions(state: State): Action[] {
  if (state.over) return [];
  const index = actor(state);
  const player = state.players[index];
  const turn = state.turn;

  if (turn.pending.length > 0) return pendingActions(state, turn.pending[0]);
  if (turn.active) return activeActions(state, index, turn.active);

  const out: Action[] = [];
  const cardMoves = !turn.bought || state.config.rulings.moveAfterBuy;
  const held = distinct(player.hand);
  const hand = held.filter((id) => !blocked(player, id));
  const tokens = distinct(player.tokens).filter((id) => !blocked(player, id));
  const payable = player.hand.filter((id) => !blocked(player, id));
  const stored = player.stored.filter((id) => !blocked(player, id));
  const sources: Source[] = [];
  if (cardMoves) {
    for (const id of [...hand, ...stored]) {
      if (CARDS[id].power > 0) sources.push({ id: id, boost: false });
      if (CARDS[id].boost) sources.push({ id: id, boost: true });
    }
  }
  for (const id of tokens) {
    if (TOKENS[id].power > 0) sources.push({ id: id, boost: false });
    for (const copy of copyOptions(state, index, id))
      sources.push({ id: id, boost: false, copy: copy });
  }
  const frees = [...hand, ...tokens].filter((id) => FREE_MOVES[id] !== undefined);
  if (player.treasures.length > 0) frees.push("treasure");
  const lifting = liftPieces(state, index);

  player.pieces.forEach((piece, pieceIndex) => {
    if (piece.hex === null) return;
    for (const to of targets(state, piece.hex)) {
      const hex = state.map.hexes[to];
      const sym = TERRAIN_SYMBOL[hex.terrain];
      if (sym) {
        for (const source of sources) {
          if (!canPower(state, player, source, sym, hex.cost)) continue;
          out.push({
            t: "move",
            id: source.id,
            sym: sym,
            piece: pieceIndex,
            to: to,
            ...sourceFlags(source),
          });
        }
      } else if (hex.terrain === "swamp") {
        for (const source of sources) {
          const paid = swampSymbol(player, source, hex.cost);
          if (paid)
            out.push({
              t: "move",
              id: source.id,
              sym: paid,
              piece: pieceIndex,
              to: to,
              ...sourceFlags(source),
            });
        }
      } else if (cardMoves && (hex.terrain === "rubble" || hex.terrain === "basecamp")) {
        for (const cards of combos(payable, hex.cost))
          out.push({ t: "cards", piece: pieceIndex, to: to, cards: cards });
      } else if (cardMoves && hex.terrain === "demon") {
        out.push({ t: "demon", piece: pieceIndex, to: to });
      }
    }
    for (const id of frees) {
      for (const to of freeTargets(state, piece.hex, FREE_MOVES[id]))
        out.push({ t: "native", id: id, piece: pieceIndex, to: to });
    }
    if (lifting.includes(pieceIndex)) {
      for (const cell of treasuresNear(state, piece.hex)) {
        for (const cards of treasurePayments(player, state.treasures[cell]))
          out.push({ t: "treasure", piece: pieceIndex, cell: cell, cards: cards });
      }
    }

    for (const spot of adjacentSpots(state, piece.hex)) {
      const blockade = state.blockades[spot] as BlockadeState;
      const sym = TERRAIN_SYMBOL[blockade.terrain];
      if (sym) {
        for (const source of sources) {
          if (!canPower(state, player, source, sym, blockade.cost)) continue;
          out.push({
            t: "blockade",
            spot: spot,
            piece: pieceIndex,
            id: source.id,
            sym: sym,
            ...sourceFlags(source),
          });
        }
      } else if (cardMoves && blockade.terrain === "demon") {
        out.push({ t: "blockade", spot: spot, piece: pieceIndex });
      } else if (cardMoves) {
        for (const cards of combos(payable, blockade.cost))
          out.push({ t: "blockade", spot: spot, piece: pieceIndex, cards: cards });
      }
      for (const id of frees) {
        if (freeBlockade(state, id, blockade))
          out.push({ t: "blockade", spot: spot, piece: pieceIndex, native: id });
      }
    }
  });

  if (cardMoves && state.dragons.some((dragon) => dragon.awake)) {
    for (const id of [...hand, ...stored]) {
      for (const dragon of state.dragons) {
        if (!dragon.awake || !colorsOf(id).includes(dragon.color)) continue;
        for (const to of dragonSteps(state, dragon))
          out.push({ t: "dragon", id: id, color: dragon.color, to: to });
      }
    }
  }
  for (const id of [...hand, ...tokens]) {
    let aims: string[] = [];
    if (id === "dragon_whisperer" || id === "t_dragon") aims = dragonTargets(state);
    else if (id === "flare_gun") aims = flareTargets(state);
    else if (id === "metal_detector") {
      const cells = distinct(
        detectorPieces(state, index).flatMap((at) =>
          treasuresNear(state, player.pieces[at].hex as string),
        ),
      );
      for (const cell of cells) {
        const near = detectorNear(state, index, cell);
        if (near.length === 1) aims.push(cell);
        else for (const piece of near) out.push({ t: "play", id: id, target: cell, piece: piece });
      }
    } else if (id === "t_swap") {
      const cells = Object.keys(state.treasures).sort();
      aims = cells.flatMap((first, at) =>
        cells.slice(at + 1).map((second) => `${first}|${second}`),
      );
    }
    for (const target of aims) out.push({ t: "play", id: id, target: target });
  }

  for (const id of hand) {
    if (PLAIN_PLAYS.includes(id)) out.push({ t: "play", id: id });
    if (id === "transmitter") {
      for (const target of Object.keys(state.market.piles)) {
        if (state.market.piles[target] > 0) out.push({ t: "play", id: id, target: target });
      }
    }
    if (id === "henry") {
      for (const target of [...state.market.board, ...state.market.muisca]) {
        if (target !== null && state.market.piles[target] > 0)
          out.push({ t: "play", id: id, target: target });
      }
    }
  }
  for (const id of tokens) {
    if (id === "t_draw") out.push({ t: "play", id: id });
    if (id === "t_pass" && !turn.passOccupied) out.push({ t: "play", id: id });
    if (id === "t_symbol" && !turn.anySymbol) out.push({ t: "play", id: id });
    if (id === "t_keep" && turn.lastItem !== null) out.push({ t: "play", id: id });
    if (id === "t_remove") for (const card of held) out.push({ t: "play", id: id, cards: [card] });
    if (id === "t_replace") {
      for (let size = 1; size <= Math.min(4, player.hand.length); size++) {
        for (const cards of combos(player.hand, size))
          out.push({ t: "play", id: id, cards: cards });
      }
    }
    if (id === "t_market" && !turn.marketAccess && !turn.bought) out.push({ t: "play", id: id });
    if (id === "t_banisher" && player.hand.includes("demon")) {
      state.players.forEach((_, target) => out.push({ t: "play", id: id, target: String(target) }));
    }
  }

  if (player.stored.length < MUISCA_STORE) {
    for (const id of held) if (CARDS[id].kind === "muisca") out.push({ t: "store", id: id });
  }
  for (const pieceIndex of shrinePieces(state, index)) {
    const color = state.map.hexes[player.pieces[pieceIndex].hex as string].shrine as string;
    if (player.artifacts.includes(color)) continue;
    for (const id of held) {
      if (sacrificeable(id, color)) out.push({ t: "sacrifice", piece: pieceIndex, id: id });
    }
  }

  for (const curse of distinct(player.curses)) {
    for (const cards of liftOptions(player, curse))
      out.push({ t: "lift", curse: curse, cards: cards });
  }

  if (!turn.bought) {
    for (const target of buyable(state)) {
      const pay = cheapestPayment(state, index, CARDS[target].cost);
      if (pay) out.push({ t: "buy", target: target, pay: pay });
    }
  }

  out.push({ t: "end", discard: [] });
  if (player.hand.length > 0) out.push({ t: "end", discard: player.hand.slice().sort() });

  return out;
}

// Where the current carries a piece that stopped on a rapids space, or null when it stays (M 4.3).
function pushTarget(state: State, index: number, from: string): string | null {
  const to = carried(state, from);
  if (to === null || occupied(state, to)) return null;

  return state.map.hexes[to].finish && !canFinish(state, index) ? null : to;
}

// Cells next to `from` that no standing blockade cuts off, plus the other tunnel spaces of its terrain tile (H 3.4).
function reach(state: State, from: string): string[] {
  const out: string[] = [];
  for (const to of state.map.adjacent[from]) {
    const spot = state.map.edgeSpot[`${from}|${to}`];
    if (spot === undefined || state.blockades[spot]?.owner !== null) out.push(to);
  }
  for (const to of state.map.tunnels[from] ?? []) if (!out.includes(to)) out.push(to);

  return out;
}

// Turns up the next card of the tribe stack on an empty Muisca place (M 4.6).
function refillMuisca(state: State, slot: number): void {
  const next = state.market.tribe.pop() ?? null;
  state.market.muisca[slot] = next;
  if (next) state.market.piles[next] = 1;
}

// Removes a blockade (R 7.3). A demon blockade is paid with curses first, and only then are caves behind it explored (H 2.7).
function removeBlockade(
  state: State,
  index: number,
  action: Extract<Action, { t: "blockade" }>,
): void {
  const player = state.players[index];
  const blockade = state.blockades[action.spot] as BlockadeState;
  const turn = state.turn;
  let done = false;
  let cursed = false;

  if (action.cards) {
    for (const id of action.cards) {
      takeFrom(player.hand, id);
      player.played.push(id);
    }
    clearCardFlags(state);
    done = true;
  } else if (action.native) {
    spend(state, player, action.native);
    turn.active = {
      id: action.native,
      sym: "free",
      left: FREE_MOVES[action.native].steps - 1,
      piece: action.piece,
    };
  } else if (action.id) {
    const power = spend(state, player, action.id, action.boost, action.copy);
    turn.active = {
      id: action.id,
      sym: action.sym as Sym,
      left: power - blockade.cost,
      piece: action.piece,
    };
  } else if (turn.active) {
    turn.active.left -= turn.active.sym === "free" ? 1 : blockade.cost;
  } else {
    for (let i = 0; i < blockade.cost; i++)
      turn.queue.push({ kind: "curse", player: index, piece: action.piece });
    const at = player.pieces[action.piece].hex as string;
    turn.queue.push({ kind: "arrive", player: index, piece: action.piece, at: at });
    cursed = true;
  }

  blockade.owner = index;
  player.blockades.push(blockade.number);
  note(state, `${player.name} removes blockade ${blockade.number}`);
  if (state.config.rulings.polishDragons) wakeNeighbours(state, index);
  const over =
    done || turn.active === null || activeActions(state, index, turn.active).length === 1;
  if (over && !cursed) completeMovement(state, index, action.piece);
  if (action.id) offerDemonRemoval(state, index, action.id);
}

// Puts a card out of the game. Demon cards go back to the demon pile instead (H 2.4).
function removeCard(state: State, id: string): void {
  if (id === "demon" && state.heroes) state.heroes.demons += 1;
  else state.removed.push(id);
}

// Cells a forced move (Voodoo, Paralysis, Lara O'Malley) may go to: no tunnels, blockades, mountains or occupied cells.
function shiftTargets(state: State, pending: Extract<Pending, { kind: "shift" }>): string[] {
  const from = state.players[pending.owner].pieces[pending.piece].hex;
  if (from === null) return [];
  const rulings = state.config.rulings;

  return state.map.adjacent[from].filter((to) => {
    const spot = state.map.edgeSpot[`${from}|${to}`];
    if (spot !== undefined && state.blockades[spot]?.owner === null) return false;
    const hex = state.map.hexes[to];
    if (hex.terrain === "mountain" || occupied(state, to)) return false;
    if (hex.terrain === "start" && !rulings.enterStartSpaces) return false;
    if (barred(state, from, to)) return false;

    return !hex.finish || (rulings.forcedMovesReachElDorado && canFinish(state, pending.owner));
  });
}

// True when El Dorado can still be reached from the start with a treasure on `extra` and on every treasure space.
// A piece that stops next to a face-down valley tile turns it face up with the owl next to the piece (D 4.3). The
// English rules reveal it for the current player's own piece only, the Polish rules after any move. In a copy made
// by `blind` the tile is unknown and stays face down, so a plan never counts on what it will show.
function revealValleys(state: State, index: number, cell: string): void {
  if (index !== state.current && !state.config.rulings.polishDragons) return;
  const near = state.map.adjacent[cell];
  state.valleys.forEach((valley, at) => {
    if (valley.rot !== null || valley.tile === "") return;
    if (!valleyCells(valley).some((other) => near.includes(other))) return;
    const options = owlTurns(valley, cell);
    if (options.length === 1) turnValley(state, index, at, options[0]);
    else
      state.turn.pending.push({
        kind: "valley",
        player: index,
        valley: at,
        at: cell,
        options: options,
      });
  });
}

function routeOpen(state: State, extra: string): boolean {
  const map = state.map;
  const seen = new Set<string>(map.starts);
  const queue = map.starts.slice();
  while (queue.length > 0) {
    const cell = queue.pop() as string;
    if (map.hexes[cell].finish) return true;
    for (const next of [...map.adjacent[cell], ...(map.tunnels[cell] ?? [])]) {
      if (seen.has(next) || next === extra || state.treasures[next] !== undefined) continue;
      if (map.hexes[next].terrain === "mountain") continue;
      seen.add(next);
      queue.push(next);
    }
  }

  return false;
}

// A card pays a shrine when it has the shrine's colour. White cards stand for green, blue or yellow (M 4.5).
function sacrificeable(id: string, color: string): boolean {
  return colorsOf(id).includes(color);
}

// Pieces that may sacrifice now: the one that just stopped on a shrine, or any piece on a shrine under the Polish reading.
function shrinePieces(state: State, index: number): number[] {
  const pieces = state.players[index].pieces;
  if (!state.config.rulings.sacrificeAnyTime)
    return state.turn.shrine === null ? [] : [state.turn.shrine];

  return pieces.flatMap((piece, at) =>
    piece.hex !== null && state.map.hexes[piece.hex].shrine ? [at] : [],
  );
}

// Fisher-Yates shuffle driven by the game's own random state, so a seed replays the same game.
function shuffle<T>(state: State, list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    state.seed = (state.seed + 0x6d2b79f5) >>> 0;
    let t = state.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const j = Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }

  return list;
}

// True when the skull rule limits this player's actions right now. It does not once a piece is already stuck on a
// skull space, so the game can go on.
function skullRule(state: State, index: number): boolean {
  if (!state.map.skulls || index !== state.current) return false;

  return !onSkull(state, index) || canEscape(state, index);
}

// True when the action leaves no piece of the player stranded on a skull space (M 4.1). Cave tokens the action
// would find and cards it would draw do not count as a way off.
function skullSafe(state: State, index: number, action: Action): boolean {
  if (action.t === "end") return !onSkull(state, index);
  const near = state.players[index].pieces.some(
    (piece) => piece.hex !== null && touchesSkull(state, piece.hex),
  );
  const target =
    "to" in action
      ? action.to
      : action.t === "treasure"
        ? action.cell
        : action.t === "play"
          ? action.target
          : undefined;
  const risky =
    target !== undefined && state.map.hexes[target] !== undefined && touchesSkull(state, target);
  if (!near && !risky) return true;
  const next = blind(state, index);
  applyAction(next, action, true);
  if (next.over || actor(next) !== index) return true;

  return canEscape(next, index);
}

function sourceFlags(source: Source): { boost?: boolean; copy?: string } {
  return {
    ...(source.boost ? { boost: true } : {}),
    ...(source.copy ? { copy: source.copy } : {}),
  };
}

// Symbols and power a source gives: the card or token itself, a boosted familiar, or the Muisca card a token plays.
function sourceValue(source: Source): { symbols: Sym[]; power: number } {
  if (source.copy) return playable(source.copy);
  const value = playable(source.id);

  return {
    symbols: value.symbols,
    power: source.boost ? (CARDS[source.id].boost ?? 0) : value.power,
  };
}

// Takes a card from hand or the expedition board, or a cave token, and uses it for its effect. Items, boosted
// familiars and tokens leave the game (R 5, 8.3; H 2.2). Returns the power of the card or token.
function spend(
  state: State,
  player: Player,
  id: string,
  boost: boolean = false,
  copy?: string,
): number {
  const turn = state.turn;
  if (id === "treasure") {
    state.removed.push(player.treasures.pop() as string);
    turn.lastItem = null;

    return 0;
  }
  if (isToken(id)) {
    useToken(state, player, id);
    if (id !== "t_keep") turn.lastItem = null;

    return copy ? CARDS[copy].power : TOKENS[id].power;
  }

  const def = CARDS[id];
  takeFrom(player.hand.includes(id) ? player.hand : player.stored, id);
  turn.anySymbol = false;
  turn.keepToken = false;
  if (def.item || boost) {
    state.removed.push(id);
    turn.lastItem = id;
  } else {
    player.played.push(id);
    turn.lastItem = null;
  }

  return boost ? (def.boost ?? def.power) : def.power;
}

function stepTo(state: State, index: number, to: string): void {
  const active = state.turn.active as ActiveMove;
  active.left -= active.sym === "free" ? 1 : state.map.hexes[to].cost;
  const player = state.players[index];
  note(state, `${player.name} moves to ${spaceName(state, to)} with ${nameOf(active.id)}`);
  const halted = movePiece(state, index, active.piece, to);
  if (
    halted ||
    player.pieces[active.piece].hex === null ||
    activeActions(state, index, active).length === 1
  ) {
    completeMovement(state, index, active.piece);
  }
}

// A swamp space takes one card or token of exactly its power, any symbol (M 4.4). Returns the symbol used, or null.
function swampSymbol(player: Player, source: Source, cost: number): Sym | null {
  const value = sourceValue(source);
  if (value.power !== cost) return null;

  return value.symbols.find((sym) => !lethargic(player, sym)) ?? null;
}

function takeFrom(list: string[], id: string): void {
  const at = list.indexOf(id);
  if (at < 0) throw new Error(`${nameOf(id)} is not available`);
  list.splice(at, 1);
}

// Takes the top cave token of the supply. When the supply is empty the used tokens are shuffled into a new one (H 3.1).
function takeSupply(state: State, player: Player): void {
  const heroes = state.heroes;
  if (!heroes) return;
  if (heroes.supply.length === 0) {
    heroes.supply = shuffle(state, state.usedTokens);
    state.usedTokens = [];
  }
  const token = heroes.supply.pop();
  if (!token) return;
  player.tokens.push(token);
  note(state, `${player.name} takes ${nameOf(token)} from the supply`);
}

// A space in words: its terrain and the number it shows, or what stands on it.
function spaceName(state: State, cell: string): string {
  const hex = state.map.hexes[cell];
  if (hex.finish) return "El Dorado";
  if (hex.tavern) return "the hero tavern";
  if (hex.shrine) return `the ${hex.shrine} shrine`;
  if (hex.cave) return "a cave";
  if (hex.mist) return "a face-down valley tile";
  if (hex.terrain === "mountain") return "a mountain";
  if (hex.terrain === "demon") return hex.tunnel ? "a tunnel space" : "a demon space";
  if (hex.terrain === "start") return "a start space";

  return spaceLabel(hex);
}

// A plain space by its terrain and cost, as "village 2", or "a mountain".
function spaceLabel(hex: Hex): string {
  if (hex.terrain === "mountain") return "a mountain";

  return `${hex.terrain === "basecamp" ? "base camp" : hex.terrain} ${hex.cost}`;
}

// The player takes the treasure on `cell` and the piece moves onto that space (D 4.2). The fourth treasure qualifies
// for the win like reaching El Dorado.
function takeTreasure(state: State, index: number, pieceIndex: number, cell: string): void {
  const player = state.players[index];
  const id = state.treasures[cell];
  delete state.treasures[cell];
  player.treasures.push(id);
  player.lifted += 1;
  note(state, `${player.name} lifts a treasure (${TREASURES[id].text}) and moves onto its space`);
  movePiece(state, index, pieceIndex, cell);
  state.turn.moved = false;
  completeMovement(state, index, pieceIndex);
  state.turn.lift = null;
  if (treasureCount(state, player) >= TREASURE_GOAL) qualify(state, index);
}

// Treasures that count towards the four needed to win: those still held, or every one lifted when used treasures count.
function treasureCount(state: State, player: Player): number {
  return state.config.rulings.spentTreasuresCount ? player.lifted : player.treasures.length;
}

// True when these cards meet a treasure's cost. A white joker counts as green, blue or yellow, and a Treasure Key
// token as a card of any colour with power 2.
export function treasurePaid(id: string, cards: string[]): boolean {
  const def = TREASURES[id];
  if (def.any !== undefined) return cards.length >= def.any;
  if (def.sym !== undefined) {
    const sym = def.sym;
    const total = cards.reduce((sum, card) => {
      if (isToken(card)) return sum + 2;

      return sum + (CARDS[card].symbols.includes(sym) ? CARDS[card].power : 0);
    }, 0);

    return total >= (def.power ?? 0);
  }
  const wanted = def.colors ?? [];
  const fits = (card: string, color: string): boolean =>
    isToken(card) || colorsOf(card).includes(color);
  const match = (left: string[], at: number): boolean =>
    at === wanted.length ||
    left.some(
      (card, index) =>
        fits(card, wanted[at]) &&
        match(
          left.filter((_, other) => other !== index),
          at + 1,
        ),
    );

  return cards.length >= wanted.length && match(cards, 0);
}

// Every smallest set of hand cards (and Treasure Key tokens) that pays for a treasure (D 3.3, 3.4). A Lethargy
// curse closes a cost in its symbol (H 2.5).
function treasurePayments(player: Player, id: string): string[][] {
  const sym = TREASURES[id].sym;
  if (sym !== undefined && lethargic(player, sym)) return [];
  const pool = [
    ...player.hand.filter((card) => !blocked(player, card)),
    ...player.tokens.filter((token) => token === "t_treasure2" && !blocked(player, token)),
  ];
  const out: string[][] = [];
  for (let size = 1; size <= Math.min(5, pool.length); size++) {
    for (const cards of combos(pool, size)) {
      if (!treasurePaid(id, cards)) continue;
      const lean = cards.every(
        (_, at) =>
          !treasurePaid(
            id,
            cards.filter((__, other) => other !== at),
          ),
      );
      if (lean) out.push(cards);
    }
  }

  return out;
}

// Treasure spaces a piece on `cell` could lift from: not behind a standing blockade, and neither space in a
// dragon's vicinity, because lifting moves the piece onto the treasure's space (D 4.1, 4.2).
function treasuresNear(state: State, cell: string): string[] {
  const zone = dragonZone(state);
  if (zone.has(cell)) return [];

  return state.map.adjacent[cell].filter(
    (other) =>
      state.treasures[other] !== undefined && !zone.has(other) && linked(state, cell, other),
  );
}

// True when stopping on `cell` puts the piece on a skull space, also when a current would carry it onto one.
function touchesSkull(state: State, cell: string): boolean {
  const hex = state.map.hexes[cell];
  if (hex.skull) return true;
  const to = downstream(state.map, cell);

  return to !== null && state.map.hexes[to].skull === true;
}

// Uses up a cave token, unless Dr. Ian Magellan lets the player keep this one (H 2.3).
function turnValley(state: State, index: number, at: number, rot: number): void {
  const valley = state.valleys[at];
  valley.rot = rot;
  state.map = layValleys(state.map, [valley]);
  note(state, `${state.players[index].name} reveals a valley tile`);
}

function useToken(state: State, player: Player, id: string): void {
  if (state.turn.keepToken) {
    state.turn.keepToken = false;

    return;
  }
  takeFrom(player.tokens, id);
  state.usedTokens.push(id);
}

// Wakes the dormant dragons a piece on `cell` disturbs (D 4.1). English: stopping on the dragon's tile, or moving
// next to it. Polish: entering its tile. `stopped` is false while the piece is still moving. Returns true when
// the piece moved next to a dragon and must stop there.
function wakeDragons(state: State, cell: string, stopped: boolean): boolean {
  const polish = state.config.rulings.polishDragons;
  const tile = state.map.hexes[cell].piece;
  let halted = false;
  for (const dragon of state.dragons) {
    if (dragon.awake) continue;
    const sameTile = tile >= 0 && state.map.hexes[dragon.hex].piece === tile;
    const next = state.map.adjacent[cell].includes(dragon.hex) && linked(state, cell, dragon.hex);
    if (polish ? sameTile : (stopped && sameTile) || next) {
      dragon.awake = true;
      note(state, `The ${dragon.color} dragon wakes`);
      halted ||= !polish && next;
    }
  }

  return halted;
}

// Polish rulebook: a dragon also wakes when a removed blockade leaves the player's piece next to it (D 4.1).
function wakeNeighbours(state: State, index: number): void {
  for (const piece of state.players[index].pieces) {
    if (piece.hex === null) continue;
    for (const dragon of state.dragons) {
      const next =
        state.map.adjacent[piece.hex].includes(dragon.hex) && linked(state, piece.hex, dragon.hex);
      if (dragon.awake || !next) continue;
      dragon.awake = true;
      note(state, `The ${dragon.color} dragon wakes`);
    }
  }
}

// The words of `describe`, in lower case.
function wording(state: State, action: Action): string {
  switch (action.t) {
    case "move":
      return `${nameOf(action.copy ?? action.id)}${action.copy ? ` (through ${nameOf(action.id)})` : ""}${action.boost ? " (boosted, then removed)" : ""} as ${action.sym} to ${spaceName(state, action.to)}`;
    case "step":
      return `continue to ${spaceName(state, action.to)}`;
    case "stop":
      return "stop moving";
    case "cards":
      return `pay ${action.cards.map(nameOf).join(", ")} to enter ${spaceName(state, action.to)}`;
    case "native":
      return `${nameOf(action.id)} to ${spaceName(state, action.to)}`;
    case "demon":
      return `enter ${spaceName(state, action.to)} and draw ${plural(demonCount(state.map.hexes[action.to]), "curse")}`;
    case "blockade": {
      const blockade = state.blockades[action.spot];
      const source = action.native ?? action.id ?? state.turn.active?.id;
      const how = action.cards
        ? action.cards.map(nameOf).join(", ")
        : source
          ? nameOf(source)
          : plural(blockade?.cost ?? 1, "curse");

      return `remove blockade ${blockade?.number ?? ""} with ${how}${action.boost ? " (boosted, then removed)" : ""}`;
    }
    case "play": {
      const banish =
        action.id === "t_banisher"
          ? ` onto ${state.players[Number(action.target)]?.name}'s discard pile`
          : null;
      const extra =
        banish ??
        (action.target
          ? aim(state, action.target)
          : action.cards
            ? ` on ${action.cards.map(nameOf).join(", ")}`
            : "");

      return `play ${nameOf(action.id)}${extra}${action.piece === undefined ? "" : ` with piece ${action.piece + 1}`}`;
    }
    case "buy":
      return `buy ${nameOf(action.target)} with ${action.pay.map((pay) => nameOf(pay.id) + (pay.half ? " (½)" : pay.boost ? " (boosted)" : "")).join(", ")}`;
    case "choose":
      return action.cards.length > 0
        ? `remove ${action.cards.map(nameOf).join(", ")}`
        : "remove nothing";
    case "pick":
      return describePick(state, action.option);
    case "lift":
      return `lift ${CURSES[action.curse].name} with ${action.cards.map(nameOf).join(", ")}`;
    case "dragon":
      return `${nameOf(action.id)}: move the ${action.color} dragon to ${spaceName(state, action.to)}`;
    case "treasure":
      return `lift the treasure on ${spaceName(state, action.cell)} with ${action.cards.map(nameOf).join(", ")}`;
    case "store":
      return `store ${nameOf(action.id)} on your expedition board`;
    case "sacrifice":
      return `sacrifice ${nameOf(action.id)} at the shrine`;
    case "end":
      return action.discard.length > 0
        ? `end turn, discard ${action.discard.map(nameOf).join(", ")}`
        : "end turn";
  }
}
