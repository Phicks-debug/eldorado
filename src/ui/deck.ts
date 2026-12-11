// The Deck view of the play screen: one player's cards by pile, and the chance of each card among the next cards.
// Your own seat counts your real piles. Another seat uses only what the table sees: the whole deck is known (the
// starting deck plus cards bought or removed in the open), played and bought cards go face up onto the discard pile
// (R 4 phase 2), and the hand, the draw pile and discarded hand cards form one unknown pool.
import { CARDS, SYMBOLS } from "../engine/cards.ts";
import type { Sym } from "../engine/cards.ts";
import type { State } from "../engine/game.ts";
import { esc } from "./api.ts";
import { PLAYER_COLORS, button, cardFace, dot } from "./components.ts";

// Cards a player draws up to at the end of a turn (R 4 phase 3).
const NEXT = 4;

export interface DeckGroup {
  title: string;
  cards: string[];
}

export interface DeckOdds {
  id: string;
  // Copies in the pool the chance is drawn from, and the size of that pool.
  count: number;
  pool: number;
  chance: number;
}

export interface DeckView {
  own: boolean;
  total: number;
  groups: DeckGroup[];
  oddsTitle: string;
  odds: DeckOdds[];
  // Power each symbol brings on average in the cards the odds are about. A card with several symbols counts for each.
  power: Record<Sym, number>;
  note: string;
}

// The piles and odds of `seat`, as its owner sees them (`own`) or as the other players see them.
export function deckView(game: State, seat: number, own: boolean): DeckView {
  const player = game.players[seat];
  const total =
    player.draw.length + player.hand.length + player.discard.length + player.played.length;
  if (own) {
    const drawn = Math.min(NEXT, player.draw.length);
    const refill = [...player.discard, ...player.played];
    const odds = names([...player.draw, ...refill]).map((id) =>
      player.draw.length >= NEXT
        ? oddsOf(id, player.draw, NEXT)
        : count(player.draw, id) > 0
          ? { id: id, count: count(player.draw, id), pool: player.draw.length, chance: 1 }
          : oddsOf(id, refill, NEXT - drawn),
    );
    const power = expected(player.draw, drawn);
    for (const sym of SYMBOLS) power[sym] += expected(refill, NEXT - drawn)[sym];

    return {
      own: true,
      total: total,
      groups: [
        { title: `Hand ${player.hand.length}`, cards: player.hand },
        { title: `Draw pile ${player.draw.length}, order hidden`, cards: sorted(player.draw) },
        { title: `Discard ${player.discard.length}`, cards: sorted(player.discard) },
        ...(player.played.length > 0
          ? [{ title: `Played this turn ${player.played.length}`, cards: player.played }]
          : []),
      ],
      oddsTitle: `Chance among your next ${NEXT} cards`,
      odds: ranked(odds),
      power: power,
      note:
        player.draw.length >= NEXT
          ? "The draw pile holds enough cards."
          : `Only ${player.draw.length} left to draw: the discard pile and the cards played this turn are shuffled in for the rest.`,
    };
  }
  const seen = without(player.discard, player.unseen);
  const pool = [...player.hand, ...player.draw, ...player.unseen];
  const size = player.hand.length;

  return {
    own: false,
    total: total,
    groups: [
      { title: `Seen in the discard pile ${seen.length}`, cards: sorted(seen) },
      ...(player.played.length > 0
        ? [{ title: `Played this turn ${player.played.length}`, cards: player.played }]
        : []),
      {
        title: `Not seen ${pool.length}: hand ${size}, draw pile ${player.draw.length}, discarded from hand ${player.unseen.length}`,
        cards: sorted(pool),
      },
    ],
    oddsTitle: `Chance in the hand of ${player.name} now (estimate)`,
    odds: ranked(names(pool).map((id) => oddsOf(id, pool, size))),
    power: expected(pool, size),
    note: "Estimate: it takes the hand to be any of the unseen cards with the same chance. Players keep cards on purpose, so the real hand can differ.",
  };
}

