// The simulate screen: run many bot games on one map and read win rates, purchases and the paths taken.
import { STRATEGIES } from "../bot/bot.ts";
import { CARDS } from "../engine/cards.ts";
import { MAX_SEED, plural } from "../engine/game.ts";
import { buildMap } from "../engine/map.ts";
import { gameMap } from "../mapgen/generate.ts";
import type { BatchSummary } from "../sim/run.ts";
import { call, esc } from "./api.ts";
import { boardHtml, renderBoard } from "./board.ts";
import type { LayerCell } from "./board.ts";
import {
  SEATS,
  bar,
  button,
  details,
  field,
  fitModules,
  hover,
  moduleChecks,
  moduleNames,
  numberInput,
  readModules,
  readNumber,
  redraw,
  readSeats,
  seatSelects,
  select,
  table,
  tr,
} from "./components.ts";
import type { Modules } from "./components.ts";
import { allMaps, mapLabel, store } from "./store.ts";

interface SimResult extends Modules {
  id: string;
  map: string;
  bots: string[];
  seed: number;
  seconds: number;
  summary: BatchSummary;
}

// The form, kept here so a redraw does not reset it.
const form = {
  bots: ["balanced", "rush", "builder", "thin"],
  games: 200,
  seed: 1,
  modules: {
    caves: true,
    heroes: false,
    muisca: false,
    dragons: false,
    treasures: false,
    mysteries: false,
    valleysUp: false,
  },
};

// What the board shows once there is a result.
const LAYERS = [
  { value: "stops", label: "Stops" },
  { value: "terrain", label: "Terrain" },
];
// Stops per game below which a space shows no number.
const STOPS_SHOWN = 0.05;
// What each bot does, shown on demand.
const BOT_NOTES = [
  ["balanced", "moves and buys in even measure"],
  ["tuned", "balanced, with the weights of the last training run"],
  ["rush", "moves first, buys little"],
  ["builder", "buys early"],
  ["thin", "removes weak cards"],
  ["greedy", "buys only what it needs to pass a space"],
  ["neural", "a trained neural network judges each move"],
  ["random", "picks any legal action"],
];

let root: HTMLElement;
// True while the server plays the games. The screen takes no input until the answer is in.
let running = false;
let layer = LAYERS[0].value;
// The newest result. It shows while the map it ran on is picked.
let result: SimResult | null = null;
// The map `result` was run on, as JSON.
let resultMap = "";
let status = "";

// Mounts the simulate screen.
export function mountSim(element: HTMLElement): void {
  root = element;
  root.addEventListener("click", (event) => {
    if ((event.target as Element).closest("[data-do='run']")) void run();
  });
  root.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    fitModules(root, store.picked ?? undefined);
    readForm();
    if (target.name === "layer") layer = target.value;
    if (target.name === "map")
      store.picked = allMaps().find((map) => map.id === target.value) ?? store.picked;
    // Redrawing on a typed number would swap the Run button out under a click that ends the typing.
    if (target.type !== "number") render();
  });
}

