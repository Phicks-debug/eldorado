// Card and cave token definitions. Every value is sourced in research/base-rules.md sections 2, 3 and 8.

export const BOARD_START = [
  "scout",
  "trailblazer",
  "jack",
  "photographer",
  "treasure_chest",
  "transmitter",
];
export const SYMBOLS: readonly Sym[] = ["machete", "coin", "paddle"];
export const TERRAIN_SYMBOL: Record<string, Sym> = {
  jungle: "machete",
  village: "coin",
  water: "paddle",
};

// The card colour each power symbol stands for.
const SYMBOL_COLOR: Record<Sym, string> = { machete: "green", coin: "yellow", paddle: "blue" };

export type CardColor = "green" | "blue" | "yellow" | "white" | "purple" | "demon";
export type CardKind = "starter" | "market" | "familiar" | "hero" | "demon" | "muisca";
export type Sym = "machete" | "coin" | "paddle";

export interface CardDef {
  id: string;
  name: string;
  set: "base" | "heroes" | "muisca" | "dragons" | "treasures";
  color: CardColor;
  symbols: Sym[];
  power: number;
  cost: number;
  item: boolean;
  starter: boolean;
  copies: number;
  text: string;
  kind: CardKind;
  // Familiars only: the power used when the card is played for its special ability and then removed from the game.
  boost?: number;
}

export interface CurseDef {
  id: string;
  name: string;
  // Red-border curses act at once and are lifted. Black-border curses stay until the player lifts them.
  red: boolean;
  copies: number;
  symbol?: Sym;
  amount?: number;
  text: string;
}

// A move that ignores space requirements, like the Native (research/heroes-hexes.md 2.1, 2.3, 2.6).
export interface FreeMove {
  steps: number;
  // May enter an empty mountain (one without cave tokens).
  mountain: boolean;
  // May enter an occupied space.
  occupied: boolean;
  // Only spaces with a single symbol.
  single: boolean;
  // Geologist: only a demon space or an empty mountain.
  geologist: boolean;
  blockades: "any" | "single" | "none";
  // Shaman: draw a curse after the move.
  curseAfter: boolean;
  // May move into, inside or out of a dragon's vicinity (research/dragons.md 3.1, 3.4).
  dragons: boolean;
  // Only moves that start or end in a dragon's vicinity.
  vicinity: boolean;
  // Only onto spaces of a face-up valley tile (research/dragons.md 3.4).
  valley: boolean;
}

// A treasure token of Dragons, Treasures & Mysteries. The cost is paid with cards from hand, which leave the game
// (research/dragons.md 3.3): `colors` asks one card per listed colour, `any` a number of cards, `sym` and `power`
// a total power in one symbol.
export interface TreasureDef {
  id: string;
  text: string;
  colors?: CardColor[];
  any?: number;
  sym?: Sym;
  power?: number;
}

export interface TokenDef {
  id: string;
  name: string;
  set: "base" | "heroes" | "muisca" | "dragons" | "treasures" | "mysteries";
  symbols: Sym[];
  power: number;
  copies: number;
  text: string;
}

const ALL: Sym[] = ["machete", "coin", "paddle"];

