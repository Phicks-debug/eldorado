// Re-measures the bot numbers the map rating is fitted to, next to what the rating uses now. Run it after a bot
// changes. Usage: bun scripts/calibrate.ts deck|spaces|rounds [games]. Method: research/map-balance.md 4.1, 4.5, 8.1.
import { STRATEGIES, chooseAction } from "../src/bot/bot.ts";
import { CARDS } from "../src/engine/cards.ts";
import { DEFAULT_RULINGS, actor, applyAction, createGame } from "../src/engine/game.ts";
import { PIECES, buildMap } from "../src/engine/map.ts";
import type { MapDef, PieceHex } from "../src/engine/map.ts";
import { OFFICIAL_MAPS } from "../src/engine/maps.ts";
import { HELD_MAX, HELD_TURNS, MARKET_SHARE, analyzeMap } from "../src/mapgen/analyze.ts";
import { SEAT_BOTS, endOptions, generateMap, joinOptions } from "../src/mapgen/generate.ts";
import { playBatch } from "../src/sim/run.ts";

const SEED = 11;
// Own turns tracked for the deck, and the turns the card mix is summed over (map-balance.md 4.1).
const DECK_TURNS = 16;
// Rows of the test corridor turned into the space under test, counted from the start row (map-balance.md 4.5).
const STAGES: Record<string, number[]> = { start: [2, 4], middle: [16, 18], end: [30, 32] };
// Corridor rows outside the tested ones cycle through these, so the starting deck can walk it.
const FILLER: Space[] = [
  { t: "jungle", c: 1 },
  { t: "village", c: 1 },
  { t: "jungle", c: 1 },
  { t: "water", c: 1 },
  { t: "jungle", c: 1 },
  { t: "rubble", c: 1 },
];
const CORRIDOR_TILES = 6;
// Generated maps added to the printed ones for the rounds line: seeds 1000 to 1044, nearly unselected.
const LINE_SEEDS = 45;

interface Space {
  t: string;
  c: number;
  demons?: number;
}

const [command, gamesArg] = process.argv.slice(2);
if (command === "deck") deck(Number(gamesArg ?? 30));
else if (command === "spaces") spaces(Number(gamesArg ?? 60));
else if (command === "rounds") rounds(Number(gamesArg ?? 60));
else console.log("Usage: bun scripts/calibrate.ts deck|spaces|rounds [games]");

// Market cards held after each own turn on the printed maps, against HELD_MAX x (1 - e^(-t / HELD_TURNS)), and the
// share of each card over turns 1 to DECK_TURNS against MARKET_SHARE.
function deck(games: number): void {
  const held = Array.from({ length: DECK_TURNS + 1 }, () => ({ cards: 0, decks: 0 }));
  const byCard: Record<string, number> = {};
  for (const def of OFFICIAL_MAPS) {
    const map = buildMap(def);
    for (let game = 0; game < games; game++) {
      const seats = SEAT_BOTS.map((_, seat) => SEAT_BOTS[(seat + game) % SEAT_BOTS.length]);
      const state = createGame(map, {
        players: seats.map((bot, seat) => ({ name: `${bot} ${seat + 1}`, bot: bot })),
        caves: true,
        seed: SEED + game * 7919,
        rulings: DEFAULT_RULINGS,
        log: false,
      });
      const own = seats.map(() => 0);
      for (let step = 0; step < 50000 && !state.over && state.round <= 150; step++) {
        const who = actor(state);
        const action = chooseAction(state, seats[who], STRATEGIES[seats[who]]);
        applyAction(state, action, true);
        if (action.t !== "end" || ++own[who] > DECK_TURNS) continue;
        const player = state.players[who];
        const market = [...player.draw, ...player.hand, ...player.discard, ...player.played].filter(
          (id) => CARDS[id]?.kind === "market",
        );
        held[own[who]].cards += market.length;
        held[own[who]].decks++;
        for (const id of market) byCard[id] = (byCard[id] ?? 0) + 1;
      }
    }
  }
  console.log("turn  bots  model");
  for (let turn = 1; turn <= DECK_TURNS; turn++) {
    const model = HELD_MAX * (1 - Math.exp(-turn / HELD_TURNS));
    console.log(
      `${String(turn).padStart(4)}  ${pad(held[turn].cards / held[turn].decks, 4)}  ${pad(model, 5)}`,
    );
  }
  const total = Object.values(byCard).reduce((sum, count) => sum + count, 0);
  console.log("\ncard              bots   model");
  for (const [id, count] of Object.entries(byCard).sort((a, b) => b[1] - a[1]))
    console.log(`${id.padEnd(16)}  ${pad(count / total, 5)}  ${pad(MARKET_SHARE[id] ?? 0, 5)}`);
}

