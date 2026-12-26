// The play screen: the board over a dock with the hand, the turn controls and the market. Bots take their turns
// here too.
import { STRATEGIES, chooseAction } from "../bot/bot.ts";
import { BOARD_START, CARDS, CURSES, TOKENS, TREASURES, isToken } from "../engine/cards.ts";
import {
  MAX_SEED,
  actor,
  applyAction,
  buyable,
  cheapestPayment,
  cloneState,
  copyOptions,
  createGame,
  describe,
  legalActions,
  plural,
} from "../engine/game.ts";
import type { Action, Payment, Player, Rulings, State } from "../engine/game.ts";
import { buildMap } from "../engine/map.ts";
import type { MapDef } from "../engine/map.ts";
import { loadState, saveState } from "../engine/serialize.ts";
import { gameMap } from "../mapgen/generate.ts";
import { call, esc } from "./api.ts";
import { boardHtml, hexTitle, renderBoard, terrainFill } from "./board.ts";
import {
  PLAYER_COLORS,
  actionButton,
  button,
  cardFace,
  confirmChoice,
  details,
  dot,
  hover,
  moduleNames,
  redraw,
  table,
  tr,
} from "./components.ts";
import type { Modules } from "./components.ts";
import { renderDeck } from "./deck.ts";
import { openNewGame } from "./main.ts";
import { saveSettings, settings } from "./settings.ts";

// Card and token names as the log writes them, mapped to their id. A card wins over a token of the same name.
const NAMED: Record<string, string> = Object.fromEntries(
  [...Object.entries(TOKENS), ...Object.entries(CARDS)].map(([id, def]) => [def.name, id]),
);
// A named card in a log line, with an optional half coin and count: "Explorer ½ ×2". Longest names first.
const NAMED_IN_LOG = new RegExp(
  `\\b(${Object.keys(NAMED)
    .toSorted((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})( ½)?( ×\\d+)?(?!\\w)`,
  "g",
);
const LOG_LINES = 40;
const UNDO_LIMIT = 60;
const UNDO_KEY = "eldorado.undo";
// Cards and tokens that are aimed with clicks on the board, and what to click.
const BOARD_PLAYS: Record<string, string> = {
  flare_gun: "Click a dragon, then a highlighted space to move it there.",
  dragon_whisperer: "Click a dragon, then a highlighted space to move it there.",
  t_dragon: "Click a dragon, then a highlighted space to move it there.",
  metal_detector: "Click a treasure next to your piece to lift it.",
  t_swap: "Click two treasures to swap them.",
};

export interface NewGameOptions extends Modules {
  map: MapDef;
  seats: (string | null)[];
  rulings: Rulings;
  seed: number;
}

// What the dock shows for the turn: one line of text, the buttons that fit the moment, and what End turn does.
interface Controls {
  hint: string;
  buttons: string[];
  canEnd: boolean;
  discards: number;
}

interface PlayState {
  game: State | null;
  id: string;
  // Indexes into the hand, then into the cards stored on the expedition board.
  cards: number[];
  tokens: number[];
  piece: number;
  // Play the selected familiar for its special ability.
  boost: boolean;
  // Colour of the dragon being moved, and whether the next move spends a treasure.
  dragon: string | null;
  treasure: boolean;
  // The stored Muisca card a selected Muisca cave token plays.
  copy: string | null;
  // The first treasure picked for the treasure swap token.
  swap: string | null;
  buy: { target: string; pay: Payment[] } | null;
  message: string;
  showAll: boolean;
  // The Deck view over the board, and the seat it shows (null: the player whose hand this screen shows).
  showDeck: boolean;
  deckSeat: number | null;
  timer: ReturnType<typeof setTimeout> | null;
  // Saved states the player can go back to, oldest first.
  undo: string[];
  // With several humans at one screen: the seat that asked to see its hand, or null.
  viewer: number | null;
  paused: boolean;
  // The last save did not reach the server.
  unsaved: boolean;
}

const play: PlayState = {
  game: null,
  id: "",
  cards: [],
  tokens: [],
  piece: 0,
  boost: false,
  dragon: null,
  treasure: false,
  copy: null,
  swap: null,
  buy: null,
  message: "",
  showAll: false,
  showDeck: false,
  deckSeat: null,
  timer: null,
  undo: [],
  viewer: null,
  paused: false,
  unsaved: false,
};
let root: HTMLElement;
// Counts the games shown, so a late answer of the server is told apart from the newest one.
let shown = 0;
// The newest state of each game still to be saved. One save is under way at a time, so the server gets them in order.
// A save that fails stays here and goes again with the next save. A newer save of the same game replaces it.
const unsent = new Map<string, { name: string; data: unknown }>();
let sending = false;
// The run of `sendSaves` in progress, or the last one.
let flight: Promise<void> = Promise.resolve();

// Drops the current selection. Bound to the Esc key.
export function clearSelection(): void {
  if (!play.game) return;
  resetSelection();
  play.message = "";
  render();
}

// Before its save is deleted: closes the game with this id if it is open, drops its waiting save and waits for
// the one on its way, so a late save cannot bring the game back.
export async function closeGame(id: string): Promise<void> {
  unsent.delete(id);
  if (play.id === id) {
    if (play.timer) clearTimeout(play.timer);
    play.game = null;
    play.id = "";
    play.undo = [];
    play.viewer = null;
    play.message = "";
    play.unsaved = false;
    render();
  }
  await flight;
  unsent.delete(id);
}

// The id of the open game, or "" when none is open.
export function currentGame(): string {
  return play.game ? play.id : "";
}

// Mounts the play screen into the page.
export function mountPlay(element: HTMLElement): void {
  root = element;
  root.addEventListener("click", onClick);
  root.addEventListener("mouseover", onAim);
  root.addEventListener("focusin", onAim);
  render();
}

// Loads a saved game by id and shows it. A save that cannot be read leaves the screen as it was, with a message.
export async function openGame(id: string): Promise<void> {
  if (play.timer) clearTimeout(play.timer);
  const ticket = (shown += 1);
  try {
    const saved = await call<{ data: unknown }>("GET", `/api/games/${id}`);
    if (ticket !== shown) return;
    play.game = loadState(JSON.stringify(saved.data));
    play.id = id;
    play.message = "";
    remember();
  } catch (error) {
    if (ticket !== shown) return;
    play.message = `That saved game could not be opened: ${error instanceof Error ? error.message : String(error)}`;
    render();
    scheduleBot();

    return;
  }
  play.undo = keptUndo();
  play.viewer = null;
  play.paused = false;
  play.unsaved = false;
  resetSelection();
  render();
  scheduleBot();
}

// Redraws the play screen, for example after a setting changed.
export function refreshPlay(): void {
  render();
  scheduleBot();
}

// Starts the open game again with the same map, seats, modules and readings. `reshuffle` changes the seed.
// A finished game keeps its save and the new one gets its own.
export function restartGame(reshuffle: boolean): void {
  const game = play.game;
  if (!game) return;
  if (game.over) play.id = crypto.randomUUID();
  play.game = createGame(buildMap(game.map.def), {
    ...game.config,
    seed: reshuffle ? (game.config.seed >= MAX_SEED ? 1 : game.config.seed + 1) : game.config.seed,
  });
  begin();
}

// Starts a new game and shows it.
export function startGame(options: NewGameOptions): void {
  play.game = createGame(gameMap(options.map, options.heroes), {
    players: options.seats.map((bot, seat) => ({
      name: bot === null ? `Player ${seat + 1}` : `${bot} ${seat + 1}`,
      bot: bot,
    })),
    caves: options.caves,
    seed: options.seed,
    rulings: options.rulings,
    log: true,
    heroes: options.heroes,
    muisca: options.muisca,
    dragons: options.dragons,
    treasures: options.treasures,
    mysteries: options.mysteries,
    valleysUp: options.valleysUp,
  });
  play.id = crypto.randomUUID();
  begin();
}

