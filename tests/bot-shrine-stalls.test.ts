// Positions on a crowded Dangers & Muisca map where the bots used to stop for the rest of the game. The map is a
// generated one, written out here so a change to the generator cannot move the spaces the tests name.
import { describe, expect, test } from "bun:test";
import { chooseAction } from "../src/bot/bot.ts";
import { CARDS } from "../src/engine/cards.ts";
import { applyAction } from "../src/engine/game.ts";
import type { Action, State } from "../src/engine/game.ts";
import { buildMap } from "../src/engine/map.ts";
import type { MapDef } from "../src/engine/map.ts";
import { dragonGame, putDragon, putTreasure } from "./dragons-helpers.ts";
import { endTurn, setBlockade } from "./helpers.ts";

const CROWDED: MapDef = {
  id: "crowded",
  name: "Crowded",
  placements: [
    { tile: "A", q: 0, r: 0, rot: 0 },
    { tile: "J", q: 7, r: -4, rot: 1 },
    { tile: "D", q: 4, r: -8, rot: 5 },
    { tile: "N", q: 1, r: -12, rot: 3 },
  ],
  end: { side: "water", q: 1, r: -15, rot: 0 },
  overlays: [
    { tile: "shrine_green", q: 7, r: -4, rot: 0 },
    { tile: "shrine_purple_face_1", q: 5, r: -8, rot: 5 },
    { tile: "shrine_yellow", q: 2, r: -13, rot: 2 },
    { tile: "shrine_blue", q: 8, r: -7, rot: 1 },
    { tile: "mountain_pass_rubble", q: 2, r: -8, rot: 0 },
    { tile: "mountain_pass_basecamp", q: -1, r: -10, rot: 0 },
    { tile: "lake_skulls", q: 6, r: -10, rot: 4 },
  ],
};
// The pass: a jungle space, the rubble skull space behind it, the jungle space behind that, and a mountain next to
// that last space where a dragon closes it.
const BEFORE_SKULL = "1,-7";
const BEHIND_SKULL = "2,-9";
const DRAGON_SPOT = "3,-10";
// A jungle space next to the blue shrine, the shrine's water spaces, and a village space from where a dragon
// closes the other way off the shrine.
const BEFORE_SHRINE = "6,-7";
const BLUE_SHRINE = ["8,-7", "7,-7", "7,-6"];
const BESIDE_SHRINE = "6,-5";
// The blockade spot behind the pass and the number of a water blockade.
const SPOT = 2;
const WATER_BLOCKADE = 4;
// The first blockade spot, a jungle space of the start piece along it, a jungle space further along where a dragon
// sits, and the number of a jungle blockade.
const FIRST_SPOT = 0;
const BEFORE_FIRST_SPOT = "3,0";
const DRAGON_AT_FIRST_SPOT = "3,-3";
const JUNGLE_BLOCKADE = 1;
// A rubble space next to two spaces of the green shrine, and those two spaces.
const BEFORE_GREEN = "6,-2";
const GREEN_SHRINE = ["7,-3", "6,-3"];
// A jungle space next to the purple shrine, whose spaces are rubble.
const BEFORE_PURPLE = "6,-7";
// A jungle space, a space next to it for a treasure, and the treasure that costs a green, a yellow and a blue card.
const BEFORE_TREASURE = "9,-5";
const TREASURE_SPOT = "10,-6";
const THREE_COLORS = "tr5";
// A market without a purple card. The Scout is its only card of power 2.
const MARKET = ["scout", "trailblazer", "captain", "journalist", "millionaire", "treasure_chest"];
// A draw pile with the deck's second coin card.
const SECOND_TRAVELER = ["traveler", "sailor", "sailor", "sailor"];
// Turns the bot gets to win an artifact it is standing next to.
const PATIENCE = 12;
// The last three terrain tiles of a generated map. Behind the base camp the short way asks for 2 machetes, and the
// way round it leads over water spaces of 1 paddle.
const TWO_WAYS: MapDef = {
  id: "two-ways",
  name: "Two ways",
  placements: [
    { tile: "A", q: 0, r: 0, rot: 0 },
    { tile: "M", q: 11, r: -24, rot: 0 },
    { tile: "J", q: 18, r: -28, rot: 0 },
    { tile: "C", q: 25, r: -31, rot: 1 },
  ],
  end: { side: "water", q: 25, r: -34, rot: 0 },
  overlays: [{ tile: "mountain_pass_rubble", q: 16, r: -25, rot: 0 }],
};
// A jungle space before the base camp, the base camp, the first water space of the way round, and the treasure
// that costs cards with 5 coins in total.
const BEFORE_CAMP = "13,-27";
const CAMP = "14,-27";
const WATER_WAY = "16,-29";
const FIVE_COINS = "tr8";

