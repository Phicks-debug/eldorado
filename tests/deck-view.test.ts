// The Deck view: which discarded cards the table did not see (R 4 phase 2), and the odds it shows.
import { describe, expect, test } from "bun:test";
import { applyAction } from "../src/engine/game.ts";
import { deckView } from "../src/ui/deck.ts";
import { newGame } from "./helpers.ts";

describe("unseen discards", () => {
  test("hand cards discarded at the end of a turn are unseen until the discard pile is shuffled", () => {
    const state = newGame({ players: 2 });
    const first = state.players[0].hand.slice();
    applyAction(state, { t: "end", discard: first });

    expect(state.players[0].unseen.toSorted()).toEqual(first.toSorted());

    applyAction(state, { t: "end", discard: [] });
    applyAction(state, { t: "end", discard: state.players[0].hand.slice() });

    expect(state.players[0].unseen).toEqual([]);
  });
});

describe("deck odds", () => {
  test("own deck: the next 4 cards come from the draw pile", () => {
    const state = newGame({ players: 2 });
    const player = state.players[0];
    player.hand = ["explorer", "traveler", "scout", "traveler"];
    player.draw = ["explorer", "explorer", "traveler", "traveler", "sailor", "trailblazer", "jack"];
    player.discard = ["captain"];
    const view = deckView(state, 0, true);
    const chance = (id: string): number | undefined =>
      view.odds.find((odds) => odds.id === id)?.chance;

    expect(chance("explorer")).toBeCloseTo(1 - 5 / 35);
    expect(chance("jack")).toBeCloseTo(4 / 7);
    expect(chance("captain")).toBeUndefined();
    expect(view.power.machete).toBeCloseTo((4 / 7) * 6);
  });

  test("own deck: with fewer than 4 to draw, the rest comes from the shuffled discard pile", () => {
    const state = newGame({ players: 2 });
    const player = state.players[0];
    player.draw = ["scout"];
    player.discard = ["explorer", "explorer", "traveler", "sailor"];
    const view = deckView(state, 0, true);
    const chance = (id: string): number | undefined =>
      view.odds.find((odds) => odds.id === id)?.chance;

    expect(chance("scout")).toBe(1);
    expect(chance("traveler")).toBeCloseTo(3 / 4);
    expect(chance("explorer")).toBe(1);
  });

  test("another player: only seen discards are left out of the pool the hand is estimated from", () => {
    const state = newGame({ players: 2 });
    const player = state.players[1];
    player.hand = ["explorer", "traveler"];
    player.draw = ["traveler", "sailor"];
    player.discard = ["captain", "scout"];
    player.unseen = ["scout"];
    const view = deckView(state, 1, false);
    const ids = view.odds.map((odds) => odds.id);

    expect(ids).not.toContain("captain");
    expect(ids).toContain("scout");
    expect(view.odds.find((odds) => odds.id === "scout")?.chance).toBeCloseTo(2 / 5);
  });
});