// Takes back the last action of the human player. Bound to the Undo button and Ctrl+Z.
export function undoMove(): void {
  const last = play.undo.pop();
  if (!last || !play.game) return;
  play.game = loadState(last);
  play.message = "";
  resetSelection();
  persist();
  render();
  scheduleBot();
}

// Applies an action of the human player. The state before it is kept for Undo.
function act(action: Action): void {
  const game = play.game as State;
  const before = saveState(game);
  try {
    applyAction(game, action);
    play.message = "";
    play.undo = [...play.undo, before].slice(-UNDO_LIMIT);
  } catch (error) {
    play.game = loadState(before);
    play.message = error instanceof Error ? error.message : String(error);
  }
  resetSelection();
  persist();
  render();
  scheduleBot();
}

// Shows a freshly created game from its first turn.
function begin(): void {
  shown += 1;
  play.undo = [];
  play.viewer = null;
  play.paused = false;
  play.unsaved = false;
  play.message = "";
  play.deckSeat = null;
  remember();
  resetSelection();
  persist();
  render();
  scheduleBot();
}

// What a hand card or token can do right now, in a few words. Empty while the screen takes no move.
function cardNote(game: State, legal: Action[], id: string): string {
  if (legal.length === 0) return "";
  const def = isToken(id) ? TOKENS[id] : CARDS[id];
  const reach = new Set(
    ofPiece(pieceMoves(legal)).flatMap((action) =>
      action.t === "move" && action.id === id && !action.boost ? [action.to] : [],
    ),
  ).size;
  const lethargy = game.players[actor(game)].curses.includes("lethargy_coin");
  const coins = def.symbols.includes("coin") && !game.turn.bought ? def.power : 0;
  const notes = [
    reach > 0 ? `${plural(reach, "space")} in reach` : "",
    coins > 0 ? `${coinText(lethargy ? 0.5 : coins)} to buy` : "",
  ].filter((note) => note !== "");
  if (notes.length > 0) return notes.join(", ");
  if (legal.some((action) => action.t === "play" && action.id === id)) return "play it";

  return def.symbols.length > 0 ? "nothing in reach" : "";
}

// The spaces an action names, for showing them on the board.
function cellsOf(game: State, action: Action): string[] {
  const named = action as { to?: string; cell?: string; option?: string; target?: string };
  const parts = [named.to, named.cell, named.option, ...(named.target ?? "").split(/[:|]/)];

  return parts.filter((part): part is string => part !== undefined && part in game.map.hexes);
}

// A log line with every card or token it names drawn as a small card in its colour. Returns HTML.
function chipLine(line: string): string {
  let html = "";
  let at = 0;
  for (const match of line.matchAll(NAMED_IN_LOG)) {
    const id = NAMED[match[1]];
    const def = isToken(id) ? TOKENS[id] : CARDS[id];
    const kind = isToken(id) ? "token" : `color-${CARDS[id].color}`;
    const power = def.symbols[0]
      ? `<span class="sym sym-${def.symbols[0]}">${def.power}</span>`
      : "";
    html += `${esc(line.slice(at, match.index))}<span class="chip ${kind}">${esc(match[1])}${match[2] ?? ""}${esc(match[3] ?? "")}${power}</span>`;
    at = match.index + match[0].length;
  }

  return html + esc(line.slice(at));
}

// A coin amount in words, with a half coin written as ½ like the Buy prompt.
function coinText(value: number): string {
  const whole = Math.floor(value);
  const amount = value === whole ? String(whole) : `${whole || ""}½`;

  return `${amount} ${value === 1 || value === 0.5 ? "coin" : "coins"}`;
}

function coinsOf(pay: Payment[]): number {
  let total = 0;
  for (const entry of pay) {
    if (entry.half) total += 0.5;
    else if (entry.copy) total += CARDS[entry.copy].power;
    else if (isToken(entry.id))
      total += TOKENS[entry.id].symbols.includes("coin") ? TOKENS[entry.id].power : 0;
    else total += entry.boost ? (CARDS[entry.id].boost ?? 0) : CARDS[entry.id].power;
  }

  return total;
}

// A deck as text: how many of each card, most numerous first.
function deckList(deck: string[]): string {
  const counts: Record<string, number> = {};
  for (const id of deck) counts[CARDS[id].name] = (counts[CARDS[id].name] ?? 0) + 1;

  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => `${count}× ${name}`)
    .join(", ");
}

// The piece the next move is for: the one a running move belongs to, else the selected one while it is still
// on the way, else the first piece that is.
function movingPiece(game: State): number {
  if (game.turn.active) return game.turn.active.piece;
  const pieces = game.players[actor(game)].pieces;
  const onTheWay = (index: number): boolean =>
    pieces[index] !== undefined && pieces[index].hex !== null && !pieces[index].finished;

  return onTheWay(play.piece)
    ? play.piece
    : Math.max(
        0,
        pieces.findIndex((_, index) => onTheWay(index)),
      );
}

// The actions that belong to the selected piece, or to no piece in particular.
function ofPiece<T extends Action>(pool: T[]): T[] {
  return pool.filter((action) => {
    const piece = (action as { piece?: number }).piece;

    return piece === undefined || piece === play.piece;
  });
}

// Cards a player can select: the hand, then the Muisca cards stored on the expedition board.
function held(player: Player): string[] {
  return [...player.hand, ...player.stored];
}

// Asks how to play a single-use card that can move the purple dragon to the same space two ways: as any purple card,
// or by its own action, which costs the card (D 3.1).
async function chooseDragonMove(moves: { action: Action; to: string }[]): Promise<void> {
  const first = moves[0].action;
  const name = first.t === "play" || first.t === "dragon" ? CARDS[first.id].name : "card";
  const answer = await confirmChoice(`Move the purple dragon there with the ${name}?`, [
    { value: "", label: "Back" },
    { value: "dragon", label: "As a purple card (to the discard pile)" },
    { value: "play", label: "By its action (leaves the game)" },
  ]);
  const move = moves.find((entry) => entry.action.t === answer);
  if (move) act(move.action);
}

// The hint while a dragon is picked, naming only the moves the selected card can make now (D 3.1, 4.1).
function dragonHint(game: State, legal: Action[], card: string | undefined): string {
  const moves = dragonMoves(game, legal);
  const far = card === "flare_gun" && moves.some((entry) => entry.action.t === "play");
  const near = !far || moves.some((entry) => entry.action.t === "dragon");
  const where = [
    far ? "on its terrain tile or strip" : "",
    near ? (far ? "next to it as a purple card" : "next to it") : "",
  ].filter((part) => part !== "");

  return `Moving the ${play.dragon} dragon: click a highlighted space ${where.join(", or ")}.`;
}

// Legal dragon moves for the selected card or token and the dragon picked on the board. Where a card's own dragon
// action reaches the same space as a plain purple card move, the action replaces it, unless the action costs the card.
function dragonMoves(game: State, legal: Action[]): { action: Action; to: string }[] {
  const player = game.players[actor(game)];
  const cards = play.cards.map((index) => held(player)[index]);
  const tokens = play.tokens.map((index) => player.tokens[index]);
  const picked = [...cards, ...tokens];
  const out: { action: Action; to: string }[] = [];
  if (picked.length !== 1 || play.dragon === null) return out;
  for (const action of legal) {
    if (action.t === "dragon" && action.id === picked[0] && action.color === play.dragon)
      out.push({ action: action, to: action.to });
    if (
      action.t === "play" &&
      action.id === picked[0] &&
      action.target?.startsWith(`${play.dragon}:`)
    )
      out.push({ action: action, to: action.target.slice(play.dragon.length + 1) });
  }
  if (CARDS[picked[0]]?.item) return out;

  return out.filter(
    (entry) =>
      entry.action.t !== "dragon" ||
      !out.some((other) => other.action.t === "play" && other.to === entry.to),
  );
}

