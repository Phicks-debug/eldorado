// The maps screen: the map over a tray with the pieces. Open any map, move its pieces freely, build one from the
// start tile or generate one, and read its balance on the line over the board.
import { MAX_SEED } from "../engine/game.ts";
import { key, rotate, toPixel } from "../engine/hex.ts";
import type { Axial } from "../engine/hex.ts";
import { PIECES, buildMap, checkMap, placeHexes } from "../engine/map.ts";
import type { GameMap, Hex, MapDef } from "../engine/map.ts";
import { analyzeMap } from "../mapgen/analyze.ts";
import type { MapAnalysis, MapLayers } from "../mapgen/analyze.ts";
import { SEAT_BOTS, SEAT_GAMES, playProblems, seatsEven } from "../mapgen/generate.ts";
import type { BatchSummary } from "../sim/run.ts";
import type { GeneratedMap, Style } from "../mapgen/generate.ts";
import { call, esc } from "./api.ts";
import {
  boardHtml,
  boardPoint,
  boardTurn,
  hexCenter,
  pointCell,
  renderBoard,
  terrainFill,
} from "./board.ts";
import type { LayerCell } from "./board.ts";
import {
  button,
  checkbox,
  confirmChoice,
  details,
  field,
  hover,
  numberInput,
  readNumber,
  redraw,
  select,
  table,
  textInput,
  tr,
} from "./components.ts";
import {
  END,
  SKULL_STRIP,
  TAVERN,
  flip,
  kindOf,
  pieceName,
  pivot,
  putPiece,
  putSpot,
  remove,
  shapeOf,
  spotsFor,
  thingAt,
  thingHexes,
  turn,
} from "./edit.ts";
import type { Edit, Spot } from "./edit.ts";
import { openNewGame, showTab } from "./main.ts";
import { allMaps, isSaved, mapLabel, refreshMaps, store } from "./store.ts";

// Dangers & Muisca pieces the editor can lay on top of a terrain piece.
const OVERLAYS = Object.values(PIECES)
  .filter((piece) => piece.kind === "overlay" && piece.id !== SKULL_STRIP)
  .map((piece) => piece.id);

// The pieces in the tray: every physical piece by module. A two-sided tile is named by the side placed first; F flips it.
const PALETTE: { group: string; pieces: string[] }[] = [
  { group: "Base game", pieces: ["C", "E", "G", "I", "K", "M", "O", "Q"] },
  { group: "Heroes &amp; Hexes", pieces: ["S", "U", "W", TAVERN] },
  { group: "Dangers &amp; Muisca", pieces: [SKULL_STRIP, ...OVERLAYS] },
];
// The piece that draws the tavern in the palette.
const TAVERN_PIECE = "tavern_village";
// Empty spaces of room around the map when it is fitted, so a piece can be put next to it.
const ROOM = 3;
// How far, in screen pixels, a press may move and still be a click.
const CLICK_SLACK = 4;
// Colours of the line around the carried piece: it fits, or it does not.
const FITS = "#fff";
const MISFIT = "#ff3b30";
// Map analyses kept by map, so carrying a piece over the same cell twice costs nothing.
const KEPT_ANALYSES = 300;
// How far each arrow key moves the selected terrain piece on a board that is not turned.
const NUDGES: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

// What the board can show in place of the terrain colours.
const LAYERS: { value: keyof MapLayers | "terrain"; label: string; hint: string }[] = [
  { value: "terrain", label: "Terrain", hint: "" },
  {
    value: "detour",
    label: "Best route",
    hint: "Red spaces lie on or near a cheapest route for an average deck. A number is the extra turns a route through that space costs, spaces on a cheapest route carry none. The tint is gone at 1 extra turn. A space the route crosses twice counts for its first crossing.",
  },
  {
    value: "cost",
    label: "Space cost",
    hint: "Turns an average deck needs to enter each space. Redder is dearer. Black spaces are closed.",
  },
  {
    value: "toEnd",
    label: "Turns to El Dorado",
    hint: "Turns still to go from each space. Redder is farther.",
  },
];
const ROUTE_NOTE = "The white line is the main route for an average deck.";
const GENERATE_NOTE =
  "Joins real tiles the way the printed maps do and keeps a map only when every measure lands inside the printed maps' range, with at least 2 real route choices. The best few then play 30 bot games so no start space wins much more often.";
// What each generator style aims for, from the printed maps (research/map-balance.md).
const STYLES: { value: Style; label: string; hint: string }[] = [
  { value: "balanced", label: "Balanced", hint: "Every measure inside the printed maps' range." },
  { value: "short", label: "Short", hint: "Fewer rounds than the shortest printed map." },
  { value: "long", label: "Long", hint: "More rounds than the longest printed map." },
  { value: "easy", label: "Easy", hint: "Cheaper spaces than every printed map but the cheapest." },
  { value: "hard", label: "Hard", hint: "Costlier spaces than every printed map." },
  { value: "twisty", label: "Twisty", hint: "At least 3 route choices." },
  { value: "big", label: "Big", hint: "All 6 large tiles and both strips." },
];
const BALANCE_NOTE =
  "How fair and varied the map is. Length is separate: a hard map can be well balanced.";
// Extra turns at which the best route layer has faded out.
const DETOUR_FADE = 1;
// Smallest value the best route layer prints on a space.
const SHOWN = 0.05;