// Least squares line of simulated rounds on the main route's turn cost over the printed maps and LINE_SEEDS generated
// maps, against the line the rating uses (its predicted rounds).
function rounds(games: number): void {
  const defs: MapDef[] = [...OFFICIAL_MAPS];
  for (let seed = 1000; seed < 1000 + LINE_SEEDS; seed++) {
    const made = generateMap({ tiles: 2 + (seed % 5), strips: seed % 3, seed: seed, attempts: 3 });
    defs.push({ ...made.def, id: `gen-${seed}`, name: `gen-${seed}` });
  }
  const rows = defs.map((def) => {
    const analysis = analyzeMap(def);

    return {
      id: def.id,
      cost: analysis.routes.strong?.effort ?? Infinity,
      predicted: analysis.predictedRounds,
      simulated: playBatch(buildMap(def), SEAT_BOTS, games, SEED, { caves: true }).averageRounds,
    };
  });
  const mean = (values: number[]): number =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  const [costs, sims] = [rows.map((row) => row.cost), rows.map((row) => row.simulated)];
  const slope =
    rows.reduce((sum, row) => sum + (row.cost - mean(costs)) * (row.simulated - mean(sims)), 0) /
    rows.reduce((sum, row) => sum + (row.cost - mean(costs)) ** 2, 0);
  const error = (guess: (row: (typeof rows)[number]) => number): number =>
    Math.sqrt(mean(rows.map((row) => (row.simulated - guess(row)) ** 2)));
  const base = mean(sims) - slope * mean(costs);
  console.log(
    `bots: rounds = ${pad(base, 4)} + ${pad(slope, 5)} x cost, error ${pad(
      error((row) => base + slope * row.cost),
      4,
    )}`,
  );
  console.log(
    `model now: error ${pad(
      error((row) => row.predicted),
      4,
    )} rounds over ${rows.length} maps`,
  );
  console.log("\nmap                 bots  model");
  for (const row of rows.slice(0, OFFICIAL_MAPS.length))
    console.log(`${row.id.padEnd(18)}  ${pad(row.simulated, 4)}  ${pad(row.predicted, 4)}`);
}

// Extra rounds per space of each type at the start, middle and end of the test corridor, bots against the model.
function spaces(games: number): void {
  const types: Space[] = [];
  for (const t of ["jungle", "village", "water", "swamp"])
    for (let c = 1; c <= 4; c++) types.push({ t: t, c: c });
  for (const t of ["rubble", "basecamp"]) for (let c = 1; c <= 3; c++) types.push({ t: t, c: c });
  for (const demons of [1, 2]) types.push({ t: "demon", c: 0, demons: demons });
  const measure = (
    band: number[],
    space: Space | null,
    heroes: boolean,
  ): { bots: number; model: number } => {
    const def = corridor(band, space, heroes);

    return {
      bots: playBatch(buildMap(def), SEAT_BOTS, games, SEED, { caves: false, heroes: heroes })
        .averageRounds,
      model: analyzeMap(def).predictedRounds,
    };
  };
  const baselines = [measure([], null, false), measure([], null, true)];
  console.log(
    `baseline: bots ${pad(baselines[0].bots, 4)} rounds, with Heroes & Hexes ${pad(baselines[1].bots, 4)}`,
  );
  console.log("\nspace        bots: start / middle / end   model: start / middle / end");
  for (const space of types) {
    const heroes = space.t === "demon";
    const base = baselines[heroes ? 1 : 0];
    const cells = Object.values(STAGES).map((band) => {
      const tested = measure(band, space, heroes);

      return {
        bots: (tested.bots - base.bots) / band.length,
        model: (tested.model - base.model) / band.length,
      };
    });
    const name = heroes ? `demon ${space.demons}` : `${space.t} ${space.c}`;
    const row = (part: "bots" | "model"): string =>
      cells.map((cell) => pad(cell[part], 5)).join(" / ");
    console.log(`${name.padEnd(11)}  ${row("bots")}       ${row("model")}`);
  }
}

// The test corridor: the start tile, large pieces straight ahead and the end tile, made up for the measurement only.
// Every row of spaces is one terrain, so every route crosses every row. Rows in `band` hold `space`.
function corridor(band: number[], space: Space | null, heroes: boolean): MapDef {
  const name = `calibrate_${band.join("_")}_${space ? `${space.t}${space.c}${space.demons ?? ""}` : "base"}_${heroes}`;
  PIECES.calibrate_shape = {
    id: "calibrate_shape",
    set: "base",
    kind: "large",
    confidence: "test",
    hexes: disc(() => ({ t: "jungle", c: 1 })),
  };
  const placements = [{ tile: "calibrate_shape", q: 0, r: 0, rot: 0 }];
  for (let k = 1; k < CORRIDOR_TILES; k++)
    placements.push(
      joinOptions(placements, "calibrate_shape", 0).reduce((best, option) =>
        option.r < best.r || (option.r === best.r && Math.abs(option.q) < Math.abs(best.q))
          ? option
          : best,
      ),
    );
  const end = endOptions(placements).reduce((best, option) => (option.r < best.r ? option : best));
  const tiles = placements.map((placement, k) => {
    const id = `${name}_${k}`;
    const hexes = disc((q, r) => {
      const step = 3 - (placement.r + r);
      if (k === 0 && r === 3) return { t: "start", c: 0, start: q + 4 };
      if (!band.includes(step)) return FILLER[step % FILLER.length];

      return space ?? { t: "jungle", c: 1 };
    });
    PIECES[id] = {
      id: id,
      set: heroes ? "heroes" : "base",
      kind: "large",
      confidence: "test",
      hexes: hexes,
    };

    return { tile: id, q: placement.q, r: placement.r, rot: 0 };
  });

  return { id: "calibrate", name: "calibrate", placements: tiles, end: end, blockadeSpots: [] };
}

// The 37 spaces of a large piece, each made by `hexAt`.
function disc(hexAt: (q: number, r: number) => Omit<PieceHex, "q" | "r">): PieceHex[] {
  const hexes: PieceHex[] = [];
  for (let q = -3; q <= 3; q++)
    for (let r = -3; r <= 3; r++)
      if (Math.abs(q + r) <= 3) hexes.push({ q: q, r: r, ...hexAt(q, r) });

  return hexes;
}

function pad(value: number, width: number): string {
  return value.toFixed(2).padStart(width);
}
