// Demon spaces, tunnel spaces, blockades 7 and 8, and demon cards.
// Source: research/heroes-hexes.md sections 2.4, 2.7, 3.4 and 3.5, cited as "H n".
import { describe, expect, test } from "bun:test";
import { applyAction, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { actionsInto, endTurn, expectIllegal, land, open, settle } from "./helpers.ts";
import type { CellTest } from "./helpers.ts";
import {
  HEROES,
  HERO_SEEDS,
  costing,
  demon,
  demonTotal,
  demons,
  enter,
  handDemons,
  heroCrossing,
  heroGame,
  heroMap,
  heroMaps,
  heroScene,
  heroesOf,
  plain,
  stackCurses,
  takeToken,
  tunnel,
  tunnelPair,
} from "./heroes-helpers.ts";

// A card of power 3 for each landscape terrain.
const STRONG: Record<string, string> = {
  jungle: "trailblazer",
  village: "journalist",
  water: "captain",
};

interface TunnelScene {
  state: State;
  from: string;
  to: string;
}

// Cell test: a landscape cell of cost 1 with a second cell of the same terrain and cost next to it, so that a card of
// power 3 still has somewhere to go after entering it.
const withMoreAhead: CellTest = (hex, cell, map, chain) =>
  costing(1)(hex, cell, map, chain) &&
  map.adjacent[cell].some(
    (next) =>
      !chain.includes(next) &&
      map.edgeSpot[`${cell}|${next}`] === undefined &&
      map.hexes[next].terrain === hex.terrain &&
      costing(1)(map.hexes[next], next, map, chain),
  );

// Cell test: a cost 1 cell of the same terrain as the second cell of the chain.
const sameAsSecond: CellTest = (hex, cell, map, chain) =>
  costing(1)(hex, cell, map, chain) && hex.terrain === map.hexes[chain[1]].terrain;

describe("demon spaces (H 3.4)", () => {
  test("a piece moves onto a free demon space without playing a card and draws one curse", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    const player = state.players[0];
    player.hand = ["explorer", "traveler"];
    stackCurses(state, ["misery"]);

    enter(state, cells[1]);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.hand).toEqual(["explorer", "traveler"]);
    expect(player.played).toEqual([]);
    expect(player.curses).toEqual(["misery"]);
    expect(heroesOf(state).curses.length).toBe(19);
  });

  test("an empty hand is enough to move onto a demon space", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    state.players[0].hand = [];
    stackCurses(state, ["cave_fever"]);

    enter(state, cells[1]);

    expect(state.players[0].pieces[0].hex).toBe(cells[1]);
    expect(state.players[0].curses).toEqual(["cave_fever"]);
  });

  test("a demon space with two demon symbols costs two curses", () => {
    const { state, cells } = heroScene([plain, demons(2)]);
    const player = state.players[0];
    stackCurses(state, ["misery", "cave_fever"]);

    enter(state, cells[1]);

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.curses).toEqual(["misery", "cave_fever"]);
    expect(heroesOf(state).curses.length).toBe(18);
  });

  test("an occupied demon space cannot be entered", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    state.players[1].pieces[0].hex = cells[1];

    expect(actionsInto(state, cells[1])).toEqual([]);
    expectIllegal(state, { t: "demon", piece: 0, to: cells[1] });
    expect(heroesOf(state).curses.length).toBe(20);
  });

  test("the Native moves onto a demon space without drawing a curse", () => {
    const { state, cells } = heroScene([plain, demons(2)]);
    const player = state.players[0];
    player.hand = ["native"];

    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(20);
    expect(heroesOf(state).lifted).toEqual([]);
  });

  test("the Native cave token moves onto a demon space without drawing a curse", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    const player = state.players[0];
    player.hand = [];
    takeToken(state, 0, "t_native");

    applyAction(state, { t: "native", id: "t_native", piece: 0, to: cells[1] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(heroesOf(state).curses.length).toBe(20);
  });

  test("a movement card cannot pay for a demon space", () => {
    const { state, cells } = heroScene([plain, demons(1)]);
    state.players[0].hand = ["pioneer", "millionaire", "captain", "prop_plane"];

    for (const action of actionsInto(state, cells[1])) expect(action.t).toBe("demon");
    for (const sym of ["machete", "coin", "paddle"] as const)
      expectIllegal(state, { t: "move", id: "prop_plane", sym: sym, piece: 0, to: cells[1] });
  });

  // Player consensus (H 6, BGG 3746542): leftover power cannot carry across a demon space.
  test("leftover power of a card cannot be used to step onto a demon space, and is lost once the piece is on it", () => {
    const { state, cells } = heroScene([plain, withMoreAhead, demon, sameAsSecond]);
    const player = state.players[0];
    const terrain = state.map.hexes[cells[1]].terrain;
    const sym = terrain === "jungle" ? "machete" : terrain === "village" ? "coin" : "paddle";
    player.hand = [STRONG[terrain]];
    stackCurses(state, ["misery", "cave_fever"]);

    applyAction(state, { t: "move", id: STRONG[terrain], sym: sym, piece: 0, to: cells[1] });

    expect(state.turn.active).not.toBeNull();
    expectIllegal(state, { t: "step", to: cells[2] });

    settle(state);
    enter(state, cells[2]);

    expect(player.pieces[0].hex).toBe(cells[2]);
    expect(state.turn.active).toBeNull();
    expectIllegal(state, { t: "step", to: cells[3] });
    expect(actionsInto(state, cells[3])).toEqual([]);
  });
});

