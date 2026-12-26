// Draws a map as SVG. Used by the play, map and simulation views.
import type { BlockadeState } from "../engine/game.ts";
import { DIRS, key, toPixel } from "../engine/hex.ts";
import type { Axial } from "../engine/hex.ts";
import type { GameMap, Hex } from "../engine/map.ts";
import { COLOR_FILL, button } from "./components.ts";

const SIZE = 20;
const TERRAIN_FILL: Record<string, string> = {
  jungle: "#2c8a4b",
  village: "#cf9d1f",
  water: "#2a78cc",
  rubble: "#868a91",
  basecamp: "#c4432f",
  mountain: "#2b2522",
  start: "#3d3d3d",
  demon: "#7a45ad",
  swamp: "#69783a",
  mist: "#a6afc2",
};
// The peaks drawn on a mountain space, around its centre.
const PEAKS = "M-8,5 L-3,-4 L0,1 L3,-3 L8,5";
// The arrow drawn on a rapids space, pointing east before it is turned to its direction.
const CURRENT = "M-6,0 L6,0 M2,-3.5 L6,0 L2,3.5";
// A board is turned in steps of this angle, twelve to the full circle.
const TURN = Math.PI / 6;
const TURNS = 12;
// How much better another turn must fit before the map leaves the way it is printed.
const TURN_GAIN = 1.03;
// Colours of a map layer: the plain space under it and the tint that shows the value.
const LAYER_BASE = "#161616";
const LAYER_TINT = "#ff3b30";
const ZOOM_IN = 0.8;
// How far the view may zoom, as a share of the width that shows the whole map.
const ZOOM_CLOSEST = 0.12;
const ZOOM_FARTHEST = 2;

export interface BoardPiece {
  cell: string;
  color: string;
  label: string;
  active: boolean;
  // A click on the piece selects it.
  pick?: boolean;
}

export interface BoardView {
  map: GameMap;
  pieces: BoardPiece[];
  highlights: Set<string>;
  blockades: (BlockadeState | null)[];
  blockadeTargets: Set<number>;
  caves: Record<string, number>;
  // A map layer drawn in place of the terrain colours: per cell a strength from 0 to 1 and the text on the space.
  layer?: Record<string, LayerCell> | null;
  // A route drawn as one thin line through the centres of these cells, in order.
  route?: string[];
  // Dragons, Treasures & Mysteries: dragons on the map and the cost text of each treasure token by cell.
  dragons?: { cell: string; color: string; awake: boolean }[];
  treasures?: Record<string, string>;
  // The map editor: lines around groups of spaces, pieces drawn see-through, and spaces drawn faint.
  outlines?: BoardOutline[];
  ghosts?: BoardGhost[];
  faint?: Set<string>;
  // Empty spaces of room kept around the map when it is fitted, so a piece can be put next to it.
  room?: number;
  // Keep the pan and zoom while the map changes shape, as in the map editor. Without it a map that changed is
  // fitted again.
  steady?: boolean;
  // Turn the whole map so it fills the board best, with the start on the left. Fit works the turn out again.
  // A steady board turns in steps of 60 degrees, so a piece looks the same on the map as off it.
  turn?: boolean;
  onHex: ((cell: string) => void) | null;
  onBlockade: ((spot: number) => void) | null;
  // A press on the board. Returning true takes it, so the board does not pan.
  onPress?: (event: PointerEvent) => boolean;
}

// A piece drawn see-through over the map, with a line around it: the piece the pointer carries in the map editor.
export interface BoardGhost {
  hexes: Hex[];
  color: string;
}

// A line around a group of spaces, such as the selected piece in the map editor.
export interface BoardOutline {
  hexes: Axial[];
  color: string;
  width: number;
}

export interface LayerCell {
  strength: number;
  text: string;
}

const handlers = new WeakMap<SVGSVGElement, BoardView>();
// The pan and zoom of each board, by element id and the map shown with its room, or with its turn on a steady
// board. A map that comes back gets its view back. Only the newest KEPT_VIEWS are kept.
const kept = new Map<string, string>();
const KEPT_VIEWS = 60;
// The turn of each turned board, in steps of TURN, by element id and map.
const turned = new Map<string, number>();