describe("a dragon behind a skull space", () => {
  test("is moved away, because a piece may not stop on the skull space in front of it", () => {
    const state = crowded(BEFORE_SKULL, ["green", "purple", "blue"], {
      hand: ["traveler", "traveler", "explorer", "sailor"],
    });
    putDragon(state, "yellow", DRAGON_SPOT);

    const actions = botTurn(state);

    expect(actions[0]).toMatchObject({ t: "dragon", color: "yellow" });
  });
});

describe("a dragon next to a standing blockade", () => {
  test("does not stop the bot from removing the blockade, though the dragon then reaches past it", () => {
    const state = crowded(BEFORE_FIRST_SPOT, ["green", "purple", "blue", "yellow"], {
      hand: ["explorer", "explorer", "sailor", "traveler"],
    });
    setBlockade(state, FIRST_SPOT, JUNGLE_BLOCKADE);
    putDragon(state, "yellow", DRAGON_AT_FIRST_SPOT, false);

    const actions = botTurn(state);

    expect(actions).toContainEqual(expect.objectContaining({ t: "blockade", spot: FIRST_SPOT }));
  });
});

describe("a shrine and the card to sacrifice there", () => {
  test("with one blue card the bot does not spend it on stepping onto the blue shrine", () => {
    const state = crowded(BEFORE_SHRINE, ["green", "purple"], {
      hand: ["sailor", "explorer", "traveler", "traveler"],
    });

    botTurn(state);

    expect(BLUE_SHRINE).not.toContain(state.players[0].pieces[0].hex as string);
  });

  test("with two blue cards it steps on and sacrifices the second", () => {
    const state = crowded(BEFORE_SHRINE, ["green", "purple"], {
      hand: ["sailor", "sailor", "explorer", "traveler"],
    });

    botTurn(state);

    expect(state.players[0].artifacts).toContain("blue");
  });

  test("a piece left on a shrine without the artifact leaves, comes back and sacrifices", () => {
    const state = crowded(BLUE_SHRINE[1], ["green", "purple"], {
      hand: ["explorer", "explorer", "traveler", "traveler"],
    });

    for (let turn = 0; turn < PATIENCE && !state.players[0].artifacts.includes("blue"); turn++)
      botTurn(state);

    expect(state.players[0].artifacts).toContain("blue");
  });
});

describe("a single-use card as the only card of a symbol", () => {
  test("does not count for every water space ahead, so the bot buys a paddle card", () => {
    const state = crowded(BEHIND_SKULL, ["green", "purple", "blue"], {
      hand: ["traveler", "traveler", "traveler", "traveler"],
      draw: ["prop_plane", "explorer", "explorer", "explorer"],
    });
    setBlockade(state, SPOT, WATER_BLOCKADE);
    stock(state, ["captain", "photographer", "trailblazer", "scout", "jack", "treasure_chest"]);

    const bought = botTurn(state).find((action) => action.t === "buy");

    expect(CARDS[bought?.target ?? "traveler"].symbols).toContain("paddle");
  });
});