// A thing the pointer carries over the map: a piece from the palette, or one picked up from the map.
interface Carry {
  // The id of the thing (see `kindOf`).
  id: string;
  // The side of a terrain piece that is up. The id again for anything else.
  tile: string;
  // True for a thing picked up from the map.
  placed: boolean;
  // A terrain piece goes anywhere: its turn, and its space under the pointer before any turn.
  rot: number;
  grip: Axial;
  // Anything else goes to the nearest of its spots that lies the way `shape` names (see `shapeOf`).
  spots: { spot: Spot; x: number; y: number; shape: string }[];
  shape: string;
  // The tavern or El Dorado was flipped while carried.
  flipped: boolean;
  // The pointer on the board, or null off it.
  point: { x: number; y: number } | null;
  // What `aim` last worked out, the spaces drawn under the pointer and the change a drop makes there.
  aimed: string;
  hexes: Hex[];
  edit: Edit | null;
  // The press that picked it up is still down, so letting go puts it down.
  held: boolean;
  // Where that press began.
  x: number;
  y: number;
}

// The generator form, kept here so a redraw does not reset it.
const generator = {
  style: "balanced" as Style,
  seed: Math.floor(Math.random() * 9000) + 1,
  attempts: 400,
  // Wanted game length in rounds, 0 for the style's own length.
  targetRounds: 0,
  heroes: false,
  muisca: false,
};
const analyses = new Map<string, { analysis: MapAnalysis | null; problem: string }>();

let root: HTMLElement;
let draft: MapDef | null = null;
// True while the server builds a map. The screen takes no input until the answer is in.
let generating = false;
let layer = LAYERS[0];
let carry: Carry | null = null;
// The id of the thing selected on the map.
let picked: string | null = null;
// A press on a thing on the map: a click selects it, a drag picks it up.
let press: { id: string; cell: Axial; x: number; y: number } | null = null;
// El Dorado stays where it is when a piece is added: it was put down by hand, or the map came with it in place.
// On a map built from the start tile it follows the newest piece instead.
let pinned = false;
// Earlier states of the map being edited, oldest first, for Undo.
let history: string[] = [];
// What the last edit on the board said, shown in the bar under the board.
let notice = "";
let misfit = false;
// The last bot test, for the map it ran on.
let test: { map: string; text: string } | null = null;
let testing = false;
// What the last button said, shown in the bar under the board until the next edit.
let status = "";
// False when the status line reports something that worked.
let failed = true;

// Mounts the maps screen.
export function mountMaps(element: HTMLElement): void {
  root = element;
  root.addEventListener("click", (event) => void onClick(event));
  root.addEventListener("change", onChange);
  root.addEventListener("input", onName);
  root.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("keydown", onKey);
}

// Called when the tab is shown.
export function showMaps(): void {
  if (!draft && store.picked) open(store.picked);
  render();
}

function copy(map: MapDef): MapDef {
  return JSON.parse(JSON.stringify(map)) as MapDef;
}

async function onClick(event: Event): Promise<void> {
  const target = (event.target as Element).closest("[data-do]") as HTMLElement | null;
  // A click on the empty board drops the selection.
  if (event.target instanceof SVGSVGElement && picked && !carry) {
    picked = null;
    render();
  }
  if (!target) return;
  const what = target.dataset.do as string;
  status = "";
  failed = true;

  if (what === "turn" || what === "flip" || what === "remove") return change(what);
  if (what === "back") return undo();
  if (what === "cancel") return stopCarry();
  if (what === "test" && draft) {
    await runTest(draft);

    return;
  }
  if (what === "blank") {
    const start = { tile: "B", q: 0, r: 0, rot: 0 };
    const blank: MapDef = {
      id: `custom-${Date.now()}`,
      name: "My map",
      placements: [start],
      end: { side: "jungle", q: 0, r: 0, rot: 0 },
    };
    open(putPiece(blank, start.tile, start, false).map ?? blank);
  } else if (what === "save" && draft) {
    const problems = checkMap(draft);
    if (problems.length > 0) status = problems.join(" ");
    else if (draft.name.trim() === "") status = "Give the map a name.";
    else {
      const edited = draft;
      const saved = edited.official
        ? { ...edited, id: `custom-${Date.now()}`, name: `${edited.name} (copy)`, official: false }
        : edited;
      try {
        await call("PUT", `/api/maps/${saved.id}`, { name: saved.name, data: saved });
        store.edited.delete(saved.id);
        await refreshMaps();
        if (draft === edited) draft = copy(saved);
        store.picked = allMaps().find((entry) => entry.id === saved.id) ?? copy(saved);
        status = "Saved.";
        failed = false;
      } catch (error) {
        status = `Not saved: ${reason(error)}`;
      }
    }
  } else if (what === "delete" && draft && !draft.official) {
    const answer = await confirmChoice(
      `Delete the map "${draft.name}"? It cannot be brought back.`,
      [
        { value: "", label: "Keep" },
        { value: "delete", label: "Delete" },
      ],
    );
    if (answer !== "delete") return;
    try {
      await call("DELETE", `/api/maps/${draft.id}`);
      store.edited.delete(draft.id);
      await refreshMaps();
      store.picked = store.official[0] ?? null;
      if (store.picked) open(store.picked);
      else draft = null;
    } catch (error) {
      status = `Not deleted: ${reason(error)}`;
    }
  } else if ((what === "play" || what === "simulate") && draft) {
    const problems = checkMap(draft);
    if (problems.length > 0) status = problems.join(" ");
    else if (draft.name.trim() === "") status = "Give the map a name.";
    else {
      const map = handOff(draft);
      render();
      if (what === "play") openNewGame(map.id);
      else showTab("sim");

      return;
    }
  } else if (what === "generate") {
    readGenerator();
    generating = true;
    render();
    const asked = { ...generator };
    try {
      const made = await call<GeneratedMap>("POST", "/api/generate", asked);
      open({
        ...made.def,
        id: `custom-${Date.now()}`,
        name: `${STYLES.find((entry) => entry.value === asked.style)?.label ?? "Generated"} map ${asked.seed}${asked.heroes ? " (Heroes & Hexes)" : ""}${asked.muisca ? " (Dangers & Muisca)" : ""}`,
      });
      status = `Seed ${asked.seed}: ${made.valid} of ${made.tried} tried were valid. ${seatText(made)}`;
      failed = !made.good || made.seats?.passed === false;
      generator.seed = asked.seed >= MAX_SEED ? 0 : asked.seed + 1;
    } catch (error) {
      status = reason(error);
    }
    generating = false;
  }
  render();
}