export const CARDS: Record<string, CardDef> = index([
  card("explorer", "Explorer", "green", ["machete"], 1, 0, false, 0, ""),
  card("traveler", "Traveler", "yellow", ["coin"], 1, 0, false, 0, ""),
  card("sailor", "Sailor", "blue", ["paddle"], 1, 0, false, 0, ""),
  card("scout", "Scout", "green", ["machete"], 2, 1, false, 3, ""),
  card("trailblazer", "Trailblazer", "green", ["machete"], 3, 3, false, 3, ""),
  card("pioneer", "Pioneer", "green", ["machete"], 5, 5, false, 3, ""),
  card("giant_machete", "Giant Machete", "green", ["machete"], 6, 3, true, 3, ""),
  card("captain", "Captain", "blue", ["paddle"], 3, 2, false, 3, ""),
  card("photographer", "Photographer", "yellow", ["coin"], 2, 2, false, 3, ""),
  card("journalist", "Journalist", "yellow", ["coin"], 3, 3, false, 3, ""),
  card("treasure_chest", "Treasure Chest", "yellow", ["coin"], 4, 3, true, 3, ""),
  card("millionaire", "Millionaire", "yellow", ["coin"], 4, 5, false, 3, ""),
  card("jack", "Jack-of-all-Trades", "white", ALL, 1, 2, false, 3, ""),
  card("adventurer", "Adventurer", "white", ALL, 2, 4, false, 3, ""),
  card("prop_plane", "Prop Plane", "white", ALL, 4, 4, true, 3, ""),
  card(
    "transmitter",
    "Transmitter",
    "purple",
    [],
    0,
    4,
    true,
    3,
    "Choose any one card from the market (off board cards are allowed) and place it on your discard pile.",
  ),
  card(
    "cartographer",
    "Cartographer",
    "purple",
    [],
    0,
    4,
    false,
    3,
    "Draw 2 cards from your draw pile.",
  ),
  card("compass", "Compass", "purple", [], 0, 2, true, 3, "Draw 3 cards from your draw pile."),
  card(
    "scientist",
    "Scientist",
    "purple",
    [],
    0,
    4,
    false,
    3,
    "Draw 1 card from your draw pile. Then choose up to 1 card in your hand and remove it from the game.",
  ),
  card(
    "travel_log",
    "Travel Log",
    "purple",
    [],
    0,
    3,
    true,
    3,
    "Draw 2 cards from your draw pile. Then choose up to 2 cards in your hand and remove them from the game.",
  ),
  card(
    "native",
    "Native",
    "purple",
    [],
    0,
    5,
    false,
    3,
    "Move your playing piece onto an adjacent space.",
  ),
  heroesCard(
    "cave_explorer",
    "Cave Explorer",
    "market",
    "purple",
    [],
    0,
    3,
    "Take a cave token from the supply.",
  ),
  heroesCard(
    "geologist",
    "Geologist",
    "market",
    "purple",
    [],
    0,
    3,
    "Move your piece onto an adjacent demon space or an empty mountain.",
  ),
  heroesCard(
    "shaman",
    "Shaman",
    "market",
    "purple",
    [],
    0,
    4,
    "Move your piece up to 2x onto an adjacent space. Then draw a curse.",
  ),
  heroesCard("canoer", "Scout (Canoer)", "market", "green", ["machete", "paddle"], 3, 4, ""),
  heroesCard(
    "polly",
    "Polly",
    "familiar",
    "yellow",
    ["coin"],
    1,
    0,
    "Familiar. Play as 3 instead, then remove it from the game.",
    { boost: 3 },
  ),
  heroesCard(
    "leeroy",
    "Leeroy",
    "familiar",
    "green",
    ["machete"],
    2,
    0,
    "Familiar. Play as 4 instead, then remove it from the game.",
    { boost: 4 },
  ),
  heroesCard(
    "luna",
    "Luna",
    "familiar",
    "green",
    ["machete", "paddle"],
    1,
    0,
    "Familiar. Play as 3 instead, then remove it from the game.",
    { boost: 3 },
  ),
  heroesCard(
    "frank",
    "Frank",
    "familiar",
    "white",
    ALL,
    1,
    0,
    "Familiar. Play as 2 instead, then remove it from the game.",
    { boost: 2 },
  ),
  heroesCard("amelia", "Amelia Lockheart", "hero", "white", ALL, 3, 0, ""),
  heroesCard("christopher", "Christopher Dundee", "hero", "white", ["machete", "paddle"], 4, 0, ""),
  heroesCard("scrooge", "Scrooge Bly", "hero", "yellow", ["coin"], 6, 0, ""),
  heroesCard(
    "mary",
    "Mary Ripley",
    "hero",
    "green",
    ["machete"],
    6,
    0,
    "Before moving with this card, remove any number of demon cards from your hand.",
  ),
  heroesCard(
    "magellan",
    "Dr. Ian Magellan",
    "hero",
    "purple",
    [],
    0,
    0,
    "Take a cave token from the supply. Then choose any of your cave tokens and use it without removing it.",
  ),
  heroesCard(
    "henry",
    "Sir Henry Threepwood",
    "hero",
    "purple",
    [],
    0,
    0,
    "Take any card from the market board and place it on your draw pile.",
  ),
  heroesCard(
    "nathan",
    "Nathan Cook",
    "hero",
    "purple",
    [],
    0,
    0,
    "Move your piece up to 3x onto an adjacent space with a single symbol (incl. demon spaces).",
  ),
  heroesCard(
    "gertrude",
    "Gertrude Everdeen",
    "hero",
    "purple",
    [],
    0,
    0,
    "Move your piece up to 6x onto an adjacent space, even if its occupied or an empty mountain.",
    { item: true },
  ),
  heroesCard(
    "isabella",
    "Isabella Jones",
    "hero",
    "purple",
    [],
    0,
    0,
    "Move your playing piece onto an adjacent space, even if it's occupied or an empty mountain.",
  ),
  heroesCard(
    "lara",
    "Lara O'Malley",
    "hero",
    "purple",
    [],
    0,
    0,
    "Move each opposing piece onto an adjacent space. Ignore any space requirements.",
  ),
  heroesCard(
    "demon",
    "Demon",
    "demon",
    "demon",
    [],
    0,
    0,
    "No function. Takes up space in your hand.",
  ),
  muiscaCard("sugamu", "Sugamu", "yellow", ["coin"], 2, 3),
  muiscaCard("tanduma", "Tanduma", "yellow", ["coin"], 3, 4),
  muiscaCard("motavita", "Motavita", "blue", ["paddle"], 2, 3),
  muiscaCard("tesquesu", "Tesquesu", "blue", ["paddle"], 3, 4),
  muiscaCard("nompani", "Nompani", "green", ["machete"], 3, 4),
  muiscaCard("hanzahu", "Hanzahu", "green", ["machete"], 4, 5),
  muiscaCard("quesusa", "Quesusa", "white", ALL, 2, 5),
  muiscaCard("nemequene", "Nemequene", "white", ALL, 1, 3),
  {
    ...card(
      "flare_gun",
      "Flare Gun",
      "purple",
      [],
      0,
      2,
      true,
      3,
      "Place an awake dragon onto any empty space of the terrain tile or strip it stands on.",
    ),
    set: "dragons",
  },
  {
    ...card(
      "guide",
      "Guide",
      "purple",
      [],
      0,
      3,
      false,
      3,
      "Move your piece onto an adjacent empty space with a single symbol. Allowed into, inside or out of a dragon's vicinity.",
    ),
    set: "dragons",
  },
  {
    ...card(
      "dragon_whisperer",
      "Dragon Whisperer",
      "purple",
      [],
      0,
      5,
      false,
      3,
      "Move a dragon, then draw 1 card.",
    ),
    set: "dragons",
  },
  {
    ...card(
      "metal_detector",
      "Metal Detector",
      "purple",
      [],
      0,
      4,
      true,
      3,
      "Lift a treasure next to your piece without paying its cards.",
    ),
    set: "treasures",
  },
]);