// The overlay over the board. `viewer` is the seat whose hand this screen may show, or null when it shows none.
export function renderDeck(game: State, viewer: number | null, seat: number): string {
  const view = deckView(game, seat, seat === viewer);
  const seats = game.players
    .map((player, index) =>
      button(player.name, {
        act: "deck-seat",
        value: String(index),
        kind: "quiet",
        attrs: `aria-pressed="${index === seat}"`,
      }),
    )
    .join("");
  const groups = view.groups
    .map(
      (group) =>
        `<section><h3>${esc(group.title)}</h3><div class="hand">${group.cards.map((id) => cardFace(id, "inert", "")).join("") || '<span class="note">none</span>'}</div></section>`,
    )
    .join("");
  const rows = view.odds
    .map(
      (odds) =>
        `<tr><td>${esc(CARDS[odds.id].name)}</td><td>${odds.count}/${odds.pool}</td><td><span class="deck-bar"><i style="width:${Math.round(odds.chance * 100)}%"></i></span></td><td>${percent(odds.chance)}</td></tr>`,
    )
    .join("");
  const power = SYMBOLS.map((sym) => `${sym} ${view.power[sym].toFixed(1)}`).join(", ");

  return (
    `<div class="deck-view" data-scroll="deck"><header>${dot(PLAYER_COLORS[seat])}<b>${esc(game.players[seat].name)}: ${view.total} cards</b><span class="seats">${seats}</span>` +
    `${button("Close", { act: "deck", kind: "quiet" })}</header>` +
    `<div class="deck-groups">${groups}</div>` +
    `<h3>${esc(view.oddsTitle)}</h3>` +
    (rows
      ? `<table class="deck-odds"><tbody>${rows}</tbody></table>`
      : `<p class="note">No cards to draw.</p>`) +
    `<p class="note">On average: ${power}. ${esc(view.note)}</p></div>`
  );
}

// Ways to choose r of n.
function choose(n: number, r: number): number {
  if (r < 0 || r > n) return 0;
  let ways = 1;
  for (let i = 0; i < r; i++) ways = (ways * (n - i)) / (i + 1);

  return ways;
}

function count(cards: string[], id: string): number {
  return cards.filter((other) => other === id).length;
}

// Average power per symbol in `drawn` cards taken at random from `pool`.
function expected(pool: string[], drawn: number): Record<Sym, number> {
  const share = pool.length === 0 ? 0 : Math.min(drawn, pool.length) / pool.length;
  const power: Record<Sym, number> = { machete: 0, coin: 0, paddle: 0 };
  for (const id of pool) for (const sym of CARDS[id].symbols) power[sym] += share * CARDS[id].power;

  return power;
}

function names(cards: string[]): string[] {
  return [...new Set(cards)];
}

// Chance that at least one copy of `id` is among `drawn` cards taken at random from `pool`.
function oddsOf(id: string, pool: string[], drawn: number): DeckOdds {
  const copies = count(pool, id);
  const taken = Math.min(drawn, pool.length);
  const chance =
    taken <= 0 ? 0 : 1 - choose(pool.length - copies, taken) / choose(pool.length, taken);

  return { id: id, count: copies, pool: pool.length, chance: chance };
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function ranked(odds: DeckOdds[]): DeckOdds[] {
  return odds
    .filter((entry) => entry.chance > 0)
    .toSorted((a, b) => b.chance - a.chance || CARDS[a.id].name.localeCompare(CARDS[b.id].name));
}

function sorted(cards: string[]): string[] {
  return cards.toSorted((a, b) => CARDS[a].name.localeCompare(CARDS[b].name));
}

// `cards` with one copy of each card in `taken` left out.
function without(cards: string[], taken: string[]): string[] {
  const rest = cards.slice();
  for (const id of taken) {
    const at = rest.indexOf(id);
    if (at >= 0) rest.splice(at, 1);
  }

  return rest;
}
