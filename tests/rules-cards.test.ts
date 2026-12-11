// Action card and turn end tests. Source: research/base-rules.md sections 3.2, 3.3, 4 and 10, cited as "R n".
import { describe, expect, test } from "bun:test";
import { applyAction } from "../src/engine/game.ts";
import type { Player } from "../src/engine/game.ts";
import { endTurn, land, newGame, open, scene } from "./helpers.ts";

describe("action cards (R 3.2, R 3.3)", () => {
  test("Cartographer draws 2 cards that can be played this turn, and goes to the discard pile", () => {
    const { state, cells } = scene([open, land("jungle", 1)]);
    const player = state.players[0];
    setPiles(player, ["cartographer"], ["explorer", "explorer", "explorer"], []);

    applyAction(state, { t: "play", id: "cartographer" });

    expect(player.hand).toEqual(["explorer", "explorer"]);
    expect(player.draw).toEqual(["explorer"]);

    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(state.removed).toEqual([]);
    expect(player.played.sort()).toEqual(["cartographer", "explorer"]);
  });

  test("Cartographer with a short draw pile: draw what is there, shuffle the discard pile, draw the rest", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(player, ["cartographer"], ["sailor"], ["traveler", "traveler", "traveler"]);

    applyAction(state, { t: "play", id: "cartographer" });

    expect(player.hand.sort()).toEqual(["sailor", "traveler"]);
    expect(player.draw).toEqual(["traveler", "traveler"]);
    expect(player.discard).toEqual([]);
  });

  test("Compass draws 3 cards and is removed from the game", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(player, ["compass"], ["explorer", "explorer", "explorer", "explorer"], []);

    applyAction(state, { t: "play", id: "compass" });

    expect(player.hand).toEqual(["explorer", "explorer", "explorer"]);
    expect(player.draw).toEqual(["explorer"]);
    expect(state.removed).toEqual(["compass"]);

    endTurn(state);

    expect(everyCard(player)).not.toContain("compass");
  });

  test("Scientist draws 1 card, then removes one hand card from the game, and stays in the deck", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(
      player,
      ["scientist", "traveler"],
      ["explorer", "explorer", "explorer", "explorer", "explorer"],
      [],
    );

    applyAction(state, { t: "play", id: "scientist" });

    expect(player.hand.sort()).toEqual(["explorer", "traveler"]);
    expect(() => applyAction(state, { t: "choose", cards: ["explorer", "traveler"] })).toThrow();

    applyAction(state, { t: "choose", cards: ["explorer"] });

    expect(player.hand).toEqual(["traveler"]);
    expect(state.removed).toEqual(["explorer"]);

    endTurn(state);

    expect(player.discard).toEqual(["scientist"]);
  });

  test("Scientist: removing a card is optional", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(player, ["scientist", "traveler"], ["explorer", "explorer"], []);

    applyAction(state, { t: "play", id: "scientist" });
    applyAction(state, { t: "choose", cards: [] });

    expect(player.hand.sort()).toEqual(["explorer", "traveler"]);
    expect(state.removed).toEqual([]);
  });

  test("Travel Log draws 2 cards, removes up to 2 hand cards from the game, and removes itself", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(
      player,
      ["travel_log", "traveler", "sailor"],
      ["explorer", "explorer", "explorer"],
      [],
    );

    applyAction(state, { t: "play", id: "travel_log" });

    expect(player.hand.sort()).toEqual(["explorer", "explorer", "sailor", "traveler"]);
    expect(() =>
      applyAction(state, { t: "choose", cards: ["explorer", "explorer", "sailor"] }),
    ).toThrow();

    applyAction(state, { t: "choose", cards: ["explorer", "sailor"] });

    expect(player.hand.sort()).toEqual(["explorer", "traveler"]);
    expect(state.removed.sort()).toEqual(["explorer", "sailor", "travel_log"]);

    endTurn(state);

    expect(everyCard(player)).not.toContain("travel_log");
  });

  test("Travel Log may remove 1 card or none", () => {
    for (const cards of [[], ["traveler"]]) {
      const state = newGame();
      const player = state.players[0];
      setPiles(player, ["travel_log", "traveler"], ["explorer", "explorer"], []);

      applyAction(state, { t: "play", id: "travel_log" });
      applyAction(state, { t: "choose", cards: cards });

      expect(state.removed.sort()).toEqual([...cards, "travel_log"].sort());
      expect(player.hand.length).toBe(3 - cards.length);
    }
  });

  test.each(["trailblazer", "pioneer"])(
    "Transmitter takes a %s for free, on or off the board, puts it on the discard pile and is removed",
    (target) => {
      const state = newGame();
      const player = state.players[0];
      setPiles(player, ["transmitter"], ["explorer"], []);

      applyAction(state, { t: "play", id: "transmitter", target: target });

      expect(player.discard).toEqual([target]);
      expect(player.hand).toEqual([]);
      expect(state.market.piles[target]).toBe(2);
      expect(state.removed).toEqual(["transmitter"]);
    },
  );

  test("a card taken with the Transmitter may be used in the same turn when a reshuffle brings it to the hand (R 10 item 6)", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(player, ["transmitter", "cartographer"], [], []);

    applyAction(state, { t: "play", id: "transmitter", target: "pioneer" });
    applyAction(state, { t: "play", id: "cartographer" });

    expect(player.hand).toEqual(["pioneer"]);
    expect(player.discard).toEqual([]);
  });

  test("an action card can be played while buying, after the purchase", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(player, ["traveler", "cartographer"], ["explorer", "explorer"], []);

    applyAction(state, { t: "buy", target: "scout", pay: [{ id: "traveler", half: false }] });
    applyAction(state, { t: "play", id: "cartographer" });

    expect(player.hand).toEqual(["explorer", "explorer"]);
  });
});

