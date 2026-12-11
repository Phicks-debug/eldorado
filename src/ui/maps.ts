// The maps screen: browse official and custom maps, build a map piece by piece, generate one, and read its analysis.
import { MAX_SEED } from "../engine/game.ts";
import { toPixel } from "../engine/hex.ts";
import { PIECES, buildMap, checkMap } from "../engine/map.ts";
import type { Hex, MapDef, Placement } from "../engine/map.ts";
import { analyzeMap } from "../mapgen/analyze.ts";
import type { MapAnalysis, MapLayers } from "../mapgen/analyze.ts";
import {
  SEAT_BOTS,
  SEAT_GAMES,
  endOptions,
  joinOptions,
  overlayOptions,
  seatsEven,
  tavernOptions,
} from "../mapgen/generate.ts";
import type { BatchSummary } from "../sim/run.ts";
import type { GeneratedMap, Style } from "../mapgen/generate.ts";
import { call, esc } from "./api.ts";
import { boardHtml, hexCenter, renderBoard, terrainFill } from "./board.ts";
import type { BoardMark, LayerCell } from "./board.ts";
import {
  button,
  checkbox,
  confirmChoice,
  details,
  field,
  hover,
  listButton,
  numberInput,
  readNumber,
  redraw,
  select,
  table,
  textInput,
  tr,
} from "./components.ts";
import { openNewGame, showTab } from "./main.ts";
import { allMaps, isSaved, refreshMaps, store } from "./store.ts";

// Names of the expansion pieces, from the component lists in research/muisca.md 2 and 5 and heroes-hexes.md 1.
const PIECE_NAMES: Record<string, string> = {
  tavern_village: "Hero tavern, village side",
  tavern_rubble: "Hero tavern, rubble side",
  skull_strip: "Skull strip",
  mountain_pass_rubble: "Mountain pass, rubble",
  mountain_pass_basecamp: "Mountain pass, base camp",
  river_a: "River A",
  river_b: "River B",
  river_c: "River C, skulls",
  lake_a: "Lake",
  lake_skulls: "Lake, skulls",
  whirlpool: "Whirlpool",
  swamp_small_1: "Swamp tile 1",
  swamp_small_2: "Swamp tile 2",
  swamp_strip: "Swamp strip",
  shrine_yellow: "Yellow shrine",
  shrine_green: "Green shrine",
  shrine_blue: "Blue shrine",
  shrine_purple_face_1: "Purple shrine",
};
// The Dangers & Muisca skull piece joins the route like a terrain piece (M 4.1).
const SKULL_STRIP = "skull_strip";
// Pieces the editor can add: base game tiles and strips, the Heroes & Hexes tiles, then the skull piece.
const TILES = [
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
  "L",
  "M",
  "N",
  "O",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "U",
  "V",
  "W",
  "X",
  SKULL_STRIP,
];

// Dangers & Muisca pieces the editor can lay on top of a terrain piece.
const OVERLAYS = Object.values(PIECES)
  .filter((piece) => piece.kind === "overlay" && piece.id !== SKULL_STRIP)
  .map((piece) => piece.id);

// The Pieces palette: every physical piece by module. A two-sided tile is named by the side placed first; F flips it.
const PALETTE: { group: string; pieces: string[] }[] = [
  { group: "Base game", pieces: ["C", "E", "G", "I", "K", "M", "O", "Q"] },
  { group: "Heroes &amp; Hexes", pieces: ["S", "U", "W", "tavern_village"] },
  { group: "Dangers &amp; Muisca", pieces: [SKULL_STRIP, ...OVERLAYS] },
];
// The other side of the hero tavern, which the piece list keeps as two pieces.
const TAVERN_SIDES: Record<string, string> = {
  tavern_village: "tavern_rubble",
  tavern_rubble: "tavern_village",
};
// Drop spots that get a score label: the best few, so a small piece with a hundred spots does not bury the map. Every
// spot still snaps, and the report shows the score of the one under the pointer.
const LABELED = 7;
// How close, in board units, the pointer must come to a drop spot's centre to pick it.
const SNAP = 160;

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

// Editor selects whose option value is the option text instead of its index.
const NAMED = ["side", "tavernSide"];

