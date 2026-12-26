// Shared building blocks of the three screens: colours, form controls, tables, card faces and the confirm dialog.
// Every screen builds its markup from these, so a control looks and behaves the same wherever it appears.
import { CARDS, TOKENS, isToken } from "../engine/cards.ts";
import { DRAGON_HOME, terrainTiles } from "../engine/game.ts";
import type { Action } from "../engine/game.ts";
import { buildMap } from "../engine/map.ts";
import type { MapDef } from "../engine/map.ts";
import { tavernOptions } from "../mapgen/generate.ts";
import { esc } from "./api.ts";

const BAR_WIDTH = 160;
const SYMBOL_CLASS: Record<string, string> = {
  machete: "sym-machete",
  coin: "sym-coin",
  paddle: "sym-paddle",
};
const MODULES: { name: keyof Modules; label: string; title: string }[] = [
  {
    name: "caves",
    label: "Caves variant (base game)",
    title: "Cave tokens lie next to the caves.",
  },
  {
    name: "heroes",
    label: "Heroes &amp; Hexes (plays with caves)",
    title:
      "Familiars, heroes, curses, demon cards and the extra market cards. Always on for maps built with its terrain tiles. A map without a hero tavern gets one on its second terrain tile.",
  },
  {
    name: "muisca",
    label: "Dangers &amp; Muisca: tribe cards",
    title:
      "The eight Muisca tribe cards and six cave tokens. Skulls, mountain passes, rapids, swamps and shrines come with maps that use those pieces.",
  },
  {
    name: "dragons",
    label: "Dragons",
    title:
      "Four dragons that close the spaces next to them, with the Flare Gun, Guide and Dragon Whisperer.",
  },
  {
    name: "treasures",
    label: "Treasures",
    title:
      "Three treasure tokens per player on the route, with the Metal Detector. Four treasures win like reaching El Dorado.",
  },
  {
    name: "mysteries",
    label: "Mysteries",
    title:
      "A face-down valley tile on each terrain tile. Nothing enters it until a piece stops next to it and turns it face up. Three Valley Path cave tokens with caves.",
  },
  {
    name: "valleysUp",
    label: "Mysteries variant: valley tiles face up",
    title: "The rules' variant: the valley tiles lie face up from the start, as normal terrain.",
  },
];

// Colour of a card colour, dragon or artifact.
export const COLOR_FILL: Record<string, string> = {
  green: "#3fa35c",
  yellow: "#f5c542",
  blue: "#4c9aff",
  purple: "#a36bd6",
};
export const PLAYER_COLORS = ["#e5484d", "#f2f2f2", "#4c9aff", "#f5c542"];
export const SEATS = [0, 1, 2, 3];

// Names of the collapsed blocks the user opened, so a redraw does not close them.
const opened = new Set<string>();

export interface ButtonOptions {
  // The click the screen handles (data-do) and its value (data-value).
  act?: string;
  value?: string;
  kind?: "primary" | "quiet";
  title?: string;
  disabled?: boolean;
  // Extra attributes.
  attrs?: string;
}

export interface Choice {
  value: string;
  label: string;
}

export interface Modules {
  caves: boolean;
  heroes: boolean;
  muisca: boolean;
  dragons: boolean;
  treasures: boolean;
  mysteries: boolean;
  valleysUp: boolean;
}

// A button that applies one game action when clicked.
export function actionButton(label: string, action: Action): string {
  return button(label, { act: "act", value: JSON.stringify(action), kind: "primary" });
}

// A horizontal bar for a share between 0 and 1.
export function bar(share: number): string {
  return `<span class="bar" style="width:${Math.round(share * BAR_WIDTH)}px"></span>`;
}

// A button. `label` is plain text.
export function button(label: string, options: ButtonOptions = {}): string {
  const classes = [options.disabled ? "cursor-not-allowed" : "cursor-pointer", options.kind ?? ""];
  const attrs =
    (options.act ? ` data-do="${options.act}"` : "") +
    (options.value === undefined ? "" : ` data-value="${esc(options.value)}"`) +
    (options.title ? ` title="${esc(options.title)}"` : "") +
    (options.attrs ? ` ${options.attrs}` : "") +
    (options.disabled ? " disabled" : "");

  return `<button type="button" class="${classes.join(" ").trim()}"${attrs}>${esc(label)}</button>`;
}