// The twelve treasure tokens (research/dragons.md 3.3, costs from the Polish rulebook).
export const TREASURES: Record<string, TreasureDef> = index([
  { id: "tr1", text: "2 blue cards", colors: ["blue", "blue"] },
  { id: "tr2", text: "2 purple cards", colors: ["purple", "purple"] },
  { id: "tr3", text: "3 green cards", colors: ["green", "green", "green"] },
  { id: "tr4", text: "3 yellow cards", colors: ["yellow", "yellow", "yellow"] },
  { id: "tr5", text: "1 green, 1 yellow and 1 blue card", colors: ["green", "yellow", "blue"] },
  { id: "tr6", text: "4 cards of any kind", any: 4 },
  { id: "tr7", text: "cards with 4 coins in total", sym: "coin", power: 4 },
  { id: "tr8", text: "cards with 5 coins in total", sym: "coin", power: 5 },
  { id: "tr9", text: "cards with 4 machetes in total", sym: "machete", power: 4 },
  { id: "tr10", text: "cards with 5 machetes in total", sym: "machete", power: 5 },
  { id: "tr11", text: "cards with 3 paddles in total", sym: "paddle", power: 3 },
  { id: "tr12", text: "cards with 4 paddles in total", sym: "paddle", power: 4 },
]);

export const CURSES: Record<string, CurseDef> = index([
  curse(
    "torment",
    "Torment",
    true,
    6,
    "Immediately draw a demon card and put it on your discard pile.",
  ),
  curse(
    "paralysis",
    "Paralysis",
    true,
    3,
    "In turn order, each other player may immediately move all their pieces onto an adjacent unoccupied space.",
  ),
  curse(
    "voodoo",
    "Voodoo",
    true,
    3,
    "The player to your left immediately moves your just moved piece 2 times to an adjacent unoccupied space.",
  ),
  curse(
    "misfortune",
    "Misfortune",
    false,
    2,
    "You cannot play any card. To lift this curse, discard 2 cards.",
  ),
  curse(
    "cave_fever",
    "Cave fever",
    false,
    2,
    "You cannot play cave tokens. To lift this curse, put a cave token back into the box, unused.",
  ),
  curse(
    "misery",
    "Misery",
    false,
    1,
    "You cannot play purple cards. To lift this curse, discard any purple card without using it.",
  ),
  curse(
    "lethargy_machete",
    "Lethargy (machete)",
    false,
    1,
    "You cannot use machetes. To lift this curse, discard machete power 2.",
    "machete",
    2,
  ),
  curse(
    "lethargy_paddle",
    "Lethargy (paddle)",
    false,
    1,
    "You cannot use paddles. To lift this curse, discard paddle power 1.",
    "paddle",
    1,
  ),
  curse(
    "lethargy_coin",
    "Lethargy (coin)",
    false,
    1,
    "You cannot use coins. To lift this curse, discard coin power 2.",
    "coin",
    2,
  ),
]);