describe("two pieces that wait on a shrine", () => {
  test("the bot walks around both of them to the free space of the shrine", () => {
    const state = crowded(BEFORE_GREEN, ["purple", "blue", "yellow"], {
      hand: ["explorer", "sailor", "traveler", "jack"],
      draw: ["explorer", "sailor", "traveler", "jack", "explorer", "sailor", "traveler", "jack"],
    });
    GREEN_SHRINE.forEach((cell, at) => {
      state.players[at + 1].pieces[0].hex = cell;
      state.players[at + 1].artifacts = ["green", "purple", "blue", "yellow"];
    });

    for (let turn = 0; turn < PATIENCE && !state.players[0].artifacts.includes("green"); turn++)
      botTurn(state);

    expect(state.players[0].artifacts).toContain("green");
  });
});

describe("two pieces that wait for each other's space", () => {
  test("the bot steps off the shrine for the piece that stands in its way and wants in", () => {
    const state = crowded(BLUE_SHRINE[1], ["green", "purple", "blue", "yellow"], {
      hand: ["explorer", "sailor", "traveler", "jack"],
      draw: ["explorer", "sailor", "traveler", "jack"],
    });
    state.players[1].pieces[0].hex = BEFORE_SHRINE;
    state.players[1].artifacts = ["green", "purple", "yellow"];
    putDragon(state, "yellow", BESIDE_SHRINE);

    botTurn(state);

    expect(state.players[0].pieces[0].hex).not.toBe(BLUE_SHRINE[1]);
  });
});

describe("the cards a deck needs for the rest of the route", () => {
  test("a treasure is not paid with the only card for a shrine still to visit", () => {
    const state = crowded(
      BEFORE_TREASURE,
      ["green", "purple", "yellow"],
      { hand: ["explorer", "traveler", "sailor", "traveler"] },
      true,
    );
    putTreasure(state, TREASURE_SPOT, THREE_COLORS);

    botTurn(state);

    expect(deck(state)).toContain("sailor");
  });

  test("a treasure is not paid with cards when the rest would no longer fill a hand", () => {
    const state = crowded(
      BEFORE_TREASURE,
      ["green", "purple", "yellow", "blue"],
      { hand: ["explorer", "traveler", "sailor", "jack"], draw: ["jack", "jack"] },
      true,
    );
    putTreasure(state, TREASURE_SPOT, THREE_COLORS);

    const actions = botTurn(state);

    expect(actions.map((action) => action.t)).not.toContain("treasure");
  });

  test("once the market is sold out, a treasure is paid though the deck then brings fewer coins", () => {
    const state = crowded(
      BEFORE_TREASURE,
      ["green", "purple", "yellow", "blue"],
      { hand: ["explorer", "traveler", "sailor", "explorer"], draw: SECOND_TRAVELER },
      true,
    );
    putTreasure(state, TREASURE_SPOT, THREE_COLORS);
    for (const id of Object.keys(state.market.piles)) state.market.piles[id] = 0;

    const actions = botTurn(state);

    expect(actions.map((action) => action.t)).toContain("treasure");
  });

  test("it is paid as well when the market only has cards the deck could never buy", () => {
    const state = crowded(
      BEFORE_TREASURE,
      ["green", "purple", "yellow", "blue"],
      { hand: ["explorer", "traveler", "sailor", "explorer"], draw: SECOND_TRAVELER },
      true,
    );
    putTreasure(state, TREASURE_SPOT, THREE_COLORS);
    for (const id of Object.keys(state.market.piles)) state.market.piles[id] = 0;
    state.market.piles.dragon_whisperer = 3;

    const actions = botTurn(state);

    expect(actions.map((action) => action.t)).toContain("treasure");
  });

  test("it is not paid with the last paddle card when none is left to buy and water lies ahead", () => {
    const state = crowded(
      BEFORE_TREASURE,
      ["green", "purple", "yellow", "blue"],
      { hand: ["explorer", "traveler", "sailor", "explorer"] },
      true,
    );
    putTreasure(state, TREASURE_SPOT, THREE_COLORS);
    for (const id of Object.keys(state.market.piles)) state.market.piles[id] = 0;

    botTurn(state);

    expect(deck(state)).toContain("sailor");
  });

  test("it is not paid with the only cards for the short way when a treasure the rest cannot lift closes the way round", () => {
    const state = dragonGame(buildMap(TWO_WAYS), { treasures: true });
    state.dragons = [];
    state.treasures = {};
    const player = state.players[0];
    player.pieces[0].hex = BEFORE_CAMP;
    player.hand = ["scout", "photographer", "jack"];
    player.draw = ["explorer", "explorer", "traveler", "traveler", "sailor"];
    player.discard = [];
    putTreasure(state, CAMP, THREE_COLORS);
    putTreasure(state, WATER_WAY, FIVE_COINS);
    for (const id of Object.keys(state.market.piles)) state.market.piles[id] = 0;

    botTurn(state);

    expect(deck(state)).toContain("scout");
  });

  test("the rubble of a shrine is paid with another card than the only one of the shrine's colour", () => {
    const state = crowded(BEFORE_PURPLE, ["green", "blue", "yellow"], {
      hand: ["flare_gun", "explorer", "traveler", "sailor"],
    });

    botTurn(state);

    expect(state.players[0].artifacts).toContain("purple");
  });

  test("with every purple card in the reserve the bot buys the last card of a market pile", () => {
    const state = crowded(BEFORE_PURPLE, ["green", "blue", "yellow"], {
      hand: ["traveler", "traveler", "traveler", "traveler"],
    });
    stock(state, MARKET);
    state.market.piles.captain = 1;

    const bought = botTurn(state).find((action) => action.t === "buy");

    expect(bought?.target).toBe("captain");
  });

  test("before a swamp it has no card for, the bot buys a card of exactly that power", () => {
    const state = crowded(BEFORE_SKULL, ["green", "purple", "blue", "yellow"], {
      hand: ["traveler", "traveler", "traveler", "traveler"],
      draw: ["explorer", "explorer", "sailor", "traveler"],
    });
    stock(state, MARKET);
    const pass = state.map.hexes[BEHIND_SKULL];
    pass.terrain = "swamp";
    pass.cost = 2;

    const bought = botTurn(state).find((action) => action.t === "buy");

    expect(bought?.target).toBe("scout");
  });
});