// The seat whose hand is shown: the acting human, or the first human while bots play. With several humans at one
// screen it is the acting human once they asked to see their hand, and null at every other moment.
function humanSeat(game: State): number | null {
  const acting = actor(game);
  const humans = game.players.filter((player) => player.bot === null).length;
  if (humans > 1 && !game.over) return play.viewer === acting ? acting : null;
  if (game.players[acting].bot === null) return acting;
  const first = game.players.findIndex((player) => player.bot === null);

  return first < 0 ? acting : first;
}

// Pays a single-use coin card of a purchase as half a coin when the rest of the payment still reaches the price,
// so the card goes to the discard pile instead of leaving the game (R 6, 10).
function keepItems(pay: Payment[], price: number): void {
  const items = pay
    .filter((entry) => !entry.half && !entry.boost && !isToken(entry.id) && CARDS[entry.id].item)
    .toSorted((a, b) => CARDS[a.id].power - CARDS[b.id].power);
  for (const entry of items) {
    if (coinsOf(pay) - CARDS[entry.id].power + 0.5 >= price) entry.half = true;
  }
}

// The undo steps kept for a reload of the page, when they belong to the open game as it stands now.
function keptUndo(): string[] {
  try {
    const kept = JSON.parse(sessionStorage.getItem(UNDO_KEY) ?? "null") as {
      id: string;
      state: string;
      undo: string[];
    } | null;
    const same =
      kept !== null && kept.id === play.id && kept.state === saveState(play.game as State);

    return same ? kept.undo : [];
  } catch {
    return [];
  }
}

// The log lines of a player's most recent turn, without the name in front.
function lastTurn(log: string[], name: string): string[] {
  const prefix = `${name} `;
  let end = log.length - 1;
  while (end >= 0 && !log[end].startsWith(prefix)) end -= 1;
  let start = end;
  while (start > 0 && log[start - 1].startsWith(prefix)) start -= 1;

  return end < 0 ? [] : log.slice(start, end + 1).map((line) => line.slice(prefix.length));
}

// True when the acting player is a human who sees their hand: the only time the screen takes a move.
function myTurn(game: State): boolean {
  const seat = actor(game);

  return !game.over && game.players[seat].bot === null && humanSeat(game) === seat;
}

// Marks on the board the spaces of the All actions entry under the pointer or the keyboard focus.
function onAim(event: Event): void {
  const entry = (event.target as Element).closest("[data-cells]") as HTMLElement | null;
  for (const hex of root.querySelectorAll(".aim")) hex.classList.remove("aim");
  for (const cell of (entry?.dataset.cells ?? "").split(" ")) {
    if (cell) root.querySelector(`polygon[data-cell="${cell}"]`)?.classList.add("aim");
  }
}

function onBlockade(spot: number): void {
  const game = play.game as State;
  if (!myTurn(game)) return;
  const legal = legalActions(game).filter(
    (action) => action.t === "blockade" && action.spot === spot,
  ) as Extract<Action, { t: "blockade" }>[];
  const chosen = pickBySelection(game, legal);
  if (chosen) act(chosen);
  else {
    play.message = "Select the card or cards that can remove this blockade, then click it.";
    render();
  }
}

function onClick(event: Event): void {
  const target = (event.target as Element).closest("[data-do]") as HTMLElement | null;
  if (!target || !play.game) return;
  const game = play.game;
  const what = target.dataset.do as string;
  const value = target.dataset.value ?? "";

  if (what === "card" || what === "token") {
    if (!myTurn(game)) return;
    toggle(what === "card" ? play.cards : play.tokens, Number(value));
  } else if (what === "show") play.viewer = actor(game);
  else if (what === "act") {
    const action = JSON.parse(value) as Action;

    return action.t === "end" ? void endTurn(game, action.discard) : act(action);
  } else if (what === "again") return restartGame(true);
  else if (what === "new") return openNewGame(game.map.def.id);
  else if (what === "undo") return undoMove();
  else if (what === "allow-move") {
    game.config.rulings.moveAfterBuy = true;
    persist();
  } else if (what === "pause") {
    play.paused = !play.paused;
    scheduleBot();
  } else if (what === "copy") play.copy = play.copy === value ? null : value;
  else if (what === "all") play.showAll = !play.showAll;
  else if (what === "deck") play.showDeck = !play.showDeck;
  else if (what === "deck-seat") play.deckSeat = Number(value);
  else if (what === "boost") {
    play.boost = !play.boost;
    play.dragon = null;
  } else if (what === "treasure") {
    const on = !play.treasure;
    resetSelection();
    play.treasure = on;
  } else if (what === "buy-cancel") play.buy = null;
  else if (what === "buy-confirm" && play.buy)
    return act({ t: "buy", target: play.buy.target, pay: play.buy.pay });
  else if (what === "market") {
    if (myTurn(game)) onMarket(game, value);
  } else if (what === "end") {
    const hand = game.players[actor(game)].hand;

    return void endTurn(
      game,
      play.cards.filter((index) => index < hand.length).map((index) => hand[index]),
    );
  }
  play.message = what === "market" ? play.message : "";
  render();
}

// Ends the turn and discards the given hand cards. Asks first when the setting is on and cards would stay.
async function endTurn(game: State, discard: string[]): Promise<void> {
  const kept = game.players[actor(game)].hand.length - discard.length;
  if (settings.confirmEnd && kept > 0) {
    const answer = await confirmChoice(
      `End your turn and keep ${plural(kept, "card")} in hand? This cannot be undone.`,
      [
        { value: "", label: "Back" },
        { value: "end", label: "End turn" },
      ],
    );
    if (answer !== "end") return;
  }
  act({ t: "end", discard: discard });
}

function onHex(cell: string): void {
  const game = play.game as State;
  const seat = actor(game);
  if (!myTurn(game)) return;
  const waiting = game.turn.pending[0]?.kind;
  if (waiting === "shift" || waiting === "dragon") {
    if (legalActions(game).some((action) => action.t === "pick" && action.option === cell))
      act({ t: "pick", option: cell });

    return;
  }
  const was = play.dragon;
  if (play.dragon) {
    const moves = dragonMoves(game, legalActions(game)).filter((entry) => entry.to === cell);
    if (moves.length > 1) return void chooseDragonMove(moves);
    if (moves[0]) return act(moves[0].action);
    play.dragon = null;
  }
  const dragon = game.dragons.find((entry) => entry.hex === cell);
  // A second click on the picked dragon drops it.
  if (dragon && dragon.color === was) return render();
  if (dragon) {
    play.dragon = dragon.color;
    play.buy = null;
    play.treasure = false;
    play.message = "";
    if (dragonMoves(game, legalActions(game)).length === 0) {
      play.dragon = null;
      const picked = play.cards.length + play.tokens.length > 0;
      if (!dragon.awake) play.message = "This dragon is asleep. It wakes when a piece disturbs it.";
      else if (picked)
        play.message = `What you selected cannot move the ${dragon.color} dragon right now.`;
      else
        play.message = `Select a ${dragon.color} card (or a card or token that moves dragons), then click the dragon.`;
    }
    render();

    return;
  }
  if (game.treasures[cell] !== undefined) return onTreasure(game, cell);
  const legal = pieceMoves(legalActions(game)).filter((action) => action.to === cell);
  const selected = play.cards.length + play.tokens.length > 0;
  const chosen = pickBySelection(game, legal);
  const own = game.players[seat].pieces.findIndex((piece) => piece.hex === cell);
  if (own >= 0 && !(selected && chosen)) {
    play.piece = own;
    render();

    return;
  }
  if (chosen) act(chosen);
  else {
    const other = legal.length > ofPiece(legal).length;
    play.message = other
      ? "Your other piece reaches that space. Click that piece first."
      : legal.length > 0
        ? "Select the card or cards that pay for this space, then click it."
        : game.turn.bought && !game.config.rulings.moveAfterBuy
          ? "This game stops movement after a buy. Click Allow moving to lift that."
          : `You cannot move there right now. That space: ${hexTitle(game.map.hexes[cell])}`;
    render();
  }
}