// The face of a card or cave token as a button. `extra` adds classes, `attrs` adds attributes, and `note` is a
// line of plain text under the symbols.
export function cardFace(id: string, extra: string, attrs: string, note: string = ""): string {
  const line = note ? `<span class="card-note">${esc(note)}</span>` : "";
  if (isToken(id)) {
    const def = TOKENS[id];
    const power =
      def.power > 0
        ? def.symbols
            .map((sym) => `<span class="sym ${SYMBOL_CLASS[sym]}">${def.power}</span>`)
            .join("")
        : "";

    return `<button type="button" class="card token cursor-pointer ${extra}" ${attrs} title="${esc(`${def.name}: ${def.text}`)}"><span class="card-name">${esc(def.name)}</span><span class="card-power">${power}</span>${line}</button>`;
  }
  const def = CARDS[id];
  const boost = def.boost ? `<span class="card-boost">→${def.boost}✕</span>` : "";
  const power =
    def.symbols
      .map((sym) => `<span class="sym ${SYMBOL_CLASS[sym]}">${def.power}</span>`)
      .join("") + boost;
  const text = def.text || (def.symbols.length > 0 ? `Power ${def.power}` : "");

  return (
    `<button type="button" class="card color-${def.color} cursor-pointer ${extra}" ${attrs} title="${esc(text ? `${def.name}: ${text}` : def.name)}">` +
    `<span class="card-name">${esc(def.name)}${def.item ? " ✕" : ""}</span>` +
    `<span class="card-power">${power}${def.cost > 0 ? `<span class="card-cost" title="Price in coins">${def.cost}</span>` : ""}</span>${line}</button>`
  );
}

// A checkbox with its label. `label` is HTML. A disabled one shows a choice that is not available.
export function checkbox(
  name: string,
  label: string,
  checked: boolean,
  title: string = "",
  disabled: boolean = false,
): string {
  const state = `${checked ? " checked" : ""}${disabled ? " disabled" : ""}`;
  const classes = disabled ? `note${title ? " cursor-help" : ""}` : "cursor-pointer";

  return `<label${title ? ` title="${esc(title)}"` : ""} class="${classes}"><input type="checkbox" name="${name}" class="${disabled ? "cursor-not-allowed" : "cursor-pointer"}"${state} /> ${label}</label>`;
}

// Asks a question in the shared confirm dialog and resolves with the value of the chosen button, or "" when the
// dialog is dismissed. The first choice is the safe one and gets the focus.
export function confirmChoice(message: string, choices: Choice[]): Promise<string> {
  const dialog = document.querySelector("#confirm") as HTMLDialogElement;
  (dialog.querySelector("#confirm-text") as HTMLElement).textContent = message;
  (dialog.querySelector("#confirm-buttons") as HTMLElement).innerHTML = choices
    .map(
      (choice, index) =>
        `<button value="${esc(choice.value)}" class="cursor-pointer ${index === choices.length - 1 ? "primary" : ""}"${index === 0 ? " autofocus" : ""}>${esc(choice.label)}</button>`,
    )
    .join("");
  dialog.returnValue = "";
  dialog.showModal();

  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
  });
}

// A block that starts collapsed and stays the way the user left it. `summary` and `body` are HTML.
export function details(name: string, summary: string, body: string, extra: string = ""): string {
  return `<details data-keep="${name}"${extra ? ` class="${extra}"` : ""}${opened.has(name) ? " open" : ""}><summary class="cursor-pointer">${summary}</summary>${body}</details>`;
}

// A small round colour mark for a player.
export function dot(color: string): string {
  return `<i class="dot" style="background:${color}"></i>`;
}