// Puts a copy of the map shown in the editor into the map list for the other tabs. An edited official map goes in
// as an unsaved copy, so the printed map stays as printed.
function handOff(map: MapDef): MapDef {
  const stored = allMaps().find((entry) => entry.id === map.id);
  if (stored && JSON.stringify(stored) === JSON.stringify(map)) {
    store.picked = stored;

    return stored;
  }
  const edited = copy(
    map.official
      ? { ...map, id: `custom-${Date.now()}`, name: `${map.name} (edited)`, official: false }
      : map,
  );
  store.custom = [edited, ...store.custom.filter((entry) => entry.id !== edited.id)];
  store.edited.add(edited.id);
  store.picked = edited;
  draft = copy(edited);

  return edited;
}

// The cells of the picked layer, or null for the terrain picture.
function layerCells(analysis: MapAnalysis | null): Record<string, LayerCell> | null {
  if (!analysis || layer.value === "terrain") return null;
  const values = analysis.layers[layer.value];
  const fade = layer.value === "detour";
  const top = fade ? DETOUR_FADE : Math.max(0.01, ...Object.values(values));

  return Object.fromEntries(
    Object.entries(values).map(([cell, value]) => [
      cell,
      {
        strength: fade ? Math.max(0, 1 - value / top) : value / top,
        text: fade && value < SHOWN ? "" : value >= 10 ? value.toFixed(0) : value.toFixed(1),
      },
    ]),
  );
}

// A dropdown or a generator field changed. The layer and map dropdowns let go of the focus, so the editor keys
// work again.
function onChange(event: Event): void {
  const target = event.target as HTMLInputElement | HTMLSelectElement;
  readGenerator();
  if (target.dataset.edit === "style") {
    render();

    return;
  }
  if (target.dataset.edit === "layer") {
    layer = LAYERS.find((entry) => entry.value === target.value) ?? LAYERS[0];
    target.blur();
    render();

    return;
  }
  if (target.dataset.edit !== "map") return;
  const map = allMaps().find((entry) => entry.id === target.value);
  if (map) {
    open(map);
    store.picked = map;
  }
  target.blur();
  render();
}

// Keeps the name of the map as it is typed.
function onName(event: Event): void {
  const target = event.target as HTMLInputElement;
  if (!draft || target.dataset.edit !== "name") return;
  status = "";
  failed = true;
  draft.name = target.value;
}

// Copies the generator form into `generator`.
function readGenerator(): void {
  const style = root.querySelector<HTMLSelectElement>(`[data-edit="style"]`);
  if (!style) return;
  generator.style = STYLES.find((entry) => entry.value === style.value)?.value ?? "balanced";
  generator.seed = readNumber(root, "seed", 0, MAX_SEED, generator.seed);
  generator.attempts = readNumber(root, "attempts", 10, 2000, generator.attempts);
  generator.targetRounds = readNumber(root, "targetRounds", 0, 30, generator.targetRounds);
  generator.heroes = (root.querySelector(`[name="gen-heroes"]`) as HTMLInputElement).checked;
  generator.muisca = (root.querySelector(`[name="gen-muisca"]`) as HTMLInputElement).checked;
}

// The text of a failure, for the status line.
function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function render(): void {
  if (!root) return;
  root.inert = generating;
  // A carried piece that fits where the pointer is shows the map as it would be with the piece put down there.
  const live = carry?.edit?.map ?? null;
  const shown = live ?? draft;
  const { analysis, problem } = shown ? analysisOf(shown) : { analysis: null, problem: "" };
  const before = live && draft ? analysisOf(draft).analysis : null;

  redraw(
    root,
    `<div class="mapper"><section class="board-wrap">${renderStrip(shown, analysis, problem, before)}${boardHtml("map-board")}</section>` +
      `<div class="tray">${renderEditBar()}${renderPalette(draft)}</div></div>`,
  );

  const map = shown ? built(shown) : null;
  if (!draft || !map) return;
  const moving = carry?.placed && !live ? thingHexes(draft, carry.id) : [];
  const chosen = carry ? (live ? carry.hexes : []) : picked ? thingHexes(draft, picked) : [];
  renderBoard(root.querySelector("#map-board") as SVGSVGElement, {
    map: map,
    pieces: [],
    highlights: new Set(),
    route: analysis?.routes.strong?.path,
    blockades: map.spots.map(() => ({ number: 0, terrain: "rubble", cost: 0, owner: null })),
    blockadeTargets: new Set(),
    caves: {},
    layer: layerCells(analysis),
    outlines: chosen.length > 0 ? [{ hexes: chosen, color: FITS, width: 3 }] : [],
    ghosts: carry && !live && carry.hexes.length > 0 ? [{ hexes: carry.hexes, color: MISFIT }] : [],
    faint: new Set(moving.map((hex) => key(hex.q, hex.r))),
    room: ROOM,
    steady: true,
    turn: true,
    onHex: null,
    onBlockade: null,
    onPress: onPress,
  });
}