function onMarket(game: State, id: string): void {
  const seat = actor(game);
  const player = game.players[seat];
  const selected = play.cards.map((index) => held(player)[index]);
  play.buy = null;
  if (game.turn.pending.length > 0 || game.turn.active) {
    play.message = "Finish the current move or choice first.";

    return;
  }
  if (selected.length === 1 && (selected[0] === "transmitter" || selected[0] === "henry"))
    return act({ t: "play", id: selected[0], target: id });
  // A purchase leaves dragon, treasure and swap picks behind, so their spaces stop answering clicks.
  play.dragon = null;
  play.treasure = false;
  play.swap = null;
  if (game.turn.bought) {
    play.message = "You may buy only one card per turn.";

    return;
  }
  if (!buyable(game).includes(id)) {
    play.message = "That pile is not on the market board. It opens when a board spot is empty.";

    return;
  }
  const plain = selected.filter(
    (card) => !CARDS[card].symbols.includes("coin") && CARDS[card].power > 0,
  );
  const changed = game.turn.anySymbol
    ? plain.toSorted((a, b) => CARDS[b].power - CARDS[a].power)[0]
    : undefined;
  const lethargy = player.curses.includes("lethargy_coin");
  const chosen: Payment[] = [
    ...selected.map((card, at) => ({
      id: card,
      half:
        lethargy ||
        (!CARDS[card].symbols.includes("coin") && selected.indexOf(changed ?? "") !== at),
      boost: play.boost && CARDS[card].boost !== undefined,
    })),
    ...play.tokens.map((index) => {
      const token = player.tokens[index];
      const copy = copyOptions(game, seat, token)
        .filter((card) => CARDS[card].symbols.includes("coin"))
        .toSorted((a, b) => CARDS[b].power - CARDS[a].power)[0];

      return copy ? { id: token, half: false, copy: copy } : { id: token, half: false };
    }),
  ];
  keepItems(chosen, CARDS[id].cost);
  const pay = chosen.length > 0 ? chosen : cheapestPayment(game, seat, CARDS[id].cost);
  const cost = plural(CARDS[id].cost, "coin");
  if (!pay || coinsOf(pay) < CARDS[id].cost) {
    play.message = `${CARDS[id].name} costs ${cost}. ${chosen.length > 0 ? `Your selection is worth ${coinText(coinsOf(chosen))}.` : "You cannot afford it."}`;

    return;
  }
  try {
    applyAction(cloneState(game), { t: "buy", target: id, pay: pay });
  } catch (error) {
    play.message = `You cannot pay ${cost} that way: ${error instanceof Error ? error.message : String(error)}.`;

    return;
  }
  play.buy = { target: id, pay: pay };
  play.message = "";
}

function onTreasure(game: State, cell: string): void {
  // A treasure click ends a pending purchase, as a dragon or card click does.
  play.buy = null;
  const player = game.players[actor(game)];
  const cards = play.cards.map((index) => held(player)[index]);
  const picked = [...cards, ...play.tokens.map((index) => player.tokens[index])].sort().join();
  const legal = legalActions(game);
  if (picked === "t_swap") {
    const first = play.swap;
    const swap = legal.find(
      (action) =>
        action.t === "play" &&
        action.id === "t_swap" &&
        (action.target === `${first}|${cell}` || action.target === `${cell}|${first}`),
    );
    if (swap) return act(swap);
    if (!legal.some((action) => action.t === "play" && action.id === "t_swap")) {
      play.swap = null;
      play.message = "No two treasures can be swapped right now.";
    } else {
      play.swap = first === cell ? null : cell;
      play.message = "";
    }
    render();

    return;
  }
  const lifts = legal.filter(
    (action) =>
      (action.t === "treasure" &&
        action.cell === cell &&
        action.cards.slice().sort().join() === picked) ||
      (action.t === "play" &&
        action.id === "metal_detector" &&
        action.target === cell &&
        picked === "metal_detector"),
  );
  const lift =
    lifts.find((action) => (action as { piece?: number }).piece === play.piece) ?? lifts[0];
  if (lift) return act(lift);
  const near = legal.some((action) => action.t === "treasure" && action.cell === cell);
  const timing = game.config.rulings.polishDragons ? "Stop" : "Start a turn or stop";
  if (picked === "metal_detector") {
    play.message = `The Metal Detector lifts a treasure next to your piece without its cards. ${timing} next to it.`;
    render();

    return;
  }
  play.message = `This treasure costs ${TREASURES[game.treasures[cell]].text}, and those cards leave the game. ${near ? "Select exactly those cards, then click it." : `${timing} next to it with those cards in hand.`}`;
  render();
}

// True when Pass occupied or Change symbol, played now, would add no move: legal by the rules (R 8.3), but wasted.
function opensNothing(game: State, legal: Action[], id: string): boolean {
  if (id !== "t_pass" && id !== "t_symbol") return false;
  const after = cloneState(game);
  applyAction(after, { t: "play", id: id });

  return pieceMoves(legalActions(after)).length <= pieceMoves(legal).length;
}

// Saves the open game, and keeps its undo steps for a reload of the page.
function persist(): void {
  const game = play.game as State;
  const name = `${game.map.def.name}, round ${game.round}${game.over ? " (finished)" : ""}`;
  try {
    const kept = { id: play.id, state: saveState(game), undo: play.undo };
    sessionStorage.setItem(UNDO_KEY, JSON.stringify(kept));
  } catch {
    sessionStorage.removeItem(UNDO_KEY);
  }
  unsent.set(play.id, { name: name, data: JSON.parse(saveState(game)) });
  if (!sending) flight = sendSaves();
}

// The moves a click on a space can make with a piece. A dragon moves only after a click on the dragon.
function pieceMoves(legal: Action[]): Extract<Action, { to: string }>[] {
  return legal.filter(
    (action): action is Extract<Action, { to: string }> => "to" in action && action.t !== "dragon",
  );
}

// Notes the open game so the next visit reopens it.
function remember(): void {
  settings.lastGame = play.id;
  saveSettings();
}