// Plays the turn of player 0 with the balanced bot, then ends the turns of the other players. Returns the bot's actions.
function botTurn(state: State): Action[] {
  const actions: Action[] = [];
  while (state.current === 0 && !state.over) {
    const action = chooseAction(state, "balanced");
    actions.push(action);
    applyAction(state, action, true);
  }
  while (state.current !== 0 && !state.over) endTurn(state);

  return actions;
}

// A Dragons game on the crowded map with no dragon on it, and player 0 on `cell` holding these artifacts and cards.
// `treasures` switches the treasure rules on, with no treasure lying on the map.
function crowded(
  cell: string,
  artifacts: string[],
  cards: { hand: string[]; draw?: string[] },
  treasures: boolean = false,
): State {
  const state = dragonGame(buildMap(CROWDED), { treasures: treasures });
  state.dragons = [];
  state.treasures = {};
  const player = state.players[0];
  player.pieces[0].hex = cell;
  player.artifacts = artifacts;
  player.hand = cards.hand.slice();
  player.draw = (cards.draw ?? ["explorer", "explorer", "traveler", "traveler"]).slice();
  player.discard = [];

  return state;
}

// Every card player 0 owns.
function deck(state: State): string[] {
  const player = state.players[0];

  return [...player.hand, ...player.draw, ...player.discard, ...player.played];
}

// Puts these six cards on the market board, three of each.
function stock(state: State, board: string[]): void {
  state.market.board = board.slice();
  for (const id of board) state.market.piles[id] = 3;
}