// The bar under the board. On the left what is carried or selected, what the last change said and the buttons
// that act on the piece. On the right the map to edit: another one, a new empty one or a generated one.
function renderEditBar(): string {
  const id = carry?.id ?? picked;
  const tile = carry?.tile ?? picked ?? "";
  const kind = id ? kindOf(id) : null;
  const hint = !draft
    ? "Open a map, or start a new one."
    : carry
      ? carry.held
        ? "Let go on the map to put it down."
        : "Click the map to put it down."
      : picked
        ? `Drag it to move it.${kind === "piece" ? " Arrow keys move it one space." : ""}`
        : "Drag any piece on the map to move it. Drag a piece up from below to add it. Click a piece to select it.";
  // Why the carried piece does not fit where the pointer is.
  const why = carry?.point && carry.edit && !carry.edit.map ? carry.edit.note : "";
  const text = why || status || notice || hint;
  const bad = why ? true : status ? failed : notice !== "" && misfit;
  const sided = kind === "end" || kind === "tavern" || PIECES[tile]?.other !== undefined;
  const fixed = id === END || (!carry && draft?.placements[0].tile === id);
  const buttons = id
    ? button("Turn (R)", { act: "turn", title: "Turn it one step clockwise" }) +
      button("Flip (F)", {
        act: "flip",
        disabled: !sided,
        title: sided ? "Turn it over to its other side" : "This piece has one side",
      }) +
      (carry
        ? button("Cancel (Esc)", { act: "cancel", title: "Put it back" })
        : button("Remove (Del)", {
            act: "remove",
            disabled: fixed,
            title: fixed ? "This one stays on the map" : "Take it off the map",
          }))
    : "";
  // Only a map on the server can be deleted.
  const stored = draft !== null && store.saved.has(draft.id);

  return (
    `<div class="editbar" role="toolbar" aria-label="Map editing" focusgroup="toolbar wrap">` +
    `${id ? `<b>${esc(pieceName(tile))}</b>` : ""}` +
    `<span class="${bad ? "warn" : "note"}" role="status" title="${esc(text)}">${esc(text)}</span>${buttons}` +
    `${button("Undo", { act: "back", disabled: history.length === 0, title: "Take back the last change to the map (Ctrl+Z)" })}` +
    `<i class="gap"></i>${mapPicker()}${stored ? button("Delete", { act: "delete", title: "Delete this map from your maps" }) : ""}` +
    `${button("New empty map", { act: "blank", title: "Start from the start tile alone" })}` +
    `${details("generate", "Generate", renderGenerator())}</div>`
  );
}

// The generator form, behind the Generate button of the bar.
function renderGenerator(): string {
  return (
    `<div class="pop"><div class="row">${field(hover("Style", styleHint()), select(`data-edit="style"`, STYLES, generator.style))}` +
    `${field("Seed", numberInput("seed", generator.seed, 0, MAX_SEED))}</div>` +
    `<div class="row">${field("Tries", numberInput("attempts", generator.attempts, 10, 2000))}` +
    `${field(hover("Rounds", "Aim for a game of about this many rounds. 0 keeps the style's own length."), numberInput("targetRounds", generator.targetRounds, 0, 30))}</div>` +
    `<div class="row">${checkbox("gen-heroes", "Heroes &amp; Hexes tiles and tavern", generator.heroes)}</div>` +
    `<div class="row">${checkbox("gen-muisca", "Dangers &amp; Muisca pieces", generator.muisca, "Both mountain passes, two rapids pieces, one swamp and the four shrines. A piece that fits nowhere is left out.")}</div>` +
    `<div class="row">${button(generating ? "Generating…" : "Generate map", { act: "generate", kind: "primary", disabled: generating, title: GENERATE_NOTE })}</div></div>`
  );
}

// The full report of a map, behind the Why button of the strip: the points of every part, the bot test, and the
// routes and space costs behind them.
function renderReport(map: MapDef, analysis: MapAnalysis): string {
  const routes = Object.entries(analysis.routes).map(([name, route]) =>
    tr(
      route
        ? [
            name,
            String(route.steps),
            route.effort.toFixed(1),
            String(route.hardestCost),
            String(route.cardsBurned),
          ]
        : [name, "no route", "-", "-", "-"],
    ),
  );
  const parts = analysis.parts.map((part) =>
    tr([hover(esc(part.name), part.note), `${part.score}/${part.max}`]),
  );
  const testNote = test && test.map === JSON.stringify(map) ? test.text : "";
  const weights = analysis.weights.map((weight) =>
    tr([
      esc(weight.space),
      Number.isFinite(weight.turns) ? weight.turns.toFixed(2) : "cannot enter",
      `<span class="wrap">${esc(weight.why)}</span>`,
    ]),
  );
  const extra =
    analysis.parts.length > 0 ? analysis.notes.slice(analysis.parts.length, -1) : analysis.notes;
  const notes = [...analysis.parts.map((part) => `${part.name}: ${part.note}`), ...extra];
  const share = (value: number): string => `${(value * 100).toFixed(0)}%`;
  const terrain = [
    ["Machete", share(analysis.mix.machete)],
    ["Coin", share(analysis.mix.coin)],
    ["Paddle", share(analysis.mix.paddle)],
    ["Longest run of one terrain", String(analysis.longestRun)],
    ["Narrowest passage", `${analysis.narrowest} wide`],
    ["Passages 1 or 2 wide", String(analysis.chokepoints)],
  ];

  return (
    `<div class="info" data-scroll="report">${table(["Part", "Points"], parts)}` +
    `<div class="row">${button(testing ? "Testing…" : `Test with ${SEAT_GAMES} bot games`, { act: "test", disabled: testing, title: "Plays the map with the generator's seat check and saves the run under Simulate." })}<span class="note wrap">${esc(testNote)}</span></div>` +
    details(
      "map-notes",
      "Why these points",
      `<ul class="notes">${notes.map((note) => `<li>${esc(note)}</li>`).join("")}</ul>`,
    ) +
    details(
      "map-routes",
      "Routes and terrain",
      table(["Deck", "Steps", "Turns", "Hardest hex", "Cards given up"], routes) +
        table(
          ["Main route", ""],
          terrain.map(([name, value]) => tr([name, value])),
        ),
    ) +
    details(
      "map-weights",
      "What each space costs, in turns",
      table(["Space", "Turns", "Why"], weights),
    ) +
    `</div>`
  );
}