// Finds the legal action that matches the selected cards, tokens and piece. With nothing selected it is the one
// action there is, when a single card or token gives it and no familiar is used up by it.
function pickBySelection<T extends Action>(game: State, legal: T[]): T | null {
  const player = game.players[actor(game)];
  const cards = play.cards.map((index) => held(player)[index]).sort();
  const tokens = play.tokens.map((index) => player.tokens[index]);
  const picked = [...cards, ...tokens];
  const spends = (action: Action): boolean =>
    ((action as { native?: string }).native ?? (action as { id?: string }).id) === "treasure";
  if (play.treasure) {
    const pool = legal.filter(
      (action) => action.t === "step" || (picked.length === 0 && spends(action)),
    );

    return ofPiece(pool)[0] ?? null;
  }
  legal = legal.filter((action) => !spends(action));
  const matches = legal.filter((action) => {
    if (action.t === "step") return true;
    if (action.t === "demon") return picked.length === 0;
    const fields = action as {
      id?: string;
      native?: string;
      cards?: string[];
      boost?: boolean;
      copy?: string;
    };
    if ((fields.boost ?? false) !== play.boost) return false;
    if (fields.copy)
      return (
        tokens.length === 1 &&
        tokens[0] === fields.id &&
        (cards.length === 1
          ? cards[0] === fields.copy
          : cards.length === 0 && play.copy === fields.copy)
      );
    if (fields.cards)
      return tokens.length === 0 && fields.cards.slice().sort().join() === cards.join();
    if (action.t === "blockade" && !fields.id && !fields.native) return true;

    return picked.length === 1 && (fields.id ?? fields.native) === picked[0];
  });
  const sources = new Set(
    legal.map((action) =>
      JSON.stringify([
        (action as { id?: string }).id,
        (action as { native?: string }).native,
        (action as { cards?: string[] }).cards,
      ]),
    ),
  );
  const plain = legal.filter((action) => !(action as { boost?: boolean }).boost);
  const pool =
    matches.length > 0 ? matches : picked.length === 0 && sources.size === 1 ? plain : [];

  return ofPiece(pool)[0] ?? null;
}

function render(): void {
  const game = play.game;
  (document.querySelector("#restart") as HTMLButtonElement).disabled = !game;
  if (!game) {
    root.innerHTML = `<p class="empty">${play.message ? `<b class="warn">${esc(play.message)}</b> ` : ""}No game open. Use <b>New game</b> to start one.</p>`;

    return;
  }
  const seat = actor(game);
  const view = humanSeat(game);
  const mine = myTurn(game);
  const legal = mine ? legalActions(game) : [];
  const seated = game.players.some((player) => player.bot === null);
  play.piece = movingPiece(game);

  const all =
    play.showAll && mine
      ? `<div class="all-actions" data-scroll="all">${legal
          .map((action) =>
            button(describe(game, action), {
              act: "act",
              value: JSON.stringify(action),
              attrs: `data-cells="${cellsOf(game, action).join(" ")}"`,
            }),
          )
          .join("")}</div>`
      : "";
  redraw(
    root,
    `<div class="play">` +
      `<section class="board-wrap">${renderStrip(game, seat)}${play.showDeck ? renderDeck(game, view, play.deckSeat ?? view ?? seat) : ""}${boardHtml("board")}</section>` +
      `<footer class="dock">${seated ? renderHand(game, view === null ? null : game.players[view], legal) : ""}` +
      `<div class="turn">${renderPrompt(game, seat, mine, legal)}${all}</div>` +
      `${renderMarket(game, mine, legal)}</footer></div>`,
  );

  const highlights = new Set<string>();
  const blockadeTargets = new Set<number>();
  const moves = Map.groupBy(pieceMoves(legal), (action) => action.to);
  for (const [cell, actions] of moves) if (pickBySelection(game, actions)) highlights.add(cell);
  const removals = Map.groupBy(
    legal.filter((action) => action.t === "blockade"),
    (action) => action.spot,
  );
  for (const [spot, actions] of removals)
    if (pickBySelection(game, actions)) blockadeTargets.add(spot);
  const waiting = game.turn.pending[0]?.kind;
  for (const action of legal) {
    if (
      action.t === "pick" &&
      (waiting === "shift" || waiting === "dragon") &&
      action.option !== "skip"
    )
      highlights.add(action.option);
  }
  if (play.swap) highlights.add(play.swap);
  if (play.dragon) {
    highlights.clear();
    for (const move of dragonMoves(game, legal)) highlights.add(move.to);
  }
  const caves: Record<string, number> = {};
  for (const [cell, stack] of Object.entries(game.caves)) caves[cell] = stack.length;

  renderBoard(root.querySelector("#board") as SVGSVGElement, {
    map: game.map,
    pieces: game.players.flatMap((owner, index) =>
      owner.pieces.flatMap((piece, pieceIndex) =>
        piece.hex === null
          ? []
          : {
              cell: piece.hex,
              color: PLAYER_COLORS[index],
              label: owner.name,
              active: index === seat && (owner.pieces.length === 1 || pieceIndex === play.piece),
              pick:
                mine &&
                index === seat &&
                owner.pieces.filter((other) => other.hex !== null).length > 1,
            },
      ),
    ),
    highlights: highlights,
    blockades: game.blockades,
    blockadeTargets: blockadeTargets,
    caves: caves,
    dragons: game.dragons.map((dragon) => ({
      cell: dragon.hex,
      color: dragon.color,
      awake: dragon.awake,
    })),
    treasures: Object.fromEntries(
      Object.entries(game.treasures).map(([cell, id]) => [cell, TREASURES[id].text]),
    ),
    turn: true,
    onHex: onHex,
    onBlockade: onBlockade,
  });
}

// The cards, tokens, curses and pile counts of one player, or a note while the hand stays hidden. On the player's
// own turn every card says what it can do right now.
function renderHand(game: State, player: Player | null, legal: Action[]): string {
  if (!player) return `<div class="hand"><span class="note">Hand hidden</span></div>`;
  const face = (id: string, extra: string, act: string, index: number, on: boolean): string =>
    cardFace(
      id,
      `${extra} ${on ? "selected" : ""}`,
      `data-do="${act}" data-value="${index}"`,
      cardNote(game, legal, id),
    );
  const size = player.hand.length;

  return (
    `<div class="hand" data-scroll="hand">${player.hand.map((id, index) => face(id, "", "card", index, play.cards.includes(index))).join("")}` +
    `${player.stored.map((id, index) => face(id, "stored", "card", size + index, play.cards.includes(size + index))).join("")}` +
    `${player.tokens.map((id, index) => face(id, "", "token", index, play.tokens.includes(index))).join("")}` +
    `${player.curses.map((id) => `<span class="curse cursor-help" title="${esc(CURSES[id].text)}">${esc(CURSES[id].name)}</span>`).join("")}` +
    `${player.treasures.length > 0 ? `<span class="curse cursor-help" title="Each treasure can be spent for two free steps. Four treasures held at once win like reaching El Dorado.">Treasures ×${player.treasures.length}</span>` : ""}` +
    `<span class="piles">Draw ${player.draw.length}<br />Discard ${player.discard.length}<br />Played ${player.played.length}</span></div>`
  );
}

// The game details, the last round and the log, behind the Log button of the strip.
function renderInfo(game: State, seat: number): string {
  const lines = game.log.slice(-LOG_LINES).reverse();
  const log = lines.map((line) => `<div>${esc(line)}</div>`).join("");

  return `<div class="info" data-scroll="info">${renderPlayers(game, seat)}${renderTurns(game, seat)}<h3>Log</h3><div class="log">${log}</div></div>`;
}

// The legend of the board, collapsed until the player opens it.
function renderLegend(game: State): string {
  const terrain: [string, string][] = [
    ["jungle", "Jungle: machete"],
    ["village", "Village: coin"],
    ["water", "River: paddle"],
    ["rubble", "Rubble: discard that many cards"],
    ["basecamp", "Base camp: remove that many cards"],
    ["mountain", "Mountain: closed"],
  ];
  const marks: [string, string][] = [["2", "Power needed, 1 when blank"]];
  const muisca = game.map.sets.includes("muisca");
  if (game.heroes) terrain.push(["demon", "Demon space: one curse per ☠"]);
  if (muisca) terrain.push(["swamp", "Swamp ≈: one card of exactly that power"]);
  if (game.valleys.some((valley) => valley.rot === null))
    terrain.push(["mist", "Face-down valley tile ?: closed until a piece stops next to it"]);
  if (Object.keys(game.caves).length > 0) marks.push(["◆", "Cave and its tokens, ◇ when empty"]);
  if (game.heroes) marks.push(["◉", "Tunnel"], ["⌂", "Hero tavern"]);
  if (game.dragons.length > 0) marks.push(["▲", "Dragon, dashed while asleep"]);
  if (game.config.treasures) marks.push(["■", "Treasure"]);
  if (muisca)
    marks.push(
      ["⚠", "Skull: the turn cannot end here"],
      ["→", "Current: carries a piece one space"],
      ["✦", "Shrine"],
    );
  marks.push(["✕", "On a card: single use"]);
  const body =
    terrain
      .map(([name, text]) => `<li><i style="background:${terrainFill(name)}"></i>${text}</li>`)
      .join("") + marks.map(([mark, text]) => `<li><b>${mark}</b>${text}</li>`).join("");

  return details("legend", "Legend", `<ul>${body}</ul>`, "legend");
}