export const FREE_MOVES: Record<string, FreeMove> = {
  native: free(1, {}),
  t_native: free(1, {}),
  geologist: free(1, { geologist: true, mountain: true, blockades: "none" }),
  t_geologist: free(1, { geologist: true, mountain: true, blockades: "none" }),
  shaman: free(2, { curseAfter: true }),
  nathan: free(3, { single: true, blockades: "single" }),
  gertrude: free(6, { mountain: true, occupied: true }),
  isabella: free(1, { mountain: true, occupied: true }),
  guide: free(1, { single: true, dragons: true, blockades: "none" }),
  t_vicinity: free(1, { dragons: true, vicinity: true, blockades: "none" }),
  t_valley: free(2, { valley: true, blockades: "none" }),
  treasure: free(2, {}),
};

export const STARTING_DECK = [
  "sailor",
  "explorer",
  "explorer",
  "explorer",
  "traveler",
  "traveler",
  "traveler",
  "traveler",
];

export const TOKENS: Record<string, TokenDef> = index([
  token(
    "t_machete1",
    "Machete 1",
    ["machete"],
    1,
    2,
    "Play like a card to move onto jungle spaces.",
  ),
  token(
    "t_machete2",
    "Machete 2",
    ["machete"],
    2,
    3,
    "Play like a card to move onto jungle spaces.",
  ),
  token(
    "t_machete3",
    "Machete 3",
    ["machete"],
    3,
    2,
    "Play like a card to move onto jungle spaces.",
  ),
  token(
    "t_coin1",
    "Coin 1",
    ["coin"],
    1,
    2,
    "Play like a card to move onto village spaces, or use it to buy a card.",
  ),
  token(
    "t_coin2",
    "Coin 2",
    ["coin"],
    2,
    3,
    "Play like a card to move onto village spaces, or use it to buy a card.",
  ),
  token("t_paddle1", "Paddle 1", ["paddle"], 1, 2, "Play like a card to move onto river spaces."),
  token("t_paddle2", "Paddle 2", ["paddle"], 2, 3, "Play like a card to move onto river spaces."),
  token("t_draw", "Draw 1", [], 0, 4, "Draw an additional card from your draw pile."),
  token("t_remove", "Remove 1", [], 0, 4, "Remove any card in your hand from the game."),
  token(
    "t_replace",
    "Replace hand",
    [],
    0,
    3,
    "Place up to 4 cards from your hand above your board, then draw that many cards.",
  ),
  token(
    "t_keep",
    "Keep item",
    [],
    0,
    2,
    "Play immediately after using an item card. The item goes to your discard pile instead of out of the game.",
  ),
  token(
    "t_pass",
    "Pass occupied",
    [],
    0,
    2,
    "For the rest of your turn you may move onto or past occupied spaces.",
  ),
  token("t_native", "Native", [], 0, 2, "Move onto any adjacent space, ignoring its requirements."),
  token("t_symbol", "Change symbol", [], 0, 2, "Change the symbol of the next card you play."),
  {
    ...token(
      "t_banisher",
      "Demon Banisher",
      [],
      0,
      4,
      "Put a demon card from your hand on the discard pile of any one player of your choice.",
    ),
    set: "heroes",
  },
  {
    ...token(
      "t_protection",
      "Curse Protection",
      [],
      0,
      6,
      "Whenever you draw a curse, you may look at it and return it to the box together with this token.",
    ),
    set: "heroes",
  },
  {
    ...token(
      "t_geologist",
      "Geologist's Step",
      [],
      0,
      4,
      "Move your piece onto an adjacent demon space (without drawing a curse) or an adjacent empty mountain.",
    ),
    set: "heroes",
  },
  {
    ...token(
      "t_market",
      "Market Access",
      [],
      0,
      4,
      "Buy a card that is not yet on the market board. The rest of that pile stays where it is.",
    ),
    set: "heroes",
  },
  {
    ...token(
      "t_muisca_any",
      "Muisca (any board)",
      [],
      0,
      3,
      "Play any Muisca card from any player's expedition board. That card stays where it is.",
    ),
    set: "muisca",
  },
  {
    ...token(
      "t_muisca_own",
      "Muisca (own board)",
      [],
      0,
      3,
      "Play any Muisca card from your own expedition board. That card stays where it is.",
    ),
    set: "muisca",
  },
  {
    ...token(
      "t_vicinity",
      "Dragon Path",
      [],
      0,
      3,
      "Move onto any adjacent space ignoring its requirements, only into, inside or out of a dragon's vicinity.",
    ),
    set: "dragons",
  },
  {
    ...token("t_dragon", "Dragon Call", [], 0, 3, "Move a dragon."),
    set: "dragons",
  },
  {
    ...token("t_swap", "Treasure Swap", [], 0, 3, "Swap any two treasure tokens on the route."),
    set: "treasures",
  },
  {
    ...token(
      "t_treasure2",
      "Treasure Key",
      [],
      0,
      3,
      "When you lift a treasure, counts as a card of any colour with power 2.",
    ),
    set: "treasures",
  },
  {
    ...token(
      "t_valley",
      "Valley Path",
      [],
      0,
      3,
      "Move your piece up to two times onto an adjacent space of a valley tile, ignoring its requirements. Not onto an occupied space or a mountain.",
    ),
    set: "mysteries",
  },
]);