// The line over the board: the name of the map, its pieces, its balance with one small bar per part, and what to
// do with it. What is wrong with the map takes the place of the bars. `before` is the analysis of the map as it
// is while a carried piece shows a change.
function renderStrip(
  map: MapDef | null,
  analysis: MapAnalysis | null,
  problem: string,
  before: MapAnalysis | null,
): string {
  if (!map) return `<div class="corner strip"><span class="note">No map open.</span></div>`;
  const pieces = [
    map.placements.map((placement) => placement.tile).join(" → "),
    `El Dorado by ${map.end.side}`,
    ...(map.tavern ? [pieceName(TAVERN)] : []),
    ...(map.overlays ?? []).map((overlay) => pieceName(overlay.tile)),
  ].join(", ");
  const invalid = [...new Set([problem, ...checkMap(map)])].filter((text) => text !== "");
  const problems = invalid.length > 0 ? invalid : playProblems(map);
  const meters = (analysis?.parts ?? [])
    .map(
      (part) =>
        `<span class="meter cursor-help" title="${esc(`${part.name} ${part.score}/${part.max}. ${part.note}`)}"><i style="width:${Math.round((part.score / part.max) * 100)}%"></i></span>`,
    )
    .join("");
  const was = before && analysis && before.score !== analysis.score ? before.score : null;
  const score = analysis
    ? `<b>${hover(`Balance ${was === null ? "" : `<span class="was">${was}</span> `}${analysis.score}/100`, BALANCE_NOTE)}</b>${problems.length > 0 ? "" : `<span class="meters">${meters}</span>`}`
    : "";
  const verdict =
    problems.length > 0
      ? `<span class="warn fill" title="${esc(problems.join(" "))}">${esc(problems.join(" "))}</span>`
      : analysis
        ? `<span class="note">${analysis.difficulty}, about ${analysis.predictedRounds.toFixed(1)} rounds</span>`
        : "";
  const about = `${layer.hint ? `${layer.hint} ` : ""}${ROUTE_NOTE}`;

  return (
    `<div class="corner strip rows">${textInput(`data-edit="name" aria-label="Map name" title="${map.official ? "An official map keeps its name. Save a copy to rename it." : "The name of the map"}"`, map.name, map.official === true)}` +
    `<span class="note fill" title="${esc(pieces)}">${esc(pieces)}</span>${score}${verdict}` +
    `${analysis ? details("why", "Why", renderReport(map, analysis)) : ""}` +
    `${field(hover("Layer", about), select(`data-edit="layer"`, LAYERS, layer.value))}` +
    `${button("Play this map", { act: "play", kind: "primary" })}${button("Simulate", { act: "simulate" })}` +
    `${button(map.official ? "Save a copy" : "Save", { act: "save" })}</div>`
  );
}

// The seat check of a generated map in words, for the status line.
function seatText(made: GeneratedMap): string {
  if (!made.seats) return made.good ? "" : "No map met every printed range; this is the closest.";
  const gap = made.seats.spread.toFixed(2);

  return made.seats.passed
    ? `Seats fair over ${made.seats.games} bot games (gap ${gap}).`
    : `Seat check failed over ${made.seats.games} bot games (gap ${gap}, limit ${made.seats.limit.toFixed(2)}).`;
}

// What the chosen generator style aims for, for the hover on its label.
function styleHint(): string {
  return STYLES.find((entry) => entry.value === generator.style)?.hint ?? "";
}

// The dropdown that opens another map in the editor: the official maps, then the player's own. A map that is in
// neither list yet, such as a new or generated one, is listed first.
function mapPicker(): string {
  const option = (map: MapDef): string =>
    `<option value="${esc(map.id)}"${draft?.id === map.id ? " selected" : ""}>${esc(mapLabel(map))}${isSaved(map) ? "" : ", not saved"}</option>`;
  const listed = allMaps().some((map) => map.id === draft?.id);
  const fresh =
    draft && !listed ? `<option value="" selected>${esc(draft.name)}, not saved</option>` : "";

  return (
    `<select class="cursor-pointer" data-edit="map" aria-label="Open a map" title="Open another map">${fresh}` +
    `<optgroup label="Official maps">${store.official.map(option).join("")}</optgroup>` +
    `<optgroup label="Your maps">${store.custom.map(option).join("")}</optgroup></select>`
  );
}