// The markup of a board: the svg that `renderBoard` draws into, with its zoom buttons.
export function boardHtml(id: string): string {
  const zoom = (label: string, how: string, title: string): string =>
    button(label, { kind: "quiet", title: title, attrs: `data-zoom="${how}"` });

  return (
    `<svg id="${id}" class="board"></svg>` +
    `<div class="zoom">${zoom("+", "in", "Zoom in")}${zoom("−", "out", "Zoom out")}${zoom("Fit", "fit", "Show the whole map")}</div>`
  );
}

// The board position under a pointer, or null when the pointer is off the board. The position is that of the map
// as printed, whatever the turn of the board, so `pointCell` and `hexCenter` go with it.
export function boardPoint(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  const rect = svg.getBoundingClientRect();
  const matrix = svg.getScreenCTM()?.inverse();
  const inside =
    clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  if (!matrix || !inside) return null;
  const point = new DOMPoint(clientX, clientY).matrixTransform(matrix);
  const back = -boardTurn(svg) * TURN;

  return {
    x: point.x * Math.cos(back) - point.y * Math.sin(back),
    y: point.x * Math.sin(back) + point.y * Math.cos(back),
  };
}

// How far a board is turned clockwise, in steps of 30 degrees.
export function boardTurn(svg: SVGSVGElement): number {
  return Number(svg.dataset.turn ?? 0);
}

// Colour used for a terrain type, shared with the legend.
export function terrainFill(terrain: string): string {
  return TERRAIN_FILL[terrain] ?? "#333";
}

// The centre of a group of spaces in board coordinates, such as a piece being dragged.
export function hexCenter(hexes: Axial[]): { x: number; y: number } {
  const points = hexes.map((hex) => toPixel(hex.q, hex.r, SIZE));

  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  };
}

// The rule of a space in words, as shown when hovering it.
export function hexTitle(hex: Hex): string {
  if (hex.start !== undefined) return `Start ${hex.start}.`;
  if (hex.cave) return "Cave.";
  if (hex.mist)
    return "Face-down valley tile. Nothing may enter it until a piece stops next to it and turns it face up.";
  if (hex.terrain === "mountain") return "Mountain.";
  if (hex.terrain === "demon") {
    const count = hex.demons ?? 1;

    return `${hex.tunnel ? "Tunnel space: the other tunnels on this tile count as next to it. " : "Demon space. "}Draw ${count} curse${count > 1 ? "s" : ""} to enter, no card needed.`;
  }
  if (hex.tavern)
    return `Hero tavern, ${hex.terrain === "rubble" ? "discard 1 card" : "coin 1"}. Stop here once to hire a hero.`;
  const names: Record<string, string> = {
    jungle: "Jungle, machete",
    village: "Village, coin",
    water: "River, paddle",
    rubble: "Rubble, discard cards:",
    basecamp: "Base camp, remove cards:",
  };

  const extras =
    (hex.shrine
      ? ` Shrine: stop here and sacrifice a ${hex.shrine} card for the ${hex.shrine} artifact.`
      : "") +
    (hex.skull ? " Skull: your turn may not end here." : "") +
    (hex.arrow !== undefined
      ? " Current: a piece that stops here is carried one space the way the arrow points."
      : "");
  if (hex.terrain === "swamp")
    return `Swamp: one card or token of exactly power ${hex.cost}, any symbol.${extras}`;

  return `${hex.finish ? "El Dorado entry. " : ""}${names[hex.terrain] ?? hex.terrain} ${hex.cost}.${extras}`;
}

// The grid cell a board position lies in.
export function pointCell(point: { x: number; y: number }): Axial {
  const q = ((Math.sqrt(3) / 3) * point.x - point.y / 3) / SIZE;
  const r = ((2 / 3) * point.y) / SIZE;
  let cellQ = Math.round(q);
  let cellR = Math.round(r);
  const cellS = Math.round(-q - r);
  const offQ = Math.abs(cellQ - q);
  const offR = Math.abs(cellR - r);
  const offS = Math.abs(cellS + q + r);
  if (offQ > offR && offQ > offS) cellQ = -cellR - cellS;
  else if (offR > offS) cellR = -cellQ - cellS;

  return { q: cellQ, r: cellR };
}