// True for the id of a cave token.
// The colours a card counts as for dragons, shrines and treasures: its frame, or one colour per symbol when it
// shows several (a white joker, or the green and blue Scout of Heroes & Hexes).
export function colorsOf(id: string): string[] {
  const def = CARDS[id];
  if (def.symbols.length > 1) return def.symbols.map((sym) => SYMBOL_COLOR[sym]);

  return def.color === "demon" ? [] : [def.color];
}

export function isToken(id: string): boolean {
  return id.startsWith("t_");
}

// Power and symbols of a card or cave token played for movement or coins.
export function playable(id: string): { symbols: Sym[]; power: number } {
  const def = isToken(id) ? TOKENS[id] : CARDS[id];
  if (!def) throw new Error(`unknown card or token ${id}`);

  return { symbols: def.symbols, power: def.power };
}

function card(
  id: string,
  name: string,
  color: CardColor,
  symbols: Sym[],
  power: number,
  cost: number,
  item: boolean,
  copies: number,
  text: string,
): CardDef {
  return {
    id: id,
    name: name,
    set: "base",
    color: color,
    symbols: symbols,
    power: power,
    cost: cost,
    item: item,
    starter: copies === 0,
    copies: copies,
    text: text,
    kind: copies === 0 ? "starter" : "market",
  };
}

function curse(
  id: string,
  name: string,
  red: boolean,
  copies: number,
  text: string,
  symbol?: Sym,
  amount?: number,
): CurseDef {
  return {
    id: id,
    name: name,
    red: red,
    copies: copies,
    symbol: symbol,
    amount: amount,
    text: text,
  };
}

function free(steps: number, options: Partial<FreeMove>): FreeMove {
  return {
    steps: steps,
    mountain: false,
    occupied: false,
    single: false,
    geologist: false,
    blockades: "any",
    curseAfter: false,
    dragons: false,
    vicinity: false,
    valley: false,
    ...options,
  };
}

// Heroes & Hexes card. Values are sourced in research/heroes-hexes.md section 2.
function heroesCard(
  id: string,
  name: string,
  kind: CardKind,
  color: CardColor,
  symbols: Sym[],
  power: number,
  cost: number,
  text: string,
  options: { item?: boolean; boost?: number } = {},
): CardDef {
  return {
    id: id,
    name: name,
    set: "heroes",
    color: color,
    symbols: symbols,
    power: power,
    cost: cost,
    item: options.item ?? false,
    starter: false,
    copies: kind === "market" ? 3 : kind === "demon" ? 15 : 1,
    text: text,
    kind: kind,
    boost: options.boost,
  };
}

function index<T extends { id: string }>(list: T[]): Record<string, T> {
  const out: Record<string, T> = {};
  for (const item of list) out[item.id] = item;

  return out;
}

// Dangers & Muisca tribe card. Values are sourced in research/muisca.md section 3.1. The colour follows the symbol.
function muiscaCard(
  id: string,
  name: string,
  color: CardColor,
  symbols: Sym[],
  power: number,
  cost: number,
): CardDef {
  return {
    id: id,
    name: name,
    set: "muisca",
    color: color,
    symbols: symbols,
    power: power,
    cost: cost,
    item: false,
    starter: false,
    copies: 1,
    text: "Muisca card. May be stored on your expedition board (at most 2) and played from there in a later turn.",
    kind: "muisca",
  };
}

function token(
  id: string,
  name: string,
  symbols: Sym[],
  power: number,
  copies: number,
  text: string,
): TokenDef {
  return {
    id: id,
    name: name,
    set: "base",
    symbols: symbols,
    power: power,
    copies: copies,
    text: text,
  };
}