// The id of the thing the pointer pressed on the map, to select it or pick it up. Takes the press when it hit
// something, or while a piece is carried, so the board pans only from an empty space.
function onPress(event: PointerEvent): boolean {
  if (!draft) return false;
  if (carry) return true;
  const point = boardPoint(event.currentTarget as SVGSVGElement, event.clientX, event.clientY);
  const cell = point ? pointCell(point) : null;
  const id = cell ? thingAt(draft, key(cell.q, cell.r)) : null;
  if (!id || !cell) return false;
  press = { id: id, cell: cell, x: event.clientX, y: event.clientY };
  document.addEventListener("pointermove", onPressMove);
  document.addEventListener("pointerup", onPressUp);
  document.addEventListener("pointercancel", endPress);

  return true;
}

// A press that moves picks the thing up.
function onPressMove(event: PointerEvent): void {
  if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) <= CLICK_SLACK) return;
  const { id, cell } = press;
  endPress();
  startCarry(id, event, cell);
}

// A press that ends where it began selects the thing.
function onPressUp(): void {
  const id = press?.id ?? null;
  endPress();
  if (!id) return;
  picked = id;
  say("", false);
  render();
}

// Starts carrying a piece from the palette.
function onPointerDown(event: PointerEvent): void {
  const item = (event.target as Element).closest<HTMLElement>("[data-piece]");
  if (!item || !draft || item.dataset.used === "true" || event.button !== 0) return;
  event.preventDefault();
  endCarry();
  startCarry(item.dataset.piece as string, event, null);
}

// R turns, F flips, Delete removes, the arrows move a terrain piece, Esc lets go, Ctrl+Z or Cmd+Z takes the last
// change back. Keys are left alone on another tab, while a dialog is open or a field has the focus.
function onKey(event: KeyboardEvent): void {
  const typing = event.target instanceof Element && event.target.matches("input, select, textarea");
  if (!root || root.hidden || !draft || typing || document.querySelector("dialog[open]")) return;
  const name = event.key.toLowerCase();
  const chord = event.ctrlKey || event.metaKey;
  if (name === "z" && chord && !event.shiftKey) undo();
  else if (chord || event.altKey) return;
  else if (name === "escape" && carry) stopCarry();
  else if (name === "escape" && picked) {
    picked = null;
    render();
  } else if (name === "r" || name === "f") change(name === "r" ? "turn" : "flip");
  else if ((name === "delete" || name === "backspace") && !carry) change("remove");
  else if (NUDGES[event.key] && picked && !carry) nudge(NUDGES[event.key]);
  else return;
  event.preventDefault();
}

// Follows the pointer with the carried thing. On another tab it is let go.
function onCarryMove(event: PointerEvent): void {
  if (!carry) return;
  if (root.hidden) return stopCarry();
  const before = carry.aimed;
  track(event);
  aim();
  if (carry.aimed !== before) render();
}

// Puts the carried thing down where the pointer is. A click on the palette keeps it in hand instead, so the next
// click on the map puts it down. Let go off the map, or where it does not fit, a held piece goes back. A piece in
// hand stays there through a click off the map, so the buttons around the map still work.
function onCarryUp(event: PointerEvent): void {
  if (!carry) return;
  track(event);
  aim();
  const click = Math.hypot(event.clientX - carry.x, event.clientY - carry.y) <= CLICK_SLACK;
  if (carry.held && click && !carry.placed) {
    carry.held = false;
    render();

    return;
  }
  if (carry.point && carry.edit?.map) return commit(carry.edit, carry.tile);
  if (carry.point) say(carry.edit?.note ?? "", true);
  if (carry.held) stopCarry();
  else if (carry.point) render();
}

// Works out where the carried thing goes for the pointer as it is: the spaces to draw there and the change a drop
// makes. A terrain piece goes to the cell under the pointer, anything else to the nearest of its spots.
function aim(): void {
  if (!carry || !draft) return;
  const kind = kindOf(carry.id);
  const point = carry.point;
  if (!point) {
    carry.aimed = "";
    carry.hexes = [];
    carry.edit = null;

    return;
  }
  if (kind === "piece") {
    const cell = pointCell(point);
    const turned = rotate(carry.grip.q, carry.grip.r, carry.rot);
    const to = { q: cell.q - turned.q, r: cell.r - turned.r, rot: carry.rot };
    const aimed = `${carry.tile} ${to.q} ${to.r} ${to.rot}`;
    if (aimed === carry.aimed) return;
    carry.aimed = aimed;
    carry.hexes = placeHexes({ tile: carry.tile, ...to }, -1);
    carry.edit = putPiece(draft, carry.tile, to, !pinned);

    return;
  }
  const shape = carry.shape;
  const far = (entry: { x: number; y: number }): number =>
    Math.hypot(entry.x - point.x, entry.y - point.y);
  const near = carry.spots
    .filter((entry) => kind !== "overlay" || entry.shape === shape)
    .reduce((best, entry) => (far(entry) < far(best) ? entry : best));
  const aimed = `${carry.spots.indexOf(near)} ${carry.flipped}`;
  if (aimed === carry.aimed) return;
  const put = putSpot(draft, carry.id, near.spot);
  carry.aimed = aimed;
  carry.edit = carry.flipped && put.map ? flip(put.map, carry.id) : put;
  carry.hexes = carry.edit.map ? thingHexes(carry.edit.map, carry.id) : near.spot.hexes;
}