describe("tunnel spaces (H 3.4)", () => {
  test.each([1, 2])(
    "moving from a normal space onto a tunnel space with %i demon symbol(s) draws that many curses",
    (count) => {
      const { state, cells } = heroScene([plain, demons(count, tunnel)]);
      const player = state.players[0];
      player.hand = [];
      stackCurses(state, ["misery", "cave_fever"]);

      enter(state, cells[1]);

      expect(player.pieces[0].hex).toBe(cells[1]);
      expect(player.curses).toEqual(["misery", "cave_fever"].slice(0, count));
    },
  );

  test.each([1, 2])(
    "a piece on a tunnel space moves through the tunnel to another tunnel space of the same tile and draws its %i curse(s)",
    (count) => {
      const { state, from, to } = tunnelScene(count);
      const player = state.players[0];
      player.hand = [];
      stackCurses(state, ["misery", "cave_fever"]);

      expect(state.map.adjacent[from]).not.toContain(to);
      enter(state, to);

      expect(player.pieces[0].hex).toBe(to);
      expect(player.curses).toEqual(["misery", "cave_fever"].slice(0, count));
      expect(heroesOf(state).curses.length).toBe(20 - count);
    },
  );

  test("on every Heroes map a tunnel leads to each tunnel space of its own tile and to none of another tile", () => {
    let pairs = 0;
    for (const map of heroMaps()) {
      const cells = Object.keys(map.hexes).filter((cell) => map.hexes[cell].tunnel);
      for (const from of cells) {
        const state = heroGame(map);
        state.players[0].pieces[0].hex = from;
        for (const to of cells) {
          if (to === from || map.adjacent[from].includes(to)) continue;
          const sameTile = map.hexes[to].piece === map.hexes[from].piece;

          expect(actionsInto(state, to).length > 0).toBe(sameTile);
          pairs += 1;
        }
      }
    }

    expect(pairs).toBeGreaterThan(0);
  });

  test("a piece next to a tunnel space, but not on one, cannot use the tunnel", () => {
    const { state, cells } = heroScene([plain, tunnel]);
    const player = state.players[0];
    player.hand = ["native"];
    const far = state.map.tunnels[cells[1]].filter(
      (cell) => !state.map.adjacent[cells[0]].includes(cell),
    );

    expect(far.length).toBeGreaterThan(0);
    for (const cell of far) {
      expect(actionsInto(state, cell)).toEqual([]);
      expectIllegal(state, { t: "demon", piece: 0, to: cell });
      expectIllegal(state, { t: "native", id: "native", piece: 0, to: cell });
    }
  });

  test("an occupied tunnel space cannot be reached through the tunnel", () => {
    const { state, to } = tunnelScene(1);
    state.players[1].pieces[0].hex = to;

    expect(actionsInto(state, to)).toEqual([]);
    expectIllegal(state, { t: "demon", piece: 0, to: to });
  });

  // Player consensus (H 6): a Native move onto a tunnel space avoids the entry curse, but leaving through the tunnel
  // with a normal move still draws the curses of the target space.
  test("after a Native move onto a tunnel space, going through the tunnel draws the curses of the target", () => {
    const { state, cells } = heroScene([plain, tunnel]);
    const player = state.players[0];
    const far = state.map.tunnels[cells[1]].filter(
      (cell) => !state.map.adjacent[cells[1]].includes(cell),
    );
    const count = state.map.hexes[far[0]].demons ?? 1;
    player.hand = ["native"];
    stackCurses(state, ["misery", "cave_fever"]);

    applyAction(state, { t: "native", id: "native", piece: 0, to: cells[1] });

    expect(player.curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(20);
    enter(state, far[0]);

    expect(player.pieces[0].hex).toBe(far[0]);
    expect(player.curses).toEqual(["misery", "cave_fever"].slice(0, count));
  });

  // Polish rulebook (H 3.4): a card that moves a piece to an adjacent space can also go from tunnel to tunnel.
  // English rulebook (H 3.4): a move that ignores space requirements draws no curse.
  test("the Native goes through a tunnel and draws no curse", () => {
    const { state, from, to } = tunnelScene(2);
    const player = state.players[0];
    player.hand = ["native"];

    expect(state.map.adjacent[from]).not.toContain(to);
    applyAction(state, { t: "native", id: "native", piece: 0, to: to });

    expect(player.pieces[0].hex).toBe(to);
    expect(player.curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(20);
  });
});

describe("blockades 7 and 8 (H 2.7)", () => {
  test("blockade 7 is passed by drawing one curse, without a card, and goes to the player", () => {
    const { state, spot } = heroCrossing(plain, costing(1), 7);
    const player = state.players[0];
    player.hand = [];
    stackCurses(state, ["misery", "cave_fever"]);

    applyAction(state, { t: "blockade", spot: spot, piece: 0 });

    expect(state.blockades[spot]?.owner).toBe(0);
    expect(player.blockades).toEqual([7]);
    expect(player.curses).toEqual(["misery"]);
    expect(heroesOf(state).curses.length).toBe(19);
  });

  test("the space behind blockade 7 can be entered only after the blockade is gone", () => {
    const { state, spot, to } = heroCrossing(plain, costing(1), 7);
    const player = state.players[0];
    player.hand = ["jack"];
    stackCurses(state, ["cave_fever"]);

    expect(actionsInto(state, to)).toEqual([]);
    applyAction(state, { t: "blockade", spot: spot, piece: 0 });

    expect(actionsInto(state, to).length).toBeGreaterThan(0);
  });

  test("movement cards and discarded cards do not remove a demon blockade", () => {
    const { state, spot } = heroCrossing(plain, costing(1), 7);
    state.players[0].hand = ["pioneer", "millionaire", "captain", "prop_plane"];
    const ways = legalActions(state).filter((action) => action.t === "blockade");

    expect(ways).toEqual([{ t: "blockade", spot: spot, piece: 0 }]);
    expectIllegal(state, { t: "blockade", spot: spot, piece: 0, id: "pioneer", sym: "machete" });
    expectIllegal(state, { t: "blockade", spot: spot, piece: 0, cards: ["captain"] });
  });

  // The rulebooks say a new blockade costs one curse (H 2.7). Most 2018 printings of blockade 8 show 2 demon faces,
  // so the switch Rulings.blockade8Demons can count both.
  test.each([1, 2])("blockade 8 with the switch at %i costs that many curses", (count) => {
    const { state, spot } = heroCrossing(plain, costing(1), 8, {
      rulings: { blockade8Demons: count },
    });
    const player = state.players[0];
    player.hand = [];
    stackCurses(state, ["misery", "cave_fever"]);

    applyAction(state, { t: "blockade", spot: spot, piece: 0 });

    expect(player.blockades).toEqual([8]);
    expect(player.curses).toEqual(["misery", "cave_fever"].slice(0, count));
  });

  test("by default blockade 8 costs one curse, as the rulebooks say (H 2.7)", () => {
    const { state, spot } = heroCrossing(plain, costing(1), 8);
    const player = state.players[0];
    player.hand = [];
    stackCurses(state, ["misery", "cave_fever"]);

    applyAction(state, { t: "blockade", spot: spot, piece: 0 });

    expect(player.curses).toEqual(["misery"]);
  });

  // "The new blockades work just like demon spaces" and a move that ignores space requirements draws no curse (H 3.4).
  test("the Native tears down blockade 7 without drawing a curse", () => {
    const { state, spot } = heroCrossing(plain, costing(1), 7);
    const player = state.players[0];
    player.hand = ["native"];

    applyAction(state, { t: "blockade", spot: spot, piece: 0, native: "native" });

    expect(state.blockades[spot]?.owner).toBe(0);
    expect(player.blockades).toEqual([7]);
    expect(player.curses).toEqual([]);
    expect(heroesOf(state).curses.length).toBe(20);
  });
});

describe("demon cards (H 2.4)", () => {
  test("a demon card has no function: it cannot be played to move or for an effect", () => {
    const { state } = heroScene([plain, costing(1)]);
    handDemons(state, 0, 4);
    state.players[0].hand = ["demon", "demon", "demon", "demon"];
    const used = legalActions(state).filter(
      (action) =>
        (action.t === "move" || action.t === "native" || action.t === "play") &&
        action.id === "demon",
    );

    expect(used).toEqual([]);
  });

  test("two demon cards are worth 1 coin in the market and go to the discard pile", () => {
    const state = heroGame(heroMap(1));
    const player = state.players[0];
    player.hand = [];
    player.draw = [];
    player.discard = [];
    handDemons(state, 0, 2);

    applyAction(state, {
      t: "buy",
      target: "scout",
      pay: [
        { id: "demon", half: true },
        { id: "demon", half: true },
      ],
    });
    endTurn(state);

    expect([...player.hand, ...player.discard, ...player.draw].sort()).toEqual([
      "demon",
      "demon",
      "scout",
    ]);
    expect(heroesOf(state).demons).toBe(13);
    expect(demonTotal(state)).toBe(15);
  });

  test("one demon card alone is only half a coin", () => {
    const state = heroGame(heroMap(1));
    state.players[0].hand = [];
    handDemons(state, 0, 1);

    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "demon", half: true }] }),
    ).toThrow();
    expect(() =>
      applyAction(state, { t: "buy", target: "scout", pay: [{ id: "demon", half: false }] }),
    ).toThrow();
  });

  test("a demon card and a Traveler (1½ coins) buy a card of 1 but not a card of 2", () => {
    const state = heroGame(heroMap(1));
    const pay = [
      { id: "traveler", half: false },
      { id: "demon", half: true },
    ];
    state.players[0].hand = ["traveler"];
    handDemons(state, 0, 1);

    expect(() => applyAction(state, { t: "buy", target: "photographer", pay: pay })).toThrow();
    applyAction(state, { t: "buy", target: "scout", pay: pay });

    expect(state.players[0].discard).toEqual(["scout"]);
  });

  test("a demon card can be discarded to move onto a rubble space", () => {
    const { state, cells } = heroScene([open, land("rubble", 1)], { base: true });
    const player = state.players[0];
    player.hand = [];
    handDemons(state, 0, 1);

    applyAction(state, { t: "cards", piece: 0, to: cells[1], cards: ["demon"] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(player.played).toEqual(["demon"]);
    expect(heroesOf(state).demons).toBe(14);
    expect(state.removed).toEqual([]);
  });

  // Polish rulebook (H 2.4): a demon used at a base camp goes back to the demon pile, never to the box.
  test("a demon card used to enter a base camp goes back to the demon pile", () => {
    const { state, cells } = heroScene([open, land("basecamp", 1)], { base: true });
    const player = state.players[0];
    player.hand = [];
    handDemons(state, 0, 1);

    applyAction(state, { t: "cards", piece: 0, to: cells[1], cards: ["demon"] });

    expect(player.pieces[0].hex).toBe(cells[1]);
    expect(heroesOf(state).demons).toBe(15);
    expect(state.removed).toEqual([]);
    expect([...player.hand, ...player.played, ...player.discard]).not.toContain("demon");
  });

  test("demon cards removed with the Travel Log go back to the demon pile", () => {
    const state = heroGame(heroMap(1));
    const player = state.players[0];
    player.hand = ["travel_log"];
    player.draw = [];
    player.discard = [];
    handDemons(state, 0, 2);

    applyAction(state, { t: "play", id: "travel_log" });
    applyAction(state, { t: "choose", cards: ["demon", "demon"] });

    expect(heroesOf(state).demons).toBe(15);
    expect(state.removed).toEqual(["travel_log"]);
    expect(player.hand).toEqual([]);
  });

  test("a demon card removed with the Scientist goes back to the demon pile", () => {
    const state = heroGame(heroMap(1));
    const player = state.players[0];
    player.hand = ["scientist"];
    player.draw = [];
    player.discard = [];
    handDemons(state, 0, 1);

    applyAction(state, { t: "play", id: "scientist" });
    applyAction(state, { t: "choose", cards: ["demon"] });

    expect(heroesOf(state).demons).toBe(15);
    expect(state.removed).toEqual([]);
  });

  test("a demon card removed with the remove-a-card cave token goes back to the demon pile", () => {
    const state = heroGame(heroMap(1));
    const player = state.players[0];
    player.hand = [];
    handDemons(state, 0, 1);
    takeToken(state, 0, "t_remove");

    applyAction(state, { t: "play", id: "t_remove", cards: ["demon"] });

    expect(heroesOf(state).demons).toBe(15);
    expect(state.removed).toEqual([]);
    expect(player.hand).toEqual([]);
  });

  test("an unused demon card may be discarded or kept at the end of the turn, like any card", () => {
    const kept = heroGame(heroMap(1));
    kept.players[0].hand = [];
    handDemons(kept, 0, 1);
    endTurn(kept);

    expect(kept.players[0].hand).toContain("demon");

    const dropped = heroGame(heroMap(1));
    const player = dropped.players[0];
    player.hand = [];
    player.discard = [];
    handDemons(dropped, 0, 1);
    applyAction(dropped, { t: "end", discard: ["demon"] });

    expect(player.discard).toEqual(["demon"]);
    expect(player.hand).not.toContain("demon");
    expect(heroesOf(dropped).demons).toBe(14);
  });

  // Polish rulebook (H 2.3, H 3.6): the Transmitter cannot take a hero or demon card.
  test("the Transmitter cannot take a demon card or a hero card", () => {
    const state = heroGame(heroMap(1));
    state.players[0].hand = ["transmitter"];
    const targets = legalActions(state).flatMap((action) =>
      action.t === "play" && action.id === "transmitter" ? [action.target] : [],
    );

    expect(targets.length).toBeGreaterThan(0);
    for (const id of ["demon", ...HEROES]) {
      expect(targets).not.toContain(id);
      expectIllegal(state, { t: "play", id: "transmitter", target: id });
    }
  });
});

// A game where player 0's piece stands on a tunnel space and another tunnel space of the same tile, not next to it,
// shows `count` demon symbols.
function tunnelScene(count: number): TunnelScene {
  for (const seed of HERO_SEEDS) {
    const map = heroMap(seed);
    const pair = tunnelPair(map, count);
    if (!pair) continue;
    const state = heroGame(map);
    state.players[0].pieces[0].hex = pair[0];

    return { state: state, from: pair[0], to: pair[1] };
  }
  throw new Error("no Heroes map has the tunnel this test needs");
}