// The market board with the Muisca tribe in front of it, and the reserve behind its own button. Every pile keeps
// its place, also once it is empty. On the player's own turn a card they cannot pay is dimmed.
function renderMarket(game: State, mine: boolean, legal: Action[]): string {
  const open = buyable(game);
  const paid = new Set(legal.flatMap((action) => (action.t === "buy" ? [action.target] : [])));
  const face = (id: string, onBoard: boolean): string =>
    cardFace(
      id,
      `${onBoard || open.includes(id) ? "" : "closed"} ${mine ? (paid.has(id) ? "" : "poor") : "inert"}`,
      `data-do="market" data-value="${id}"`,
    );
  const pile = (id: string | null, onBoard: boolean): string =>
    `<div class="pile">${id ? `${face(id, onBoard)}<span class="count">×${game.market.piles[id]}</span>` : `<span class="vacant"></span>`}</div>`;
  const tribe = game.market.muisca.map(
    (id) => `<div class="pile">${id ? face(id, true) : `<span class="vacant"></span>`}</div>`,
  );
  const width = game.market.board.length / 2;
  const board = game.market.board
    .map((id, index) => (index % width === 0 ? (tribe[index / width] ?? "") : "") + pile(id, true))
    .join("");
  const reserve = Object.keys(game.market.piles).filter(
    (id) => CARDS[id].kind !== "muisca" && !BOARD_START.includes(id),
  );
  const left = reserve.filter((id) => game.market.piles[id] > 0 && !game.market.board.includes(id));
  const stack =
    tribe.length > 0
      ? hover(
          `<span class="note">Muisca tribe ×${game.market.tribe.length}</span>`,
          "The two tribe cards lie in front of the market. This many are left in the tribe stack.",
        )
      : "";

  return (
    `<div class="market" style="--piles:${width + (tribe.length > 0 ? 1 : 0)}"><div class="market-head"><h3>Market</h3>${stack}` +
    `${details(
      "reserve",
      hover(
        `Reserve, ${plural(left.length, "pile")}`,
        "A reserve pile can be bought once a spot on the market is empty.",
      ),
      `<div class="piles-row">${reserve.map((id) => pile(left.includes(id) ? id : null, false)).join("")}</div>`,
    )}</div>` +
    `<div class="piles-row">${board}</div></div>`
  );
}

function renderPlayers(game: State, seat: number): string {
  const heroes = game.heroes;
  const shrines = game.map.shrines;
  const counted = (items: string[]): string =>
    items.length > 0 ? hover(String(items.length), items.join(", ")) : "-";
  const rows = game.players.map((player, index) => {
    const deck = [
      ...player.draw,
      ...player.hand,
      ...player.discard,
      ...player.played,
      ...player.stored,
    ];
    const home = player.pieces.filter((piece) => piece.finished).length;
    const arrived =
      home === 0
        ? ""
        : player.pieces.length > 1
          ? ` (${home} of ${player.pieces.length} arrived)`
          : " (arrived)";
    const cells = [
      `${dot(PLAYER_COLORS[index])}${esc(player.name)}${arrived}`,
      hover(String(deck.length), deckList(deck)),
      String(player.hand.length),
      counted(player.blockades.map((number) => `blockade ${number}`)),
      String(player.tokens.length),
    ];
    if (heroes) cells.push(counted(player.curses.map((id) => CURSES[id].name)));
    if (shrines.length > 0)
      cells.push(
        hover(
          `${player.artifacts.length}/${shrines.length}`,
          shrines
            .map((color) => `${color}: ${player.artifacts.includes(color) ? "held" : "missing"}`)
            .join(", "),
        ),
      );
    if (game.config.treasures) cells.push(`${player.treasures.length}/4`);

    return tr(cells, index === seat && !game.over ? "acting" : "");
  });
  const head = [
    "Player",
    hover("Deck", "All cards the player owns. Hover a number for the list."),
    "Hand",
    hover("Block.", "Blockades won. Hover a number for which."),
    hover("Tok.", "Cave tokens held"),
    ...(heroes
      ? [hover("Curses", "Curses in front of the player. Hover a number for the names.")]
      : []),
    ...(shrines.length > 0
      ? [hover("Art.", "Artifacts collected at shrines. Hover a number for the colours.")]
      : []),
    ...(game.config.treasures ? [hover("Treas.", "Treasures held")] : []),
  ];
  const modules = moduleNames({
    caves: game.config.caves,
    heroes: heroes !== null,
    muisca: game.config.muisca === true || game.map.sets.includes("muisca"),
    dragons: game.config.dragons === true,
    treasures: game.config.treasures === true,
    mysteries: game.config.mysteries === true,
    valleysUp: game.config.valleysUp === true,
  });
  const facts = [
    ["Seed", String(game.config.seed)],
    ["Modules", modules],
  ];
  if (heroes)
    facts.push(
      ["Curse pile", String(heroes.curses.length)],
      ["Demon cards", String(heroes.demons)],
      ["Hero pile", String(heroes.heroPile.length)],
      ["Cave tokens left", String(heroes.supply.length)],
    );

  return `<div class="players">${table(head, rows)}${table(
    [],
    facts.map(([name, value]) => tr([name, `<span class="wrap">${esc(value)}</span>`])),
  )}</div>`;
}

// The hint, the buttons that fit the moment, and the four buttons that keep their place all game. End turn stands
// out when nothing else is offered.
function renderPrompt(game: State, seat: number, mine: boolean, legal: Action[]): string {
  const controls = mine ? turnControls(game, seat, legal) : waitControls(game, seat);
  const text = play.message || controls.hint;
  const fixed =
    button(controls.discards > 0 ? `End turn, discard ${controls.discards}` : "End turn", {
      act: "end",
      kind: controls.canEnd && controls.buttons.length === 0 ? "primary" : undefined,
      disabled: !controls.canEnd,
    }) +
    button("Undo", {
      act: "undo",
      disabled: play.undo.length === 0,
      title: "Take back your last action (Ctrl+Z). It also takes back the end of your turn.",
    }) +
    button("Deck", {
      act: "deck",
      kind: "quiet",
      title:
        "Your cards by pile and the chance of each in your next 4 cards. Other players' decks as the table sees them.",
      attrs: `aria-pressed="${play.showDeck}"`,
    }) +
    button("All actions", {
      act: "all",
      kind: "quiet",
      disabled: !mine,
      title: "Every legal action, for when a click does not cover one",
      attrs: `aria-pressed="${play.showAll && mine}"`,
    });

  return (
    `<div class="prompt"><p class="hint${play.message ? " warn" : ""}" title="${esc(text)}">${esc(text)}</p>` +
    `<div class="context" data-scroll="context">${controls.buttons.join("")}</div><div class="fixed">${fixed}</div></div>`
  );
}