// Fits the module switches to the picked map. Heroes & Hexes is fixed on a map built with its tiles, off on a map
// with no room for its tavern, and always plays with caves. Dragons, Treasures and Mysteries are off on a map with
// too few terrain tiles for their dragons, tokens and valley tiles (H 3.1, D 4.1, D 4.2, D 4.3). A fixed switch keeps the player's own setting
// in `data-own` and gets it back when another map frees it. Returns false when no game can be set up on the map: it
// is built with Heroes & Hexes tiles and has no room for their tavern.
export function fitModules(scope: ParentNode, def: MapDef | undefined): boolean {
  const box = (name: keyof Modules): HTMLInputElement =>
    scope.querySelector(`[name="${name}"]`) as HTMLInputElement;
  const fix = (name: keyof Modules, fixed: boolean, checked: boolean): void => {
    const input = box(name);
    if (fixed && !input.disabled) input.dataset.own = String(input.checked);
    if (!fixed && input.disabled) input.checked = input.dataset.own === "true";
    input.disabled = fixed;
    if (fixed) input.checked = checked;
    input.className = fixed ? "cursor-not-allowed" : "cursor-pointer";
    input.parentElement?.classList.toggle("note", fixed);
    input.parentElement?.classList.toggle("cursor-pointer", !fixed);
    input.parentElement?.classList.toggle("cursor-not-allowed", fixed);
  };
  const map = def ? buildMap(def) : null;
  const needed = Object.keys(DRAGON_HOME).length;
  const tiles = map ? terrainTiles(map).length : needed;
  const printed = map?.sets.includes("heroes") === true;
  const tavern =
    !def || def.tavern !== undefined || tavernOptions(def.placements, def.end).length > 0;
  fix("heroes", printed || !tavern, printed);
  fix("caves", box("heroes").checked, true);
  fix("dragons", tiles < needed, false);
  fix("treasures", tiles === 0, false);
  fix("mysteries", tiles === 0, false);
  fix("valleysUp", tiles === 0, false);
  const notes = [
    tavern
      ? ""
      : printed
        ? "No game can start on this map: it has Heroes & Hexes tiles and no room for the hero tavern against the second terrain tile. Move a piece under Maps to make room."
        : "Heroes & Hexes needs room for the hero tavern against the second terrain tile.",
    tiles < needed
      ? `Dragons needs ${needed} terrain tiles besides the start. This map has ${tiles}.`
      : "",
    tiles === 0 ? "Treasures and Mysteries need a terrain tile besides the start." : "",
  ];
  const ready = tavern || !printed;
  const line = scope.querySelector(".module-note") as HTMLElement;
  line.textContent = notes.filter((note) => note !== "").join(" ");
  line.classList.toggle("note", ready);
  line.classList.toggle("warn", !ready);

  return ready;
}

// A control with its label in front. Both are HTML.
export function field(label: string, control: string): string {
  return `<label>${label} ${control}</label>`;
}

// Text with an explanation shown on hover. `label` is HTML, `title` is plain text.
export function hover(label: string, title: string): string {
  return `<span class="cursor-help" title="${esc(title)}">${label}</span>`;
}

// Starts remembering which collapsed blocks are open. Called once when the page loads.
export function keepDetails(): void {
  document.addEventListener(
    "toggle",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLDetailsElement) || !target.dataset.keep) return;
      if (target.open) opened.add(target.dataset.keep);
      else opened.delete(target.dataset.keep);
    },
    true,
  );
}

// One entry of a pick list, as wide as the list. `label` is HTML. `on` marks the entry that is open.
export function listButton(label: string, act: string, value: string, on: boolean): string {
  return `<button type="button" class="list-item cursor-pointer${on ? " on" : ""}" data-do="${act}" data-value="${esc(value)}">${label}</button>`;
}

// The module switches shared by the new game dialog and the simulate screen, with a line for `fitModules`.
export function moduleChecks(on: Modules): string {
  return (
    MODULES.map((entry) => checkbox(entry.name, entry.label, on[entry.name], entry.title)).join(
      "",
    ) + `<p class="note module-note"></p>`
  );
}

// The modules that are on, as text. Heroes & Hexes always plays with caves.
export function moduleNames(on: Modules): string {
  return [
    on.caves || on.heroes ? "caves" : "no caves",
    ...(on.heroes ? ["Heroes & Hexes"] : []),
    ...(on.muisca ? ["Dangers & Muisca"] : []),
    ...(on.dragons ? ["Dragons"] : []),
    ...(on.treasures ? ["Treasures"] : []),
    ...(on.mysteries ? [on.valleysUp ? "Mysteries face up" : "Mysteries"] : []),
  ].join(", ");
}

// A number input.
export function numberInput(name: string, value: number, min?: number, max?: number): string {
  return `<input name="${name}" type="number" value="${value}"${min === undefined ? "" : ` min="${min}"`}${max === undefined ? "" : ` max="${max}"`} />`;
}

