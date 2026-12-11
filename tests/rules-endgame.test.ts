// End of game tests. Source: research/base-rules.md section 9, cited as "R n".
import { describe, expect, test } from "bun:test";
import { applyAction, legalActions } from "../src/engine/game.ts";
import type { State } from "../src/engine/game.ts";
import { endTurn, moveTo, newGame } from "./helpers.ts";

describe("final round (R 9.1)", () => {
  test("reaching a finishing space puts the piece on El Dorado, frees the space and lets the round run to its end", () => {
    const state = newGame({ players: 3 });

    const goal = reachElDorado(state);

    expect(state.players[0].pieces[0].finished).toBe(true);
    expect(
      state.players.flatMap((player) => player.pieces).some((piece) => piece.hex === goal),
    ).toBe(false);
    expect(state.over).toBe(false);

    endTurn(state);

    expect(state.over).toBe(false);
    expect(state.current).toBe(1);

    endTurn(state);

    expect(state.over).toBe(false);
    expect(state.current).toBe(2);

    endTurn(state);

    expect(state.over).toBe(true);
    expect(state.winner).toBe(0);
  });

  test("when a middle player triggers the final round only the players after them still play", () => {
    const state = newGame({ players: 4 });
    endTurn(state);
    reachElDorado(state);
    endTurn(state);

    expect([state.over, state.current]).toEqual([false, 2]);

    endTurn(state);

    expect([state.over, state.current]).toEqual([false, 3]);

    endTurn(state);

    expect(state.over).toBe(true);
    expect(state.winner).toBe(1);
  });

  test("the game does not end while nobody has reached El Dorado", () => {
    const state = newGame({ players: 3 });
    for (let turn = 0; turn < 9; turn++) endTurn(state);

    expect(state.over).toBe(false);
    expect(state.winner).toBeNull();
  });

  test("when the last player of the round is the first to reach El Dorado the game ends at once", () => {
    const state = newGame({ players: 3 });
    endTurn(state);
    endTurn(state);

    reachElDorado(state);

    expect(state.over).toBe(true);
    expect(state.winner).toBe(2);
  });

  test("a finished game takes no more actions", () => {
    const state = newGame({ players: 3 });
    reachElDorado(state);
    playOutRound(state);

    expect(state.over).toBe(true);
    expect(legalActions(state)).toEqual([]);
    expect(() => applyAction(state, { t: "end", discard: [] })).toThrow();
  });
});

describe("winner and tiebreak (R 9.2)", () => {
  test("a single player on El Dorado wins, whatever blockades the others hold", () => {
    const state = newGame({ players: 3 });
    state.players[0].blockades = [6, 5, 4];
    endTurn(state);
    reachElDorado(state);
    playOutRound(state);

    expect(state.winner).toBe(1);
  });

  test("first tiebreak: the tied player with the most blockades wins", () => {
    const state = newGame({ players: 3 });
    state.players[0].blockades = [6];
    state.players[1].blockades = [1, 2];
    state.players[2].blockades = [3, 4, 5];
    reachElDorado(state);
    endTurn(state);
    reachElDorado(state);
    playOutRound(state);

    expect(state.players.map((player) => player.pieces[0].finished)).toEqual([true, true, false]);
    expect(state.winner).toBe(1);
  });

  test("second tiebreak: with equal counts the highest printed blockade number wins, not the highest power", () => {
    const state = newGame({ players: 3 });
    state.players[0].blockades = [5, 1];
    state.players[1].blockades = [2, 6];
    reachElDorado(state);
    endTurn(state);
    reachElDorado(state);
    playOutRound(state);

    expect(state.winner).toBe(1);

    // Blockades 2 and 4 both show one symbol, so only the printed number can let the later arrival win.
    const single = newGame({ players: 3 });
    single.players[1].blockades = [2];
    single.players[2].blockades = [4];
    endTurn(single);
    reachElDorado(single);
    endTurn(single);
    reachElDorado(single);
    playOutRound(single);

    expect(single.winner).toBe(2);
  });

  // R 9.2: the Polish rulebooks let tied players without blockades share the win; the English ones give it to the
  // first to arrive. The owner chose the shared win. A shared victory leaves `winner` empty.
  test("tied players without blockades share the victory", () => {
    const state = newGame({ players: 4 });
    state.players[0].blockades = [1, 2, 3];
    endTurn(state);
    reachElDorado(state);
    endTurn(state);
    endTurn(state);
    reachElDorado(state);
    playOutRound(state);

    expect(state.players.map((player) => player.pieces[0].finished)).toEqual([
      false,
      true,
      false,
      true,
    ]);
    expect(state.over).toBe(true);
    expect(state.winner).toBeNull();
    expect(state.finished).toEqual([1, 3]);
  });
});

describe("two players (R 9.3)", () => {
  test("the first piece on El Dorado does not start the final round, the second one does", () => {
    const state = newGame({ players: 2 });

    reachElDorado(state, 0);
    endTurn(state);
    endTurn(state);

    expect(state.over).toBe(false);
    expect(state.players[0].pieces.map((piece) => piece.finished)).toEqual([true, false]);

    endTurn(state);
    endTurn(state);

    expect(state.over).toBe(false);

    reachElDorado(state, 1);
    endTurn(state);

    expect(state.over).toBe(false);
    expect(state.current).toBe(1);

    endTurn(state);

    expect(state.over).toBe(true);
    expect(state.winner).toBe(0);
  });

  test("the winner is the player whose two pieces both arrive, not the one whose first piece arrived first", () => {
    const state = newGame({ players: 2 });

    reachElDorado(state, 0);
    endTurn(state);
    reachElDorado(state, 0);
    endTurn(state);
    endTurn(state);
    reachElDorado(state, 1);
    playOutRound(state);

    expect(state.over).toBe(true);
    expect(state.winner).toBe(1);
  });

  test("when both players bring their second piece home in the final round the normal tiebreak decides", () => {
    const state = newGame({ players: 2 });
    state.players[1].blockades = [3];

    reachElDorado(state, 0);
    endTurn(state);
    reachElDorado(state, 0);
    endTurn(state);
    reachElDorado(state, 1);
    endTurn(state);
    reachElDorado(state, 1);
    playOutRound(state);

    expect(state.over).toBe(true);
    expect(state.winner).toBe(1);
  });
});

// Ends turns until the round is over. Does nothing once the game is over, so the "ends at once" rule is only
// checked by its own test.
function playOutRound(state: State): void {
  while (!state.over) {
    endTurn(state);
    if (state.current === 0) break;
  }
}

// Puts a piece of the player to move in front of a finishing space and moves it in with a starting card.
// Finishing spaces cost 1 paddle or 1 machete (research/base-tiles.md section 9). Returns the finishing space.
function reachElDorado(state: State, piece: number = 0): string {
  const goal = state.map.finish[0];
  const doorstep = state.map.adjacent[goal].find((cell) => !state.map.hexes[cell].finish);
  if (!doorstep) throw new Error("the finishing space touches no terrain tile");
  const player = state.players[state.current];
  player.pieces[piece].hex = doorstep;
  player.hand = [state.map.hexes[goal].terrain === "water" ? "sailor" : "explorer"];
  moveTo(state, player.hand[0], goal, piece);

  return goal;
}