// The line over the board: the map and round, every player with the acting one in bold and what they hold, the
// newest log line, and the Log and Legend buttons.
function renderStrip(game: State, seat: number): string {
  const players = game.players.map((player, index) => {
    const deck = [
      ...player.draw,
      ...player.hand,
      ...player.discard,
      ...player.played,
      ...player.stored,
    ];
    const count = (items: string[], word: string): string[] =>
      items.length > 0 ? [plural(items.length, word)] : [];
    const facts = [
      `deck ${deck.length}`,
      ...count(player.blockades.map(String), "blockade"),
      ...count(player.curses, "curse"),
      ...count(player.artifacts, "artifact"),
      ...count(player.treasures, "treasure"),
    ];
    const acting = index === seat && !game.over;

    return `<span class="who cursor-help${acting ? " acting" : ""}" title="${esc(deckList(deck))}">${dot(PLAYER_COLORS[index])}${esc(player.name)} <span class="note">${facts.join(" · ")}</span></span>`;
  });
  const unsaved = play.unsaved
    ? `<span class="warn cursor-help" title="The server did not take the save.">not saved</span>`
    : "";
  const round = `Round ${game.round}${game.finalRound && !game.over ? ", final round" : ""}`;
  const last = game.log.at(-1) ?? "";

  return (
    `<div class="corner strip"><b class="clip">${esc(game.map.def.name)}</b><span class="note">${round}</span>${unsaved}` +
    `<span class="whos">${players.join("")}</span><span class="fill last" title="${esc(last)}">${chipLine(last)}</span>` +
    `${details("info", "Log", renderInfo(game, seat))}${renderLegend(game)}</div>`
  );
}

// The last turn of every other player in one fixed row each, with the cards the log names drawn as small cards.
function renderTurns(game: State, seat: number): string {
  const rows = game.players.flatMap((player, index) => {
    if (index === seat) return [];
    const lines = lastTurn(game.log, player.name);
    const body = lines.length > 0 ? lines.map(chipLine).join("; ") : "–";

    return [
      `<div class="row${lines.length > 0 ? " cursor-help" : ""}" title="${esc(lines.join(". "))}"><span class="who">${dot(PLAYER_COLORS[index])}${esc(player.name)}</span><span class="what">${body}</span></div>`,
    ];
  });

  return `<div class="turns"><h3>Last round</h3>${rows.join("")}</div>`;
}

function resetSelection(): void {
  play.cards = [];
  play.tokens = [];
  play.boost = false;
  play.dragon = null;
  play.treasure = false;
  play.copy = null;
  play.swap = null;
  play.buy = null;
  play.showAll = false;
}

function scheduleBot(): void {
  if (play.timer) clearTimeout(play.timer);
  const game = play.game;
  if (!game || game.over) return;
  const bot = game.players[actor(game)].bot;
  if (bot === null || play.paused) return;
  play.timer = setTimeout(() => {
    const before = saveState(game);
    try {
      applyAction(game, chooseAction(game, bot, STRATEGIES[bot]));
    } catch (error) {
      play.game = loadState(before);
      play.paused = true;
      play.message = `The bot stopped: ${error instanceof Error ? error.message : String(error)}`;
    }
    persist();
    render();
    scheduleBot();
  }, settings.botDelay);
}

// What the one selected card or token does and how to use it now, or null unless exactly one is selected.
function selectedHint(game: State, legal: Action[], picked: string[]): string | null {
  if (picked.length !== 1) return null;
  const id = picked[0];
  const def = isToken(id) ? TOKENS[id] : CARDS[id];
  const effect = def.text || `${def.symbols.join(" or ")} ${def.power}.`;
  const moves = pieceMoves(legal).some((action) => "id" in action && action.id === id);
  const plays = legal.some((action) => action.t === "play" && action.id === id);
  const buys = def.symbols.includes("coin") && !game.turn.bought;
  const how = moves
    ? "Click a highlighted space."
    : id === "t_remove"
      ? "Select the card to remove as well."
      : id === "t_replace"
        ? "Select 1 to 4 cards in your hand as well."
        : plays
          ? opensNothing(game, legal, id)
            ? "No new space opens up with it right now."
            : ""
          : buys
            ? "Click a market card to buy with it."
            : def.symbols.length > 0
              ? game.turn.bought && !game.config.rulings.moveAfterBuy
                ? "You bought a card, so it cannot move you this turn."
                : "No space in reach for it right now."
              : "It cannot be played right now.";

  return `${def.name}: ${effect}${how ? ` ${how}` : ""}`;
}

// Sends the waiting saves one after the other. A save that fails is not tried again in this run, so the other
// games still go, but a newer save of the same game is. The "not saved" warning follows the newest save of the
// open game.
async function sendSaves(): Promise<void> {
  sending = true;
  const failed = new Set<{ name: string; data: unknown }>();
  const next = (): [string, { name: string; data: unknown }] | undefined =>
    [...unsent].find(([, save]) => !failed.has(save));
  for (let entry = next(); entry; entry = next()) {
    const [id, save] = entry;
    unsent.delete(id);
    const ok = await call("PUT", `/api/games/${id}`, save).then(
      () => true,
      () => false,
    );
    const newer = unsent.has(id);
    if (!ok && !newer) {
      unsent.set(id, save);
      failed.add(save);
    }
    if (play.id === id && !newer && play.unsaved === ok) {
      play.unsaved = !ok;
      render();
    }
  }
  sending = false;
}

function toggle(list: number[], index: number): void {
  const at = list.indexOf(index);
  if (at >= 0) list.splice(at, 1);
  else list.push(index);
  play.boost = false;
  play.copy = null;
  play.swap = null;
  play.buy = null;
  play.showAll = false;
  play.treasure = false;
  play.dragon = null;
}