// Replaces the markup of a screen. Elements marked data-scroll keep how far they were scrolled, and the focused
// control keeps the focus when the new markup has the same control.
export function redraw(root: HTMLElement, html: string): void {
  const kept = new Map<string, [number, number]>();
  for (const element of root.querySelectorAll<HTMLElement>("[data-scroll]"))
    kept.set(element.dataset.scroll as string, [element.scrollLeft, element.scrollTop]);
  const active = document.activeElement;
  const focused = active instanceof HTMLElement && root.contains(active) ? focusKey(active) : null;
  root.innerHTML = html;
  for (const element of root.querySelectorAll<HTMLElement>("[data-scroll]")) {
    const [left, top] = kept.get(element.dataset.scroll as string) ?? [0, 0];
    element.scrollLeft = left;
    element.scrollTop = top;
  }
  if (focused) root.querySelector<HTMLElement>(focused)?.focus({ preventScroll: true });
}

// Reads the module switches written by `moduleChecks` inside `scope`. With `own`, a switch the map fixes reads as
// the player set it before (`fitModules`).
export function readModules(scope: ParentNode, own = false): Modules {
  const on = (name: string): boolean => {
    const input = scope.querySelector(`[name="${name}"]`) as HTMLInputElement | null;

    return own && input?.disabled ? input.dataset.own === "true" : input?.checked === true;
  };

  return {
    caves: on("caves"),
    heroes: on("heroes"),
    muisca: on("muisca"),
    dragons: on("dragons"),
    treasures: on("treasures"),
    mysteries: on("mysteries"),
    valleysUp: on("valleysUp"),
  };
}

// Reads a number input as a whole number kept between `low` and `high`. A blank or unreadable box gives `fallback`.
export function readNumber(
  scope: ParentNode,
  name: string,
  low: number,
  high: number,
  fallback: number,
): number {
  const raw = (scope.querySelector(`[name="${name}"]`) as HTMLInputElement).value.trim();
  const value = Math.round(Number(raw));
  if (raw === "" || !Number.isFinite(value)) return fallback;

  return Math.min(high, Math.max(low, value));
}

// Reads the seats written by `seatSelects` inside `scope`, leaving out the empty ones.
export function readSeats(scope: ParentNode): string[] {
  return SEATS.map(
    (seat) => (scope.querySelector(`[name="seat${seat}"]`) as HTMLSelectElement).value,
  ).filter((value) => value !== "empty");
}

// The four seat pickers. `kinds` are the choices for every seat; seats 3 and 4 can also stay empty.
export function seatSelects(kinds: Choice[], presets: string[]): string {
  return SEATS.map((seat) =>
    field(
      `Seat ${seat + 1}`,
      select(
        `name="seat${seat}"`,
        [...kinds, ...(seat >= 2 ? [{ value: "empty", label: "Empty" }] : [])],
        presets[seat],
      ),
    ),
  ).join("");
}

// A dropdown. `attrs` adds attributes such as the name.
export function select(attrs: string, choices: Choice[], selected: string): string {
  return `<select class="cursor-pointer" ${attrs}>${choices.map((choice) => `<option value="${esc(choice.value)}"${choice.value === selected ? " selected" : ""}>${esc(choice.label)}</option>`).join("")}</select>`;
}

// A table. Header cells are HTML, rows come from `tr`.
export function table(head: string[], rows: string[]): string {
  const top = head.length > 0 ? `<tr>${head.map((cell) => `<th>${cell}</th>`).join("")}</tr>` : "";

  return `<table>${top}${rows.join("")}</table>`;
}

// A one-line text input. `attrs` adds attributes such as the name.
export function textInput(attrs: string, value: string, disabled: boolean = false): string {
  return `<input type="text" ${attrs} value="${esc(value)}"${disabled ? ' disabled class="cursor-not-allowed"' : ""} />`;
}

// One table row. Cells are HTML.
export function tr(cells: string[], rowClass: string = ""): string {
  return `<tr${rowClass ? ` class="${rowClass}"` : ""}>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
}

// A selector that finds the same control after a redraw: its action and value, its edit or its name. Null when it
// has none of them.
function focusKey(element: HTMLElement): string | null {
  const attrs = ["data-do", "data-value", "data-edit", "name"]
    .filter((attr) => element.hasAttribute(attr))
    .map((attr) => `[${attr}="${CSS.escape(element.getAttribute(attr) as string)}"]`);

  return attrs.length > 0 ? attrs.join("") : null;
}