// Renders the board into the given svg element. Call again after every state change.
export function renderBoard(svg: SVGSVGElement, view: BoardView): void {
  const steps = view.turn ? turnFor(svg, view) : 0;
  const at = placer(steps);
  const corners = cornersAt(steps);
  const parts: string[] = [];
  const reach: string[] = [];
  const labels: string[] = [];
  const tiles: Hex[][] = [];
  const finish: Hex[] = [];

  for (const [cell, hex] of Object.entries(view.map.hexes)) {
    const { x, y } = at(hex);
    const points = hexPoints(x, y, corners);
    const target = view.highlights.has(cell);
    const shade = view.layer ? view.layer[cell] : undefined;
    const faint = view.faint?.has(cell) ? ` opacity="0.25"` : "";
    const fill = !view.layer
      ? terrainFill(hex.mist ? "mist" : hex.terrain)
      : shade
        ? LAYER_BASE
        : "#000";
    parts.push(
      `<polygon data-cell="${cell}" points="${points}" fill="${fill}" stroke="#000" stroke-width="1"${faint} class="${target && view.onHex ? "cursor-pointer" : ""}"><title>${hexTitle(hex)}${shade?.text ? ` Layer value ${shade.text}.` : ""}</title></polygon>`,
    );
    if (hex.piece >= 0) (tiles[hex.piece] ??= []).push(hex);
    if (hex.finish) finish.push(hex);
    if (target) reach.push(`<polygon points="${points}" class="reach" pointer-events="none"/>`);
    if (shade)
      parts.push(
        `<polygon points="${points}" fill="${LAYER_TINT}" fill-opacity="${(0.9 * shade.strength).toFixed(2)}" pointer-events="none"/>`,
      );
    labels.push(
      view.layer
        ? layerLabel(x, y, shade?.text ?? "")
        : hexMarks(hex, view.caves[cell], faint, at(hex), steps),
    );
  }
  // A dark line around every terrain piece, so the pieces read as the tiles they are.
  for (const tile of tiles)
    if (tile) parts.push(outline({ hexes: tile, color: "#000", width: 3.5 }, at, corners));
  if (finish.length > 0)
    parts.push(outline({ hexes: finish, color: "#e8c34a", width: 2.5 }, at, corners));
  parts.push(...reach);
  if (view.route && view.route.length > 1) {
    const line = view.route.map((cell) => {
      const { x, y } = at(view.map.hexes[cell]);

      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    parts.push(
      `<polyline points="${line.join(" ")}" fill="none" stroke="#fff" stroke-width="1.5" stroke-opacity="0.7" stroke-linejoin="round" stroke-linecap="round" pointer-events="none"/>`,
    );
  }
  parts.push(...labels);

  view.map.spots.forEach((spot, index) => {
    const blockade = view.blockades[index];
    if (!blockade || blockade.owner !== null) return;
    const clickable = view.blockadeTargets.has(index);
    let sumX = 0;
    let sumY = 0;
    const lines: string[] = [];
    for (const [from, to] of spot.edges) {
      const a = at(view.map.hexes[from]);
      const b = at(view.map.hexes[to]);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const perpX = (-(b.y - a.y) / length) * (SIZE / 2);
      const perpY = ((b.x - a.x) / length) * (SIZE / 2);
      lines.push(
        `<line x1="${midX - perpX}" y1="${midY - perpY}" x2="${midX + perpX}" y2="${midY + perpY}"/>`,
      );
      sumX += midX;
      sumY += midY;
    }
    const centerX = sumX / spot.edges.length;
    const centerY = sumY / spot.edges.length;
    parts.push(
      `<g data-spot="${index}" class="blockade ${clickable ? "cursor-pointer target" : ""}" stroke="${terrainFill(blockade.terrain)}">${lines.join("")}` +
        `<circle cx="${centerX}" cy="${centerY}" r="9" fill="#000" stroke-width="2"/>` +
        `<text x="${centerX}" y="${centerY + 4}" class="blockade-label">${blockade.number === 0 ? "?" : blockade.cost}</text>` +
        `<title>${blockade.number === 0 ? "Blockade spot." : `Blockade ${blockade.number}: ${blockade.terrain} ${blockade.cost}.`}</title></g>`,
    );
  });

  for (const [cell, text] of Object.entries(view.treasures ?? {})) {
    const { x, y } = at(view.map.hexes[cell]);
    parts.push(
      `<rect data-cell="${cell}" x="${x - 7}" y="${y - 7}" width="14" height="14" rx="2" fill="#000" stroke="#ffd54a" stroke-width="2.5" class="cursor-pointer"><title>Treasure: ${text}. Nobody may enter this space. Lift it from a space next to it.</title></rect>`,
    );
  }
  for (const dragon of view.dragons ?? []) {
    const { x, y } = at(view.map.hexes[dragon.cell]);
    const points = `${x},${y - 11} ${x + 10},${y + 8} ${x - 10},${y + 8}`;
    parts.push(`<circle cx="${x}" cy="${y}" r="13" fill="#000" pointer-events="none" />`);
    parts.push(
      `<polygon data-cell="${dragon.cell}" points="${points}" fill="${COLOR_FILL[dragon.color]}" fill-opacity="${dragon.awake ? 1 : 0.3}" stroke="#fff" stroke-width="1.5" ${dragon.awake ? "" : `stroke-dasharray="3 2"`} class="cursor-pointer"><title>${dragon.color[0].toUpperCase()}${dragon.color.slice(1)} dragon, ${dragon.awake ? "awake: no piece may move into, inside or out of the spaces next to it." : "asleep until a piece disturbs it."}</title></polygon>`,
    );
  }

  for (const line of view.outlines ?? []) parts.push(outline(line, at, corners));
  for (const ghost of view.ghosts ?? []) {
    for (const hex of ghost.hexes) {
      const { x, y } = at(hex);
      parts.push(
        `<polygon points="${hexPoints(x, y, corners)}" fill="${terrainFill(hex.terrain)}" fill-opacity="0.8" stroke="#000" stroke-width="1" pointer-events="none"/>`,
        hexMarks(hex, undefined, "", at(hex), steps),
      );
    }
    parts.push(outline({ hexes: ghost.hexes, color: ghost.color, width: 3 }, at, corners));
  }

  const stacked: Record<string, number> = {};
  for (const piece of view.pieces) {
    const { x, y } = at(view.map.hexes[piece.cell]);
    const offset = (stacked[piece.cell] = (stacked[piece.cell] ?? -1) + 1) * 6;
    parts.push(
      `<circle data-cell="${piece.cell}" cx="${x + offset}" cy="${y - offset}" r="9" fill="${piece.color}" stroke="${piece.active ? "#fff" : "#000"}" stroke-width="${piece.active ? 3 : 1.5}"${piece.pick ? ` class="cursor-pointer"` : ""}><title>${piece.label}</title></circle>`,
    );
  }

  svg.innerHTML = parts.join("");
  handlers.set(svg, view);
  svg.dataset.turn = String(steps);
  svg.dataset.map = `${view.map.def.id}:${view.steady ? steps : bounds(view.map, view.room, steps)}`;
  const last = kept.get(viewKey(svg));
  if (last) svg.setAttribute("viewBox", last);
  else fit(svg, view);
  if (!svg.dataset.wired) wire(svg);
}

// The box that shows the whole map with `room` empty spaces around it, as a viewBox value.
function bounds(map: GameMap, room: number = 0, steps: number = 0): string {
  const at = placer(steps);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const hex of Object.values(map.hexes)) {
    const { x, y } = at(hex);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const pad = SIZE * (1.5 + room * 1.75);

  return `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`;
}

// The corners of a space around its centre, on a board turned by `steps`.
function cornersAt(steps: number): number[][] {
  return [0, 1, 2, 3, 4, 5].map((corner) => {
    const angle = (Math.PI / 180) * (60 * corner - 30) + steps * TURN;

    return [SIZE * Math.cos(angle), SIZE * Math.sin(angle)];
  });
}

function fit(svg: SVGSVGElement, view: BoardView): void {
  svg.setAttribute("viewBox", bounds(view.map, view.room, boardTurn(svg)));
  keep(svg);
}

function hexLabel(hex: Hex, caveTokens: number | undefined): string {
  if (hex.start !== undefined) return String(hex.start);
  if (hex.cave) return caveTokens ? `◆${caveTokens}` : "◇";
  if (hex.mist) return "?";
  if (hex.terrain === "mountain") return "";
  if (hex.tavern) return hex.terrain === "rubble" ? "⌂▮" : "⌂";
  if (hex.terrain === "demon") return (hex.tunnel ? "◉" : "") + "☠".repeat(hex.demons ?? 1);
  const marks = (hex.shrine ? "✦" : "") + (hex.skull ? "⚠" : "");
  if (hex.terrain === "rubble" || hex.terrain === "basecamp") return `▮${hex.cost}${marks}`;
  if (hex.terrain === "swamp") return `≈${hex.cost}${marks}`;

  return (hex.cost > 1 ? String(hex.cost) : "") + marks;
}

// What is drawn on a space besides its colour: its label, the peaks of a mountain and the arrow of a current.
function hexMarks(
  hex: Hex,
  caveTokens: number | undefined,
  faint: string,
  spot: { x: number; y: number },
  steps: number,
): string {
  const { x, y } = spot;
  const label = hexLabel(hex, caveTokens);
  const current = hex.arrow !== undefined;
  const text = label
    ? `<text x="${x}" y="${y + (current ? 0 : 4.5)}" class="hex-label"${faint} pointer-events="none">${label}</text>`
    : "";
  const peaks =
    hex.terrain === "mountain" && !hex.cave && !hex.mist
      ? `<path d="${PEAKS}" transform="translate(${x} ${y})" class="peaks"${faint} pointer-events="none"/>`
      : "";
  const arrow = current
    ? `<path d="${CURRENT}" transform="translate(${x} ${y + (label ? 8 : 0)}) rotate(${(hex.arrow as number) * 60 + steps * 30})" class="current"${faint} pointer-events="none"/>`
    : "";

  return text + peaks + arrow;
}

// The corners of the space centred on a board position, as the points of a polygon.
function hexPoints(x: number, y: number, corners: number[][]): string {
  return corners.map(([dx, dy]) => `${(x + dx).toFixed(1)},${(y + dy).toFixed(1)}`).join(" ");
}

// Remembers the pan and zoom of a board so the next redraw of the same map keeps it.
function keep(svg: SVGSVGElement): void {
  const at = viewKey(svg);
  kept.delete(at);
  kept.set(at, svg.getAttribute("viewBox") ?? "");
  if (kept.size > KEPT_VIEWS) kept.delete(kept.keys().next().value as string);
}

// The value a map layer prints on a space.
function layerLabel(x: number, y: number, text: string): string {
  return text
    ? `<text x="${x}" y="${y + 4}" class="hex-label layer" pointer-events="none">${text}</text>`
    : "";
}

// A line along every side of a group of spaces that no other space of the group shares.
function outline(
  line: BoardOutline,
  at: (hex: Axial) => { x: number; y: number },
  corners: number[][],
): string {
  const own = new Set(line.hexes.map((hex) => key(hex.q, hex.r)));
  const sides: string[] = [];
  for (const hex of line.hexes) {
    const { x, y } = at(hex);
    DIRS.forEach(([dq, dr], side) => {
      if (own.has(key(hex.q + dq, hex.r + dr))) return;
      const [fromX, fromY] = corners[side];
      const [toX, toY] = corners[(side + 1) % corners.length];
      sides.push(
        `M${(x + fromX).toFixed(1)},${(y + fromY).toFixed(1)}L${(x + toX).toFixed(1)},${(y + toY).toFixed(1)}`,
      );
    });
  }

  return `<path d="${sides.join("")}" fill="none" stroke="${line.color}" stroke-width="${line.width}" stroke-linecap="round" pointer-events="none"/>`;
}

// Where a space lies on a board turned by `steps`.
function placer(steps: number): (hex: Axial) => { x: number; y: number } {
  const cos = Math.cos(steps * TURN);
  const sin = Math.sin(steps * TURN);

  return (hex) => {
    const { x, y } = toPixel(hex.q, hex.r, SIZE);

    return { x: x * cos - y * sin, y: x * sin + y * cos };
  };
}

// Fits the whole map again. A turned board first works out its turn again, for a window that changed shape.
function refit(svg: SVGSVGElement, view: BoardView): void {
  if (view.turn) {
    turned.delete(turnKey(svg, view));
    renderBoard(svg, view);
  }
  fit(svg, view);
}

// The turn that shows a map largest on its board, in steps of TURN. The map stays as printed unless another turn
// is clearly better, and of two equal turns the one with the start on the left wins. Kept per board and map, so
// the map does not turn under the player. A board that is not on screen yet gets no turn.
function turnFor(svg: SVGSVGElement, view: BoardView): number {
  const name = turnKey(svg, view);
  const known = turned.get(name);
  if (known !== undefined) return known;
  if (svg.clientWidth === 0 || svg.clientHeight === 0) return 0;
  const hexes = Object.values(view.map.hexes);
  let best = 0;
  let bestScore = 0;
  for (let steps = 0; steps < TURNS; steps += view.steady ? 2 : 1) {
    const [, , width, height] = bounds(view.map, view.room, steps).split(" ").map(Number);
    const at = placer(steps);
    const middle = (group: Hex[]): number =>
      group.reduce((sum, hex) => sum + at(hex).x, 0) / Math.max(1, group.length);
    const starts = hexes.filter((hex) => hex.start !== undefined);
    const ends = hexes.filter((hex) => hex.finish);
    const forward = middle(starts) < middle(ends) ? 1.01 : 1;
    const scale = Math.min(svg.clientWidth / width, svg.clientHeight / height) * forward;
    const score = steps === 0 ? scale * TURN_GAIN : scale;
    if (score > bestScore) {
      best = steps;
      bestScore = score;
    }
  }
  turned.set(name, best);

  return best;
}

// The name a board's turn is kept under. A steady board keeps its turn while the map changes shape.
function turnKey(svg: SVGSVGElement, view: BoardView): string {
  const shape = view.steady ? "" : Object.keys(view.map.hexes).length;

  return `${svg.id}|${view.map.def.id}|${shape}`;
}

// The name a board's pan and zoom are kept under: its element and the map it shows.
function viewKey(svg: SVGSVGElement): string {
  return `${svg.id}|${svg.dataset.map ?? ""}`;
}

// Click, drag to pan, wheel to zoom, double-click to fit, and the zoom buttons. Wired once per svg element.
function wire(svg: SVGSVGElement): void {
  svg.dataset.wired = "1";
  let drag: { x: number; y: number; moved: boolean } | null = null;

  svg.parentElement?.addEventListener("click", (event) => {
    const how = (event.target as Element).closest("[data-zoom]")?.getAttribute("data-zoom");
    const view = handlers.get(svg);
    if (how === "fit" && view) refit(svg, view);
    else if (how) zoom(svg, how === "in" ? ZOOM_IN : 1 / ZOOM_IN, 0.5, 0.5);
  });

  svg.addEventListener("click", (event) => {
    if (drag?.moved) return;
    const view = handlers.get(svg);
    const target = event.target as Element;
    const spot = target.closest("[data-spot]");
    if (spot && view?.onBlockade) {
      view.onBlockade(Number(spot.getAttribute("data-spot")));

      return;
    }
    const cell = target.closest("[data-cell]");
    if (cell && view?.onHex) view.onHex(cell.getAttribute("data-cell") as string);
  });

  svg.addEventListener("dblclick", () => {
    const view = handlers.get(svg);
    if (view) refit(svg, view);
  });
  svg.addEventListener("pointerdown", (event) => {
    drag = null;
    if (event.button === 0 && handlers.get(svg)?.onPress?.(event)) return;
    drag = { x: event.clientX, y: event.clientY, moved: false };
  });
  svg.addEventListener("pointermove", (event) => {
    if (!drag || event.buttons === 0) return;
    const box = svg.viewBox.baseVal;
    const scale = Math.max(box.width / svg.clientWidth, box.height / svg.clientHeight);
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (!drag.moved) return;
    box.x -= dx * scale;
    box.y -= dy * scale;
    drag.x = event.clientX;
    drag.y = event.clientY;
    keep(svg);
  });
  svg.addEventListener("pointerup", () => {
    setTimeout(() => (drag = null), 0);
  });
  svg.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (event.deltaY === 0) return;
      const rect = svg.getBoundingClientRect();
      zoom(
        svg,
        event.deltaY > 0 ? 1.12 : 0.89,
        (event.clientX - rect.left) / rect.width,
        (event.clientY - rect.top) / rect.height,
      );
    },
    { passive: false },
  );
}

// Scales the visible area by `factor` around the point at the given share of its width and height, within the
// zoom limits.
function zoom(svg: SVGSVGElement, by: number, fx: number, fy: number): void {
  const box = svg.viewBox.baseVal;
  const view = handlers.get(svg);
  const whole = view ? Number(bounds(view.map, 0, boardTurn(svg)).split(" ")[2]) : box.width;
  const width = Math.max(whole * ZOOM_CLOSEST, Math.min(whole * ZOOM_FARTHEST, box.width * by));
  const factor = width / box.width;
  box.x += box.width * (1 - factor) * fx;
  box.y += box.height * (1 - factor) * fy;
  box.width *= factor;
  box.height *= factor;
  keep(svg);
}