// The analysis of a map, or the reason it has none. Kept by map, as every redraw asks for the same one again.
function analysisOf(map: MapDef): { analysis: MapAnalysis | null; problem: string } {
  const name = JSON.stringify(map);
  const known = analyses.get(name);
  if (known) return known;
  const made = { analysis: null as MapAnalysis | null, problem: "" };
  try {
    made.analysis = analyzeMap(map);
  } catch (error) {
    made.problem = reason(error);
  }
  if (analyses.size >= KEPT_ANALYSES) analyses.clear();
  analyses.set(name, made);

  return made;
}

// The map built for drawing, or null when it cannot be built.
function built(map: MapDef): GameMap | null {
  try {
    return buildMap(map);
  } catch {
    return null;
  }
}

// Turns, flips or removes the carried thing, or else the selected one.
function change(what: "turn" | "flip" | "remove"): void {
  if (!draft) return;
  if (carry) {
    const kind = kindOf(carry.id);
    const other = PIECES[carry.tile]?.other;
    const shapes = [...new Set(carry.spots.map((entry) => entry.shape))];
    say("", false);
    if (what === "turn" && kind === "piece") carry.rot = (carry.rot + 1) % 6;
    else if (what === "turn" && kind === "overlay")
      carry.shape = shapes[(shapes.indexOf(carry.shape) + 1) % shapes.length];
    else if (what === "turn") say(`${pieceName(carry.id)} turns by itself to fit its spot.`, false);
    else if (what === "flip" && kind === "piece" && other) carry.tile = other;
    else if (what === "flip" && (kind === "end" || kind === "tavern"))
      carry.flipped = !carry.flipped;
    else if (what === "flip") say(`${pieceName(carry.id)} has one side.`, true);
    aim();
    render();

    return;
  }
  if (!picked) return;
  const edit =
    what === "turn"
      ? turn(draft, picked)
      : what === "flip"
        ? flip(draft, picked)
        : remove(draft, picked);
  if (edit.map) return commit(edit, what === "flip" ? (PIECES[picked]?.other ?? picked) : picked);
  say(edit.note, true);
  render();
}

// Makes a change to the map being edited. The map before it is kept for Undo when the change moved something,
// and `id` stays selected.
function commit(edit: Edit, id: string): void {
  if (!draft || !edit.map) return;
  const before = JSON.stringify(draft);
  if (JSON.stringify(edit.map) !== before) history.push(before);
  draft = edit.map;
  picked = thingHexes(draft, id).length > 0 ? id : null;
  if (kindOf(id) === "end") pinned = true;
  say(edit.note, false);
  stopCarry();
}

// Lets go of the carried thing without a redraw.
function endCarry(): void {
  carry = null;
  document.removeEventListener("pointermove", onCarryMove);
  document.removeEventListener("pointerup", onCarryUp);
  document.removeEventListener("pointercancel", stopCarry);
  document.body.classList.remove("dragging");
}

function endPress(): void {
  press = null;
  document.removeEventListener("pointermove", onPressMove);
  document.removeEventListener("pointerup", onPressUp);
  document.removeEventListener("pointercancel", endPress);
}

// Moves the selected terrain piece one space the way the arrow key points on the screen.
function nudge(way: [number, number]): void {
  const placement = draft?.placements.find((entry) => entry.tile === picked);
  const svg = root.querySelector<SVGSVGElement>("#map-board");
  if (!draft || !placement || !svg) return;
  const by = rotate(way[0], way[1], -boardTurn(svg) / 2);
  const to = { q: placement.q + by.q, r: placement.r + by.r, rot: placement.rot };
  const edit = putPiece(draft, placement.tile, to, false);
  if (edit.map) return commit(edit, placement.tile);
  say(edit.note, true);
  render();
}

// Shows a map in the editor, with nothing selected and nothing to undo.
function open(map: MapDef): void {
  endCarry();
  draft = copy(map);
  picked = null;
  pinned = map.placements.length > 1;
  history = [];
  say("", false);
}

// Sets what the bar under the board says about an edit, in place of what the last button said. `bad` marks an
// edit that was not made.
function say(text: string, bad: boolean): void {
  notice = text;
  misfit = bad;
  status = "";
}

// Picks a thing up: from the palette, or from the map when `cell` is the space of it that was pressed.
function startCarry(id: string, event: PointerEvent, cell: Axial | null): void {
  if (!draft) return;
  const kind = kindOf(id);
  const placement = draft.placements.find((entry) => entry.tile === id);
  const spots =
    kind === "piece"
      ? []
      : spotsFor(draft, id).map((spot) => ({
          spot: spot,
          ...hexCenter(spot.hexes),
          shape: shapeOf(spot.hexes),
        }));
  if (kind !== "piece" && spots.length === 0) {
    say(
      kind === "tavern"
        ? "The hero tavern lies against the first large tile after the start. Add one first."
        : `${pieceName(id)} fits nowhere on this map.`,
      true,
    );
    render();

    return;
  }
  const lying = cell ? thingHexes(draft, id) : [];
  carry = {
    id: id,
    tile: id,
    placed: cell !== null,
    rot: placement?.rot ?? 0,
    grip:
      placement && cell
        ? rotate(cell.q - placement.q, cell.r - placement.r, -placement.rot)
        : kind === "piece"
          ? pivot(id)
          : { q: 0, r: 0 },
    spots: spots,
    shape: lying.length > 0 && kind === "overlay" ? shapeOf(lying) : (spots[0]?.shape ?? ""),
    flipped: false,
    point: null,
    aimed: "",
    hexes: [],
    edit: null,
    held: true,
    x: event.clientX,
    y: event.clientY,
  };
  picked = cell ? id : null;
  say("", false);
  document.addEventListener("pointermove", onCarryMove);
  document.addEventListener("pointerup", onCarryUp);
  document.addEventListener("pointercancel", stopCarry);
  document.body.classList.add("dragging");
  // The first redraw makes room around the map, the second draws the piece where the pointer is on that view.
  render();
  track(event);
  aim();
  render();
}