interface DropSpot {
  def: MapDef;
  analysis: MapAnalysis;
  // The spaces the piece adds or changes, for the see-through piece and the score label.
  hexes: Hex[];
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
// The Dangers & Muisca piece the editor adds next, and the terrain piece it goes on.
const overlayPick = { tile: OVERLAYS[0], on: 1 };

let root: HTMLElement;
let draft: MapDef | null = null;
// True while the server builds a map. The screen takes no input until the answer is in.
let generating = false;
let layer = LAYERS[0];
// The left column: the map lists, or the pieces to drag onto the map.
let left: "maps" | "pieces" = "maps";
// The piece being dragged from the palette, its turn, every legal spot with the map it would make, and the spot
// under the pointer (-1 for none).
let drag: { piece: string; rot: number; spots: DropSpot[]; hover: number } | null = null;
// The last bot test, for the map it ran on.
let test: { map: string; text: string } | null = null;
let testing = false;
let status = "";
// False when the status line reports something that worked.
let failed = true;

// Mounts the maps screen.
export function mountMaps(element: HTMLElement): void {
  root = element;
  root.addEventListener("click", (event) => void onClick(event));
  root.addEventListener("change", onChange);
  root.addEventListener("pointerdown", onPointerDown);
}

// Called when the tab is shown.
export function showMaps(): void {
  if (!draft && store.picked) draft = copy(store.picked);
  render();
}

function copy(map: MapDef): MapDef {
  return JSON.parse(JSON.stringify(map)) as MapDef;
}

// Dangers & Muisca pieces not yet on the map. The box holds one of each.
function freeOverlays(map: MapDef): string[] {
  const used = (map.overlays ?? []).map((overlay) => overlay.tile);

  return OVERLAYS.filter((id) => !used.includes(id));
}

// Tiles not yet used, leaving out the other side of every physical piece already on the map.
function freeTiles(placements: Placement[], except: number): string[] {
  const used = new Set<string>();
  placements.forEach((placement, index) => {
    if (index === except) return;
    used.add(placement.tile);
    const other = PIECES[placement.tile].other;
    if (other) used.add(other);
  });

  return TILES.filter((tile) => !used.has(tile));
}

async function onClick(event: Event): Promise<void> {
  const target = (event.target as Element).closest("[data-do]") as HTMLElement | null;
  if (!target) return;
  const what = target.dataset.do as string;
  status = "";
  failed = true;

  if (what === "left") {
    left = target.dataset.value === "pieces" ? "pieces" : "maps";
    render();

    return;
  }
  if (what === "test" && draft) {
    await runTest(draft);

    return;
  }
  if (what === "pick") {
    const map = allMaps().find((entry) => entry.id === target.dataset.value);
    if (map) {
      draft = copy(map);
      store.picked = map;
    }
  } else if (what === "blank") {
    draft = {
      id: `custom-${Date.now()}`,
      name: "My map",
      placements: [{ tile: "B", q: 0, r: 0, rot: 0 }],
      end: { side: "jungle", q: 0, r: 0, rot: 0 },
    };
    addPiece();
    left = "pieces";
  } else if (what === "drop" && draft && draft.placements.length > 1) {
    draft.placements.pop();
    fixEnd(draft);
  } else if (what === "overlay-add" && draft && draft.placements.length > 1) {
    const on = Math.min(overlayPick.on, draft.placements.length - 1);
    const tile = nextOverlay(draft);
    const options = tile ? overlayOptions(draft, tile, on) : [];
    if (options.length === 0) status = "That piece does not fit on that terrain piece.";
    else draft.overlays = [...(draft.overlays ?? []), options[0]];
  } else if (what === "overlay-drop" && draft?.overlays) {
    draft.overlays.splice(Number(target.dataset.value), 1);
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
      draft = store.picked ? copy(store.picked) : null;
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
      draft = {
        ...made.def,
        id: `custom-${Date.now()}`,
        name: `${STYLES.find((entry) => entry.value === asked.style)?.label ?? "Generated"} map ${asked.seed}${asked.heroes ? " (Heroes & Hexes)" : ""}${asked.muisca ? " (Dangers & Muisca)" : ""}`,
      };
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

function addPiece(): void {
  if (!draft) return;
  for (const tile of freeTiles(draft.placements, -1)) {
    for (let rot = 0; rot < 6; rot++) {
      const options = joinOptions(draft.placements, tile, rot);
      if (options.length > 0) {
        draft.placements.push(options[0]);
        fixEnd(draft);

        return;
      }
    }
  }
  status = "No free piece fits here.";
}

// Keeps El Dorado, the tavern and the Dangers & Muisca pieces on legal spots after the terrain pieces changed.
function fixEnd(map: MapDef): void {
  const options = endOptions(map.placements);
  const same = options.find(
    (option) => option.q === map.end.q && option.r === map.end.r && option.rot === map.end.rot,
  );
  if (!same && options[0]) map.end = { ...options[0], side: map.end.side };
  fixTavern(map);
  fixOverlays(map);
}

// Drops Dangers & Muisca pieces that no longer lie on the terrain after the pieces changed.
function fixOverlays(map: MapDef): void {
  if (!map.overlays) return;
  const kept: Placement[] = [];
  for (const overlay of map.overlays) {
    const fits = map.placements.some(
      (_, index) =>
        index > 0 &&
        overlayOptions({ ...map, overlays: kept }, overlay.tile, index).some(
          (option) =>
            option.q === overlay.q && option.r === overlay.r && option.rot === overlay.rot,
        ),
    );
    if (fits) kept.push(overlay);
  }
  map.overlays = kept;
}

// Keeps the hero tavern on a legal spot after the pieces changed, or drops it when none is left.
function fixTavern(map: MapDef): void {
  if (!map.tavern) return;
  const tavern = map.tavern;
  const options = tavernOptions(map.placements, map.end);
  if (
    options.some(
      (option) => option.q === tavern.q && option.r === tavern.r && option.rot === tavern.rot,
    )
  )
    return;
  if (options[0]) map.tavern = { ...options[0], side: tavern.side };
  else delete map.tavern;
}

// The Dangers & Muisca piece the editor adds next: the picked one while it is still free, else the first free one.
function nextOverlay(map: MapDef): string | undefined {
  const free = freeOverlays(map);

  return free.includes(overlayPick.tile) ? overlayPick.tile : free[0];
}

// The name of a piece as the editor shows it: a tile letter, or the name of an expansion piece.
function pieceName(id: string): string {
  return PIECE_NAMES[id] ?? id;
}

// The terrain piece a placed Dangers & Muisca piece lies on.
function overlayPiece(map: MapDef, overlay: Placement): number {
  const others = (map.overlays ?? []).filter((entry) => entry !== overlay);
  const found = map.placements.findIndex(
    (_, index) =>
      index > 0 &&
      overlayOptions({ ...map, overlays: others }, overlay.tile, index).some(
        (option) => option.q === overlay.q && option.r === overlay.r && option.rot === overlay.rot,
      ),
  );

  return Math.max(1, found);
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

function onChange(event: Event): void {
  const target = event.target as HTMLInputElement | HTMLSelectElement;
  readGenerator();
  if (target.dataset.edit === "style") {
    render();

    return;
  }
  if (target.dataset.edit === "layer") {
    layer = LAYERS.find((entry) => entry.value === target.value) ?? LAYERS[0];
    render();

    return;
  }
  if (!draft || !target.dataset.edit) return;
  status = "";
  failed = true;
  if (target.dataset.edit === "name") draft.name = target.value;
  else if (target.dataset.edit === "overlayTile") overlayPick.tile = target.value;
  else if (target.dataset.edit === "overlayOn") overlayPick.on = Number(target.value) + 1;
  else if (target.dataset.edit?.startsWith("overlay:") && draft.overlays) {
    const at = Number(target.dataset.edit.slice(8));
    const others = draft.overlays.filter((_, index) => index !== at);
    const piece = overlayPiece(draft, draft.overlays[at]);
    const option = overlayOptions({ ...draft, overlays: others }, draft.overlays[at].tile, piece)[
      Number(target.value)
    ];
    if (option) draft.overlays[at] = option;
  } else if (target.dataset.edit === "side") draft.end.side = target.value as "jungle" | "water";
  else if (target.dataset.edit === "end") {
    draft.end = { ...endOptions(draft.placements)[Number(target.value)], side: draft.end.side };
    fixTavern(draft);
    fixOverlays(draft);
  } else if (target.dataset.edit === "tavernSide" && draft.tavern)
    draft.tavern.side = target.value as "village" | "rubble";
  else if (target.dataset.edit === "tavern") {
    const option = tavernOptions(draft.placements, draft.end)[Number(target.value) - 1];
    if (option) draft.tavern = { ...option, side: draft.tavern?.side ?? "village" };
    else delete draft.tavern;
  }
  if (target.dataset.edit !== "name") render();
  else root.querySelector(".status")?.replaceChildren();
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
  const list = (title: string, maps: MapDef[]): string =>
    `<h3>${title}</h3><div class="list">${
      maps
        .map((map) =>
          listButton(
            `${esc(map.name)}${map.official && map.difficulty && map.difficulty !== "none printed" ? ` <span class="note">${esc(map.difficulty)}</span>` : ""}${isSaved(map) ? "" : ` <span class="note">not saved</span>`}`,
            "pick",
            map.id,
            draft?.id === map.id,
          ),
        )
        .join("") || `<p class="note">None yet.</p>`
    }</div>`;

  let analysis: MapAnalysis | null = null;
  let problem = "";
  if (draft) {
    try {
      analysis = analyzeMap(draft);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }

  redraw(
    root,
    `<div class="split"><div data-scroll="maps"><div class="row">${leftTab("maps", "Maps")}${leftTab("pieces", "Pieces")}</div>` +
      (left === "pieces"
        ? renderPalette(draft)
        : `${list("Official maps", store.official)}${list("Your maps", store.custom)}` +
          `<h3>Build</h3><div class="row">${button("New empty map", { act: "blank" })}</div>` +
          `<h3>${hover("Generate", GENERATE_NOTE)}</h3>` +
          `<div class="row">${field(hover("Style", styleHint()), select(`data-edit="style"`, STYLES, generator.style))}</div>` +
          details(
            "generate-advanced",
            "Advanced",
            `<div class="row">${field("Seed", numberInput("seed", generator.seed, 0, MAX_SEED))}${field("Tries", numberInput("attempts", generator.attempts, 10, 2000))}</div>` +
              `<div class="row">${field(hover("Rounds", "Aim for a game of about this many rounds. 0 keeps the style's own length."), numberInput("targetRounds", generator.targetRounds, 0, 30))}</div>`,
            "legend",
          ) +
          `<div class="row">${checkbox("gen-heroes", "Heroes &amp; Hexes tiles and tavern", generator.heroes)}</div>` +
          `<div class="row">${checkbox("gen-muisca", "Dangers &amp; Muisca pieces", generator.muisca, "Both mountain passes, two rapids pieces, one swamp and the four shrines. A piece that fits nowhere is left out.")}</div>` +
          `<div class="row">${button(generating ? "Generating…" : "Generate map", { act: "generate", disabled: generating })}</div>`) +
      `</div>` +
      `<section class="board-wrap"><div class="corner">${field("Layer", select(`data-edit="layer"`, LAYERS, layer.value))}` +
      `${details("layer", "About", `<p>${layer.hint ? `${layer.hint} ` : ""}${ROUTE_NOTE}</p>`, "legend")}</div>` +
      `${boardHtml("map-board")}</section>` +
      `<div data-scroll="editor">${draft ? renderEditor(draft, analysis, problem, drag && drag.hover >= 0 ? drag.spots[drag.hover].analysis : null) : `<p class="note">Pick a map.</p>${statusLine()}`}</div></div>`,
  );

  if (draft && !problem) {
    const map = buildMap(draft);
    renderBoard(root.querySelector("#map-board") as SVGSVGElement, {
      map: map,
      pieces: [],
      highlights: new Set(),
      route: analysis?.routes.strong?.path,
      blockades: map.spots.map(() => ({ number: 0, terrain: "rubble", cost: 0, owner: null })),
      blockadeTargets: new Set(),
      caves: {},
      layer: layerCells(analysis),
      marks: dropMarks(analysis),
      onHex: null,
      onBlockade: null,
    });
  }
}

function renderEditor(
  map: MapDef,
  analysis: MapAnalysis | null,
  problem: string,
  preview: MapAnalysis | null,
): string {
  const last = map.placements.length - 1;
  const ends = endOptions(map.placements);
  const endIndex = ends.findIndex(
    (option) => option.q === map.end.q && option.r === map.end.r && option.rot === map.end.rot,
  );
  const pick = (edit: string, options: string[], value: number | string): string =>
    select(
      `data-edit="${edit}"`,
      options.map((option, index) => ({
        value: NAMED.includes(edit) ? option : String(index),
        label: edit === "tile" ? pieceName(option) : option,
      })),
      String(value),
    );
  const tavernSpots = tavernOptions(map.placements, map.end);
  const tavernIndex = map.tavern
    ? tavernSpots.findIndex(
        (option) =>
          option.q === map.tavern?.q &&
          option.r === map.tavern?.r &&
          option.rot === map.tavern?.rot,
      ) + 1
    : 0;
  const tavern =
    `<div class="row">Hero tavern ${pick("tavern", ["none", ...tavernSpots.map((_, index) => `spot ${index + 1} of ${tavernSpots.length}`)], tavernIndex)}` +
    `${map.tavern ? ` side ${pick("tavernSide", ["village", "rubble"], map.tavern.side)}` : ""}</div>`;

  const placed = (map.overlays ?? [])
    .map((overlay, at) => {
      const others = (map.overlays ?? []).filter((_, index) => index !== at);
      const piece = overlayPiece(map, overlay);
      const options = overlayOptions({ ...map, overlays: others }, overlay.tile, piece);
      const index = options.findIndex(
        (option) => option.q === overlay.q && option.r === overlay.r && option.rot === overlay.rot,
      );

      return (
        `<div class="row tight"><span class="grow">${esc(pieceName(overlay.tile))} on ${esc(pieceName(map.placements[piece].tile))}</span>` +
        pick(
          `overlay:${at}`,
          options.map((_, spot) => `spot ${spot + 1} of ${options.length}`),
          Math.max(0, index),
        ) +
        `${button("Remove", { act: "overlay-drop", value: String(at) })}</div>`
      );
    })
    .join("");
  const free = freeOverlays(map);
  const adder =
    free.length > 0 && last > 0
      ? `<div class="row">${select(
          `data-edit="overlayTile"`,
          free.map((id) => ({ value: id, label: pieceName(id) })),
          nextOverlay(map) ?? "",
        )} on ` +
        pick(
          "overlayOn",
          map.placements
            .slice(1)
            .map((placement, index) => `${index + 2}: ${pieceName(placement.tile)}`),
          Math.min(overlayPick.on, last) - 1,
        ) +
        `${button("Lay on top", { act: "overlay-add" })}</div>`
      : "";
  const overlays = adder || placed ? `<h3>Dangers &amp; Muisca pieces</h3>${adder}${placed}` : "";
  // Only a map on the server can be deleted.
  const saved = store.saved.has(map.id);

  const pieces = map.placements
    .map((placement, index) => `${pieceName(placement.tile)}${index < last ? "" : " (last)"}`)
    .join(" → ");

  let report = problem ? `<p class="warn">${esc(problem)}</p>` : "";
  if (analysis) {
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
    const parts = analysis.parts.map((part) => {
      const now = `${part.score}/${part.max}`;
      const next = preview?.parts.find((entry) => entry.name === part.name);
      const after = next ? `${next.score}/${next.max}` : now;

      return tr([
        hover(esc(part.name), part.note),
        after === now ? now : `<span class="was">${now}</span> ${after}`,
      ]);
    });
    const shown = preview ?? analysis;
    const score = preview
      ? `Balance <span class="was">${analysis.score}</span> ${preview.score}/100`
      : `Balance ${analysis.score}/100`;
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
    report +=
      `<h3>${hover(score, BALANCE_NOTE)}: ${preview ? "if dropped here" : shown.difficulty}, about ${shown.predictedRounds.toFixed(1)} rounds</h3>` +
      table(["Part", "Points"], parts) +
      `<div class="row">${button(testing ? "Testing…" : `Test with ${SEAT_GAMES} bot games`, { act: "test", disabled: testing, title: "Plays the map with the generator's seat check and saves the run under Simulate." })}<span class="note">${esc(testNote)}</span></div>` +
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
      );
  }

  return (
    `<h3>${map.official ? "Official map" : "Custom map"}</h3>` +
    `<div class="row">${textInput(`data-edit="name"`, map.name, map.official === true)}</div>` +
    `<p class="note">${esc(pieces)}</p>` +
    `<div class="row">${button("Remove last piece", { act: "drop", disabled: last < 1 })}</div>` +
    `<div class="row">El Dorado at ${pick(
      "end",
      ends.map((_, index) => `corner ${index + 1}`),
      Math.max(0, endIndex),
    )} entry ${pick("side", ["jungle", "water"], map.end.side)}</div>` +
    tavern +
    overlays +
    `<div class="row">${button("Play this map", { act: "play", kind: "primary" })}${button("Simulate", { act: "simulate" })}` +
    `${button(map.official ? "Save a copy" : "Save", { act: "save" })}${saved ? button("Delete", { act: "delete" }) : ""}</div>` +
    `${statusLine()}${report}`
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

// The line under the editor buttons. It is always there, so a message does not push the report down.
function statusLine(): string {
  return `<p class="status ${failed ? "warn" : "note"}">${esc(status)}</p>`;
}

// What the chosen generator style aims for, for the hover on its label.
function styleHint(): string {
  return STYLES.find((entry) => entry.value === generator.style)?.hint ?? "";
}

// The marks the board draws while a piece is dragged: the score the best legal spots would give, red when worse than
// now, and the piece itself at the spot under the pointer.
function dropMarks(analysis: MapAnalysis | null): BoardMark[] {
  if (!drag) return [];
  const now = analysis?.score ?? 0;
  const best = drag.spots
    .map((spot) => spot.analysis.score)
    .toSorted((a, b) => b - a)
    .slice(0, LABELED);
  const cut = best[best.length - 1];
  let labeled = 0;

  return drag.spots.map((spot, index) => {
    const hovered = index === drag?.hover;
    const shown = hovered || (spot.analysis.score >= cut && labeled < LABELED);
    if (shown && !hovered) labeled += 1;

    return {
      hexes: spot.hexes,
      label: shown ? String(spot.analysis.score) : "",
      color: !hovered && spot.analysis.score < now ? "#ff3b30" : "#fff",
      ghost: hovered,
    };
  });
}

// Every legal spot for a piece on the map, with the map it would make and that map's analysis. Spots whose map
// cannot be analysed are left out.
function dropSpots(map: MapDef, piece: string, rot: number): DropSpot[] {
  const kind = PIECES[piece].kind;
  let maps: MapDef[];
  if (kind === "tavern") {
    const side = piece === "tavern_rubble" ? "rubble" : "village";
    maps = tavernOptions(map.placements, map.end).map((option) => ({
      ...map,
      tavern: { ...option, side: side },
    }));
  } else if (kind === "overlay" && piece !== SKULL_STRIP)
    maps = map.placements
      .flatMap((_, index) => (index > 0 ? overlayOptions(map, piece, index) : []))
      .map((option) => ({ ...map, overlays: [...(map.overlays ?? []), option] }));
  else
    maps = joinOptions(map.placements, piece, rot).map((option) =>
      bestEnd({ ...map, placements: [...map.placements, option] }),
    );
  const before = buildMap(map).hexes;
  const spots: DropSpot[] = [];
  for (const def of maps) {
    try {
      const hexes = Object.entries(buildMap(def).hexes)
        .filter(([cell, hex]) => !hex.finish && spaceKey(before[cell]) !== spaceKey(hex))
        .map(([, hex]) => hex);
      if (hexes.length > 0) spots.push({ def: def, analysis: analyzeMap(def), hexes: hexes });
    } catch {
      // A spot whose map breaks a rule of the map check is not offered.
    }
  }

  return spots;
}

// The map with El Dorado on whichever corner after the last piece gives the best balance, and the tavern and the
// Dangers & Muisca pieces kept on legal spots.
function bestEnd(map: MapDef): MapDef {
  let best: { def: MapDef; score: number } | null = null;
  for (const end of endOptions(map.placements)) {
    const def: MapDef = { ...map, end: { ...end, side: map.end.side } };
    fixTavern(def);
    fixOverlays(def);
    try {
      const score = analyzeMap(def).score;
      if (!best || score > best.score) best = { def: def, score: score };
    } catch {
      // A corner whose map breaks a rule of the map check is skipped.
    }
  }

  return best?.def ?? map;
}

// A switch button at the top of the left column.
function leftTab(value: "maps" | "pieces", label: string): string {
  return `<button type="button" class="tab cursor-pointer${left === value ? " on" : ""}" data-do="left" data-value="${value}">${label}</button>`;
}

// Picks the drop spot nearest the pointer, or none when the pointer is off the map or far from every spot.
function onDragMove(event: PointerEvent): void {
  if (!drag) return;
  const svg = root.querySelector<SVGSVGElement>("#map-board");
  const matrix = svg?.getScreenCTM()?.inverse();
  let hover = -1;
  if (svg && matrix) {
    const rect = svg.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    let best = SNAP;
    drag.spots.forEach((spot, index) => {
      const center = hexCenter(spot.hexes);
      const distance = Math.hypot(center.x - point.x, center.y - point.y);
      if (inside && distance < best) {
        best = distance;
        hover = index;
      }
    });
  }
  if (hover === drag.hover) return;
  drag.hover = hover;
  render();
}

// Drops the piece on the spot under the pointer, or puts it back when there is none.
function onDragEnd(): void {
  if (drag && drag.hover >= 0) {
    draft = drag.spots[drag.hover].def;
    status = "";
  }
  stopDrag();
}

// R turns the dragged piece, F flips it to its other side, Escape puts it back.
function onDragKey(event: KeyboardEvent): void {
  if (!drag || !draft) return;
  const key = event.key.toLowerCase();
  if (key === "escape") {
    stopDrag();

    return;
  }
  if (key !== "r" && key !== "f") return;
  event.preventDefault();
  const rot = key === "r" ? (drag.rot + 1) % 6 : drag.rot;
  const piece =
    key === "f" ? (PIECES[drag.piece].other ?? TAVERN_SIDES[drag.piece] ?? drag.piece) : drag.piece;
  drag = { piece: piece, rot: rot, spots: dropSpots(draft, piece, rot), hover: -1 };
  status =
    drag.spots.length === 0 ? `${pieceName(piece)} fits nowhere this way. Press R to turn it.` : "";
  render();
}

// Starts dragging a piece from the palette.
function onPointerDown(event: PointerEvent): void {
  const item = (event.target as Element).closest<HTMLElement>("[data-piece]");
  if (!item || !draft || item.dataset.used === "true" || event.button !== 0) return;
  event.preventDefault();
  const piece = item.dataset.piece as string;
  let rot = 0;
  let spots: DropSpot[] = [];
  for (; rot < 6; rot++) {
    spots = dropSpots(draft, piece, rot);
    if (spots.length > 0 || PIECES[piece].kind === "overlay" || PIECES[piece].kind === "tavern")
      break;
  }
  if (spots.length === 0) {
    status = `${pieceName(piece)} fits nowhere on this map.`;
    failed = true;
    render();

    return;
  }
  drag = { piece: piece, rot: rot % 6, spots: spots, hover: -1 };
  document.addEventListener("pointermove", onDragMove);
  document.addEventListener("pointerup", onDragEnd, { once: true });
  document.addEventListener("pointercancel", stopDrag, { once: true });
  document.addEventListener("keydown", onDragKey);
  document.body.classList.add("dragging");
  render();
}

// The Pieces palette: every physical piece by module, greyed out once on the map.
function renderPalette(map: MapDef | null): string {
  if (!map) return `<p class="note">Pick a map or start a new one first.</p>`;
  const used = new Set([
    ...map.placements.flatMap((placement) => [placement.tile, PIECES[placement.tile].other ?? ""]),
    ...(map.overlays ?? []).map((overlay) => overlay.tile),
    ...(map.tavern ? ["tavern_village"] : []),
  ]);
  const groups = PALETTE.map(({ group, pieces }) => {
    const items = pieces.map((piece) => {
      const on = used.has(piece);
      const other = PIECES[piece].other;

      return `<button type="button" class="${on ? "cursor-not-allowed used" : "cursor-grab"}" data-piece="${piece}" data-used="${on}" title="${on ? "On the map." : "Drag onto the map. R turns it, F flips it."}">${thumb(piece)}<span>${other ? `${piece}/${other}` : piece === "tavern_village" ? "Tavern" : esc(pieceName(piece))}</span></button>`;
    });

    return `<h3>${group}</h3><div class="palette">${items.join("")}</div>`;
  });

  return `<p class="note">Drag a piece onto the map. Numbers show the balance the map gets there.</p>${groups.join("")}`;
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

// What a space is, apart from the piece it belongs to, to tell which spaces a dropped piece adds or changes.
function spaceKey(hex: Hex | undefined): string {
  return hex ? JSON.stringify({ ...hex, piece: 0 }) : "";
}

// Puts the dragged piece away and stops following the pointer.
function stopDrag(): void {
  drag = null;
  document.removeEventListener("pointermove", onDragMove);
  document.removeEventListener("pointerup", onDragEnd);
  document.removeEventListener("pointercancel", stopDrag);
  document.removeEventListener("keydown", onDragKey);
  document.body.classList.remove("dragging");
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