// Called when the tab is shown.
export function showSim(): void {
  render();
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function render(): void {
  const kinds = [...Object.keys(STRATEGIES), "random"].map((bot) => ({ value: bot, label: bot }));
  const shown = result && resultMap === JSON.stringify(store.picked) ? result : null;
  root.inert = running;

  redraw(
    root,
    `<div class="split"><div data-scroll="setup"><h3>Simulation</h3>` +
      field(
        "Map",
        select(
          `name="map"`,
          allMaps().map((map) => ({ value: map.id, label: mapLabel(map) })),
          store.picked?.id ?? "",
        ),
      ) +
      `<div class="row">${seatSelects(
        kinds,
        SEATS.map((seat) => form.bots[seat] ?? "empty"),
      )}</div>` +
      `<div class="row">${field("Games", numberInput("games", form.games, 1, 2000))}${field("Seed", numberInput("seed", form.seed, 1, MAX_SEED))}</div>` +
      `<div class="row">${moduleChecks(form.modules)}</div>` +
      `<div class="row">${button(running ? "Running…" : "Run", { act: "run", kind: "primary", disabled: running })}<span class="warn">${esc(status)}</span></div>` +
      `${details(
        "bots",
        "About the bots",
        table(
          [],
          BOT_NOTES.map(([bot, note]) => tr([bot, `<span class="wrap">${note}</span>`])),
        ) +
          `<p class="note">The seats rotate from game to game, through every order of the bots.</p>`,
      )}</div>` +
      `<section class="board-wrap"><div class="corner">${
        shown
          ? field("Layer", select(`name="layer"`, LAYERS, layer)) +
            details(
              "stops",
              "About",
              `<p>How often a piece ended a turn on each space after moving there, per finished game. Redder is more often. No piece ended a turn on a black space.</p>`,
              "legend",
            )
          : ""
      }</div>${boardHtml("sim-board")}</section>` +
      `<div data-scroll="result">${shown ? renderResult(shown) : `<p class="note">No results yet.</p>`}</div></div>`,
  );

  const ready = fitModules(root, store.picked ?? undefined);
  if (store.picked) {
    // The tavern shows whenever Heroes & Hexes is ticked, so a run does not change the map under a zoomed board.
    const map = ready ? gameMap(store.picked, readModules(root).heroes) : buildMap(store.picked);
    renderBoard(root.querySelector("#sim-board") as SVGSVGElement, {
      map: map,
      pieces: [],
      highlights: new Set(),
      blockades: [],
      blockadeTargets: new Set(),
      caves: {},
      layer: shown && layer === "stops" ? stopCells(shown) : null,
      onHex: null,
      onBlockade: null,
    });
  }
}

function renderResult(data: SimResult): string {
  const summary = data.summary;
  const finished = Math.max(1, summary.games - summary.unfinished);
  const bots = Object.entries(summary.bots)
    .sort((a, b) => b[1].winRate - a[1].winRate)
    .map(([bot, entry]) =>
      tr([esc(bot), percent(entry.winRate), bar(entry.winRate), `${entry.wins}/${entry.games}`]),
    );
  const seats = summary.seats.map((entry, index) =>
    tr([`Seat ${index + 1}`, percent(entry.winRate), bar(entry.winRate)]),
  );
  const bought = Object.entries(summary.bought)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([id, entry]) =>
      tr([
        esc(CARDS[id]?.name ?? id),
        (entry.total / finished).toFixed(2),
        percent(entry.byWinners / entry.total),
      ]),
    );

  const all = Object.values(summary.bought);
  const total = all.reduce((sum, entry) => sum + entry.total, 0);
  const winners = all.reduce((sum, entry) => sum + entry.byWinners, 0);
  const chance = `The winners made ${percent(total > 0 ? winners / total : 0)} of all purchases. A card above that goes with winning.`;
  const unfinished =
    summary.unfinished > 0
      ? ` <b class="warn">${summary.unfinished} did not finish and count only in the win rates.</b>`
      : "";
  const more = [
    ["Bots", esc(data.bots.join(", "))],
    ["Blockades taken per game", (summary.blockadesTaken / finished).toFixed(1)],
    ["Cave tokens taken per game", (summary.tokensTaken / finished).toFixed(1)],
    ["Time", `${data.seconds.toFixed(1)} s`],
  ];

  return (
    `<h3>${esc(data.map)}: ${plural(summary.games, "game")}</h3>` +
    `<p class="note">Seed ${data.seed}, ${esc(moduleNames(data))}. Average length ${summary.averageRounds.toFixed(1)} rounds.${unfinished}</p>` +
    `<h3>Win rate by bot</h3>${table(["Bot", "Win rate", "", "Wins / games"], bots)}` +
    `<h3>Win rate by seat</h3>${table(["Seat", "Win rate", ""], seats)}` +
    `<h3>Cards bought</h3>${table(["Card", "Per game", hover("By the winner", chance)], bought)}` +
    details(
      "sim-more",
      "More figures",
      table(
        [],
        more.map(([name, value]) => tr([name, value])),
      ),
    )
  );
}

// Copies what the form shows into `form`, kept to the allowed range. Module switches are kept as the player set them.
function readForm(): void {
  form.bots = readSeats(root);
  form.games = readNumber(root, "games", 1, 2000, form.games);
  form.seed = readNumber(root, "seed", 1, MAX_SEED, form.seed);
  form.modules = readModules(root, true);
}

async function run(): Promise<void> {
  if (!store.picked) return;
  readForm();
  const body = {
    map: store.picked,
    bots: form.bots,
    games: form.games,
    seed: form.seed,
    ...readModules(root),
  };
  status = "";
  running = true;
  render();
  try {
    result = await call<SimResult>("POST", "/api/sims", body);
    resultMap = JSON.stringify(body.map);
  } catch (error) {
    status = error instanceof Error ? error.message : String(error);
  }
  running = false;
  render();
}

// Stops per finished game on each space, as a board layer.
function stopCells(data: SimResult): Record<string, LayerCell> {
  const stops = data.summary.stops;
  const top = Math.max(1, ...Object.values(stops));
  const finished = Math.max(1, data.summary.games - data.summary.unfinished);

  return Object.fromEntries(
    Object.entries(stops).map(([cell, count]) => {
      const each = count / finished;

      return [cell, { strength: count / top, text: each >= STOPS_SHOWN ? each.toFixed(1) : "" }];
    }),
  );
}