// Lets go of the carried thing: it goes back where it was.
function stopCarry(): void {
  endCarry();
  render();
}

// Notes where the pointer is on the board, or that it is off it or over the buttons on it.
function track(event: PointerEvent): void {
  if (!carry) return;
  const svg = root.querySelector<SVGSVGElement>("#map-board");
  const covered = event.target instanceof Element && event.target.closest(".zoom");
  carry.point = svg && !covered ? boardPoint(svg, event.clientX, event.clientY) : null;
}

// Takes back the last change to the pieces of the map being edited. Its name and where it is saved stay.
function undo(): void {
  const last = history.pop();
  if (!last || !draft) return;
  draft = {
    ...(JSON.parse(last) as MapDef),
    id: draft.id,
    name: draft.name,
    official: draft.official,
  };
  picked = null;
  say("", false);
  stopCarry();
}

// The pieces under the board: every physical piece by module, greyed out once on the map.
function renderPalette(map: MapDef | null): string {
  if (!map) return "";
  const used = new Set([
    ...map.placements.flatMap((placement) => [placement.tile, PIECES[placement.tile].other ?? ""]),
    ...(map.overlays ?? []).map((overlay) => overlay.tile),
    ...(map.tavern ? [TAVERN] : []),
  ]);
  const groups = PALETTE.map(({ group, pieces }) => {
    const items = pieces.map((piece) => {
      const on = used.has(piece);
      const other = PIECES[piece]?.other;
      const held = carry?.id === piece && !carry.placed;
      const name = other ? `${piece}/${other}` : piece === TAVERN ? "Tavern" : pieceName(piece);
      const how = on
        ? "On the map. Drag it there to move it, click it to turn or remove it."
        : "Drag it onto the map, or click it and then click the map. R turns it, F flips it.";

      return `<button type="button" class="${on ? "cursor-not-allowed used" : "cursor-grab"}${held ? " on" : ""}" data-piece="${piece}" data-used="${on}" title="${esc(`${other ? `Tile ${name}` : pieceName(piece)}. ${how}`)}">${thumb(piece === TAVERN ? TAVERN_PIECE : piece)}<span>${esc(name)}</span></button>`;
    });

    return `<div class="group"><h3>${group}</h3><div class="palette">${items.join("")}</div></div>`;
  });

  return `<div class="trayrow" data-scroll="pieces">${groups.join("")}</div>`;
}

// Plays the map with the bots of the generator's seat check and reports how evenly the seats win.
async function runTest(map: MapDef): Promise<void> {
  const key = JSON.stringify(map);
  const problems = checkMap(map);
  if (problems.length > 0) {
    test = { map: key, text: `Not tested: ${problems.join(" ")}` };
    render();

    return;
  }
  testing = true;
  render();
  const sets = new Set(map.placements.map((placement) => PIECES[placement.tile].set));
  try {
    const made = await call<{ summary: BatchSummary }>("POST", "/api/sims", {
      map: map,
      bots: SEAT_BOTS,
      games: SEAT_GAMES,
      seed: Math.floor(Math.random() * MAX_SEED),
      caves: true,
      heroes: map.tavern !== undefined || sets.has("heroes"),
      muisca: (map.overlays ?? []).length > 0 || sets.has("muisca"),
    });
    const rates = made.summary.seats.map((seat) => seat.winRate);
    const gap = Math.max(...rates) - Math.min(...rates);
    const wins = rates.map((rate) => `${Math.round(rate * 100)}%`).join(", ");
    const verdict =
      made.summary.unfinished > 0
        ? `${made.summary.unfinished} games stalled`
        : seatsEven(gap, SEAT_GAMES)
          ? "fair"
          : "unfair";
    test = {
      map: key,
      text: `Seats 1 to 3 win ${wins}: gap ${gap.toFixed(2)}, ${verdict}. Saved under Simulate.`,
    };
  } catch (error) {
    test = { map: key, text: `Not tested: ${reason(error)}` };
  }
  testing = false;
  render();
}

// A small picture of a piece for the palette, one hexagon per space.
function thumb(piece: string): string {
  const size = 5;
  const corners = [0, 1, 2, 3, 4, 5].map((corner) => {
    const angle = (Math.PI / 180) * (60 * corner - 30);

    return [size * Math.cos(angle), size * Math.sin(angle)];
  });
  const cells = PIECES[piece].hexes.map((hex) => ({ hex: hex, ...toPixel(hex.q, hex.r, size) }));
  const xs = cells.map((cell) => cell.x);
  const ys = cells.map((cell) => cell.y);
  const box = [
    Math.min(...xs) - size,
    Math.min(...ys) - size,
    Math.max(...xs) - Math.min(...xs) + size * 2,
    Math.max(...ys) - Math.min(...ys) + size * 2,
  ];
  const shapes = cells.map(
    (cell) =>
      `<polygon points="${corners.map(([dx, dy]) => `${(cell.x + dx).toFixed(1)},${(cell.y + dy).toFixed(1)}`).join(" ")}" fill="${terrainFill(cell.hex.t)}" stroke="#000" stroke-width="0.6"/>`,
  );

  return `<svg viewBox="${box.map((value) => value.toFixed(1)).join(" ")}" aria-hidden="true">${shapes.join("")}</svg>`;
}