describe("end of turn (R 4)", () => {
  test("phase 2: played cards go to the discard pile", () => {
    const { state, cells } = scene([open, land("jungle", 1)]);
    const player = state.players[0];
    setPiles(player, ["explorer", "traveler", "traveler", "traveler"], ["sailor", "sailor"], []);

    applyAction(state, { t: "move", id: "explorer", sym: "machete", piece: 0, to: cells[1] });
    if (state.turn.active) applyAction(state, { t: "stop" });

    expect(player.discard).toEqual([]);

    endTurn(state);

    expect(player.discard).toEqual(["explorer"]);
    expect(player.played).toEqual([]);
    expect(player.hand.sort()).toEqual(["sailor", "traveler", "traveler", "traveler"]);
  });

  test("phase 2: each hand card is kept or discarded one by one", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(
      player,
      ["sailor", "explorer", "traveler", "scout"],
      ["pioneer", "pioneer", "pioneer"],
      [],
    );

    applyAction(state, { t: "end", discard: ["explorer", "scout"] });

    expect(player.discard.sort()).toEqual(["explorer", "scout"]);
    expect(player.hand.sort()).toEqual(["pioneer", "pioneer", "sailor", "traveler"]);
    expect(player.draw).toEqual(["pioneer"]);
  });

  test("a card that is not in the hand cannot be discarded", () => {
    const state = newGame();
    state.players[0].hand = ["sailor"];

    expect(() => applyAction(state, { t: "end", discard: ["pioneer"] })).toThrow();
    expect(() => applyAction(state, { t: "end", discard: ["sailor", "sailor"] })).toThrow();
  });

  test("phase 3: draw until the hand holds 4 cards", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(player, ["sailor"], ["explorer", "explorer", "explorer", "explorer", "explorer"], []);

    endTurn(state);

    expect(player.hand.sort()).toEqual(["explorer", "explorer", "explorer", "sailor"]);
    expect(player.draw.length).toBe(2);
  });

  test("phase 3: a hand of 4 or more cards draws nothing and is kept", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(
      player,
      ["sailor", "explorer", "traveler", "scout", "pioneer", "captain"],
      ["explorer", "explorer"],
      [],
    );

    endTurn(state);

    expect(player.hand.length).toBe(6);
    expect(player.draw).toEqual(["explorer", "explorer"]);
    expect(player.discard).toEqual([]);
  });

  test("phase 3 reshuffle: draw what is left, shuffle the discard pile into a new draw pile, then draw the rest", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(player, ["traveler", "traveler", "traveler", "traveler"], ["pioneer"], ["explorer"]);

    applyAction(state, { t: "end", discard: ["traveler", "traveler", "traveler", "traveler"] });

    expect(player.hand).toContain("pioneer");
    expect(player.hand.length).toBe(4);
    expect(player.discard).toEqual([]);
    expect(player.draw.length).toBe(2);
    expect(everyCard(player).sort()).toEqual([
      "explorer",
      "pioneer",
      "traveler",
      "traveler",
      "traveler",
      "traveler",
    ]);
  });

  test("the discard pile is not shuffled while the draw pile still has enough cards", () => {
    const state = newGame();
    const player = state.players[0];
    setPiles(
      player,
      [],
      ["explorer", "explorer", "explorer", "explorer"],
      ["traveler", "traveler"],
    );

    endTurn(state);

    expect(player.hand).toEqual(["explorer", "explorer", "explorer", "explorer"]);
    expect(player.draw).toEqual([]);
    expect(player.discard).toEqual(["traveler", "traveler"]);
  });

  test("play passes to the next player in turn order and returns to the starting player", () => {
    const state = newGame({ players: 4 });
    const order = [state.current];
    for (let turn = 0; turn < 5; turn++) {
      endTurn(state);
      order.push(state.current);
    }

    expect(order).toEqual([0, 1, 2, 3, 0, 1]);
  });
});

// Every card the player owns.
function everyCard(player: Player): string[] {
  return [...player.hand, ...player.draw, ...player.discard, ...player.played];
}

// Replaces a player's hand, draw pile and discard pile.
function setPiles(player: Player, hand: string[], draw: string[], discard: string[]): void {
  player.hand = hand;
  player.draw = draw;
  player.discard = discard;
}