// The hint and buttons of a human turn, from what is selected and what the game waits for.
function turnControls(game: State, seat: number, legal: Action[]): Controls {
  const controls: Controls = { hint: "", buttons: [], canEnd: false, discards: 0 };
  const player = game.players[seat];
  const cards = play.cards.map((index) => held(player)[index]);
  const tokens = play.tokens.map((index) => player.tokens[index]);
  const buttons = controls.buttons;
  const moveOver = game.turn.bought && !game.config.rulings.moveAfterBuy;
  let hint = moveOver
    ? "You bought a card, and this game stops movement after a buy. Action cards still work."
    : `Select a card, then click a highlighted space.${game.turn.bought ? "" : " Click a market card to buy."}`;

  const pending = game.turn.pending[0];
  if (pending?.kind === "remove") {
    const only = pending.only;
    hint = only
      ? `Choose up to ${plural(pending.max, `${CARDS[only].name} card`)} in your hand to put back on their pile.`
      : `Choose up to ${plural(pending.max, "card")} in your hand to remove from the game.`;
    const inHand = play.cards.every((index) => index < player.hand.length);
    if (inHand && cards.length <= pending.max && (!only || cards.every((id) => id === only))) {
      buttons.push(
        actionButton(cards.length > 0 ? `Remove ${cards.length} selected` : "Remove nothing", {
          t: "choose",
          cards: cards,
        }),
      );
    }
  } else if (pending?.kind === "protect") {
    hint = `You drew the curse ${CURSES[pending.curse].name}: ${CURSES[pending.curse].text}`;
    for (const action of legal) buttons.push(actionButton(describe(game, action), action));
  } else if (pending?.kind === "hero") {
    hint = "You stopped at the hero tavern. Hire one hero:";
    for (const id of pending.options)
      buttons.push(
        cardFace(
          id,
          "",
          `data-do="act" data-value='${esc(JSON.stringify({ t: "pick", option: id }))}'`,
        ),
      );
  } else if (pending?.kind === "shift") {
    const owner = game.players[pending.owner].name;
    hint =
      pending.owner === seat
        ? "A curse lets you move your piece one space. Click a highlighted space."
        : `Move ${owner}'s piece: click a highlighted space (${pending.left} left).`;
    if (legal.some((action) => action.t === "pick" && action.option === "skip"))
      buttons.push(actionButton("Leave it there", { t: "pick", option: "skip" }));
  } else if (pending?.kind === "valley") {
    hint =
      "Your piece stopped next to a face-down valley tile. Its owl may sit next to your piece two ways:";
    for (const action of legal) buttons.push(actionButton(describe(game, action), action));
  } else if (pending?.kind === "dragon") {
    hint = `The ${pending.color} dragon landed on its own terrain. Click a highlighted space to move it once more.`;
    buttons.push(actionButton("Leave it there", { t: "pick", option: "skip" }));
  } else if (game.turn.active) {
    const active = game.turn.active;
    const name =
      active.id === "treasure"
        ? "The treasure"
        : (CARDS[active.id]?.name ?? TOKENS[active.id]?.name);
    hint = `${name} has ${active.sym === "free" ? plural(active.left, "step") : `${active.left} power`} left. Click a highlighted space to continue.`;
    buttons.push(actionButton("Stop moving", { t: "stop" }));
  } else if (play.buy) {
    const buy = play.buy;
    const total = coinsOf(buy.pay);
    const lastMove =
      !game.config.rulings.moveAfterBuy && pieceMoves(legal).length > 0
        ? " You cannot move after buying."
        : "";
    hint = `Buy ${CARDS[buy.target].name} for ${CARDS[buy.target].cost}. Paying ${coinText(total)}.${lastMove}`;
    for (const entry of buy.pay) {
      const token = isToken(entry.id);
      const removed = !entry.half && !token && (entry.boost || CARDS[entry.id].item);
      const label = `${token ? TOKENS[entry.id].name : CARDS[entry.id].name}${removed ? " ✕" : ""} ${entry.half ? "½" : coinsOf([entry])}`;
      buttons.push(`<span class="paid">${esc(label)}</span>`);
    }
    if (total >= CARDS[buy.target].cost)
      buttons.push(button("Confirm", { act: "buy-confirm", kind: "primary" }));
    buttons.push(button("Cancel", { act: "buy-cancel" }));
  } else {
    hint = selectedHint(game, legal, [...cards, ...tokens]) ?? hint;
    if (moveOver)
      buttons.push(
        button("Allow moving", {
          act: "allow-move",
          title: "Lets you move after buying for the rest of this game",
        }),
      );
    for (const action of legal) {
      if (action.t !== "play") continue;
      const needs = (action.cards ?? []).slice().sort().join();
      const viaToken = isToken(action.id);
      const selectedSource = viaToken
        ? tokens.length === 1 && tokens[0] === action.id
        : cards.length === 1 && cards[0] === action.id;
      if (action.id === "transmitter" || action.id === "henry") {
        if (selectedSource)
          hint =
            action.id === "henry"
              ? "Click a card on the market board to put it on your draw pile."
              : "Click any market card to take it for free.";
        continue;
      }
      if (BOARD_PLAYS[action.id]) {
        if (selectedSource && cards.length + tokens.length === 1)
          hint = play.swap ? "Click the second treasure." : BOARD_PLAYS[action.id];
        continue;
      }
      if (
        viaToken &&
        tokens.length === 1 &&
        tokens[0] === action.id &&
        needs === cards.slice().sort().join()
      )
        buttons.push(actionButton(describe(game, action), action));
      else if (!viaToken && selectedSource)
        buttons.push(actionButton(describe(game, action), action));
    }
    const picked = [...cards, ...tokens].sort().join();
    for (const action of legal) {
      if (action.t === "lift" && action.cards.slice().sort().join() === picked)
        buttons.push(actionButton(describe(game, action), action));
    }
    const single = play.cards.length === 1 && tokens.length === 0 ? play.cards[0] : -1;
    const sacrifices = legal.filter((action) => action.t === "sacrifice");
    for (const action of legal) {
      if (single < 0 || single >= player.hand.length) break;
      if (action.t === "store" && action.id === cards[0]) {
        buttons.push(actionButton("Store on expedition board", action));
        break;
      }
    }
    const offer = sacrifices.find(
      (action) => single >= 0 && single < player.hand.length && action.id === cards[0],
    );
    if (offer) buttons.push(actionButton(`Sacrifice ${CARDS[cards[0]].name}`, offer));
    else if (sacrifices.length > 0 && picked === "") {
      const piece = (sacrifices[0] as Extract<Action, { t: "sacrifice" }>).piece;
      const color = game.map.hexes[player.pieces[piece].hex as string].shrine;
      hint = `You stopped on the ${color} shrine. Select a ${color} card in your hand to sacrifice it for the artifact, or carry on.`;
    }
    const copies =
      tokens.length === 1 && cards.length === 0
        ? [...new Set(copyOptions(game, seat, tokens[0]))]
        : [];
    for (const id of copies)
      buttons.push(
        button(`Play as ${CARDS[id].name}`, {
          act: "copy",
          value: id,
          kind: play.copy === id ? "primary" : undefined,
          title: "The stored Muisca card this token plays",
        }),
      );
    if (copies.length > 0)
      hint = "Pick the stored Muisca card this token plays, then click a highlighted space.";
    const familiar = cards.length === 1 ? CARDS[cards[0]].boost : undefined;
    if (familiar) {
      buttons.push(
        button(
          play.boost
            ? `Special ability on: power ${familiar}`
            : `Use special ability (power ${familiar})`,
          {
            act: "boost",
            kind: play.boost ? "primary" : undefined,
            title: "The card then leaves the game",
          },
        ),
      );
    }
    if (player.treasures.length > 0) {
      buttons.push(
        button(play.treasure ? "Treasure on: click a space" : "Use a treasure (2 free steps)", {
          act: "treasure",
          kind: play.treasure ? "primary" : undefined,
          title: "The treasure then leaves the game",
        }),
      );
    }
    if (play.dragon) hint = dragonHint(game, legal, cards[0]);
    if (player.curses.length > 0 && picked === "")
      hint =
        "You carry a curse. Hover it for how to lift it, select those cards, then use the Lift button.";
    controls.canEnd = legal.some((action) => action.t === "end");
    controls.discards = play.cards.filter((index) => index < player.hand.length).length;
    if (!controls.canEnd && picked === "")
      hint = "Your piece stands on a skull space. Move it off before you end the turn.";
    if (play.treasure) hint = "Click a highlighted space to spend a treasure on 2 free steps.";
  }
  controls.hint = hint;

  return controls;
}

// The hint and buttons while the screen takes no move: the game is over, a bot plays, or the next human has not
// asked for their hand yet.
function waitControls(game: State, seat: number): Controls {
  const controls: Controls = { hint: "", buttons: [], canEnd: false, discards: 0 };
  const name = game.players[seat].name;
  if (game.over) {
    const sharing = game.finished.map((index) => game.players[index].name).join(" and ");
    const result =
      game.winner !== null
        ? `${game.players[game.winner].name} wins.`
        : sharing
          ? `${sharing} share the victory.`
          : "No winner.";
    controls.hint = `${result} Round ${game.round}.`;
    controls.buttons.push(
      button("New game", { act: "new" }),
      button("Play again", {
        act: "again",
        kind: "primary",
        title: "Same map, seats and modules with a new shuffle",
      }),
    );
  } else if (game.players[seat].bot === null) {
    controls.hint = `${name}, it is your turn.`;
    controls.buttons.push(button("Show my hand", { act: "show", kind: "primary" }));
  } else {
    controls.hint = `${name} ${play.paused ? "is waiting: bots are paused." : "is playing…"}`;
    controls.buttons.push(button(play.paused ? "Resume bots" : "Pause bots", { act: "pause" }));
  }

  return controls;
}
