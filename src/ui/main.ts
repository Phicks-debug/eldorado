// App shell: tabs, the new game dialog and the saved games dialog.
import { STRATEGIES } from "../bot/bot.ts";
import { DEFAULT_RULINGS, MAX_SEED } from "../engine/game.ts";
import type { Rulings } from "../engine/game.ts";
import type { MapDef } from "../engine/map.ts";
import { call, esc } from "./api.ts";
import {
  button,
  checkbox,
  confirmChoice,
  field,
  fitModules,
  keepDetails,
  listButton,
  moduleChecks,
  readModules,
  readNumber,
  readSeats,
  seatSelects,
  select,
} from "./components.ts";
import { mountMaps, showMaps } from "./maps.ts";
import {
  clearSelection,
  closeGame,
  currentGame,
  mountPlay,
  openGame,
  refreshPlay,
  restartGame,
  startGame,
  undoMove,
} from "./play.ts";
import { saveSettings, settings } from "./settings.ts";
import { mountSim, showSim } from "./sim.ts";
import { allMaps, mapLabel, refreshMaps, store } from "./store.ts";

const TABS = ["play", "maps", "sim"];
// A new game gets a seed from 1 to this number, so each one is shuffled differently.
const SEEDS = 1000000;
const SPEEDS = [
  { value: "0", label: "Instant" },
  { value: "120", label: "Fast" },
  { value: "350", label: "Normal" },
  { value: "900", label: "Slow" },
];
// The readings a new game starts with: the engine's own, except that moving after buying is allowed.
const PLAY_RULINGS: Rulings = { ...DEFAULT_RULINGS, moveAfterBuy: true };
// Points where printings or sources of the rules differ. Each can be switched per game.
const READINGS: { key: keyof Rulings; label: string }[] = [
  { key: "moveAfterBuy", label: "Movement cards may be played after buying" },
  {
    key: "transmitterFillsVacancy",
    label: "A pile the Transmitter takes from moves onto an empty market spot",
  },
  { key: "enterStartSpaces", label: "Pieces may move back onto starting spaces" },
  {
    key: "blockade8Demons",
    label: "Blockade 8 costs two curses, one per demon face (off: one, as the rulebooks say)",
  },
  {
    key: "forcedMovesReachElDorado",
    label: "Voodoo, Paralysis and Lara O'Malley may move a piece onto El Dorado",
  },
  { key: "swampLeftover", label: "Leftover power of a card may enter a swamp" },
  {
    key: "sacrificeAnyTime",
    label: "Sacrifice at any time while standing on a shrine (Polish rulebook)",
  },
  {
    key: "muiscaTokenOwnBoard",
    label: "The any-player Muisca token also plays your own stored card",
  },
  {
    key: "polishDragons",
    label: "Dragons and treasures follow the Polish rulebook (off: English and Dutch printing)",
  },
  {
    key: "spentTreasuresCount",
    label: "Used treasures still count towards the four needed to win",
  },
];

const newGame = document.querySelector("#new-game") as HTMLDialogElement;
const savedGames = document.querySelector("#saved-games") as HTMLDialogElement;

// Opens the new game dialog, optionally with a map already picked.
export function openNewGame(mapId?: string): void {
  const form = document.querySelector("#new-game-form") as HTMLFormElement;
  const maps = form.elements.namedItem("map") as HTMLSelectElement;
  maps.innerHTML = allMaps()
    .map((map) => `<option value="${esc(map.id)}">${esc(mapLabel(map))}</option>`)
    .join("");
  maps.value = mapId ?? store.picked?.id ?? maps.value;
  if (maps.selectedIndex < 0) maps.selectedIndex = 0;
  const kinds = [
    { value: "human", label: "Human" },
    ...Object.keys(STRATEGIES).map((bot) => ({ value: bot, label: `Bot: ${bot}` })),
    { value: "random", label: "Bot: random" },
  ];
  (document.querySelector("#seats") as HTMLElement).innerHTML = seatSelects(kinds, [
    "human",
    "balanced",
    "builder",
    "empty",
  ]);
  (document.querySelector("#modules") as HTMLElement).innerHTML = moduleChecks({
    caves: true,
    heroes: false,
    muisca: false,
    dragons: false,
    treasures: false,
    mysteries: false,
    valleysUp: false,
  });
  (document.querySelector("#rulings") as HTMLElement).innerHTML = READINGS.map((reading) =>
    checkbox(`rule-${reading.key}`, esc(reading.label), isOn(PLAY_RULINGS, reading.key)),
  ).join("");
  (form.elements.namedItem("seed") as HTMLInputElement).value = String(
    1 + Math.floor(Math.random() * SEEDS),
  );
  fitNewGame(form);
  newGame.returnValue = "";
  newGame.showModal();
}

// Switches the visible tab.
export function showTab(tab: string): void {
  for (const name of TABS) {
    (document.querySelector(`#view-${name}`) as HTMLElement).hidden = name !== tab;
    (document.querySelector(`[data-tab="${name}"]`) as HTMLElement).classList.toggle(
      "on",
      name === tab,
    );
  }
  if (tab === "maps") showMaps();
  if (tab === "sim") showSim();
}

void boot();

async function boot(): Promise<void> {
  keepDetails();
  await refreshMaps();
  mountPlay(document.querySelector("#view-play") as HTMLElement);
  mountMaps(document.querySelector("#view-maps") as HTMLElement);
  mountSim(document.querySelector("#view-sim") as HTMLElement);

  for (const tab of TABS) on(`[data-tab="${tab}"]`, () => showTab(tab));
  on("#open-new", () => openNewGame());
  on("#open-saved", () => void openSaved());
  on("#open-settings", openSettings);
  on("#open-help", () => (document.querySelector("#help") as HTMLDialogElement).showModal());
  on("#restart", () => void restart());
  document.addEventListener("keydown", onKey);

  newGame.addEventListener("change", () => {
    fitNewGame(document.querySelector("#new-game-form") as HTMLFormElement);
  });
  // Cancel is a plain button, so Enter in a field starts the game.
  (document.querySelector("#new-game-cancel") as HTMLElement).addEventListener("click", () =>
    newGame.close("cancel"),
  );
  newGame.addEventListener("close", () => {
    if (newGame.returnValue !== "start") return;
    const form = document.querySelector("#new-game-form") as HTMLFormElement;
    const data = new FormData(form);
    const map = pickedMap(form);
    if (!map || !fitModules(form, map)) return;
    showTab("play");
    startGame({
      map: map,
      seats: readSeats(form).map((seat) => (seat === "human" ? null : seat)),
      ...readModules(form),
      rulings: readRulings(data),
      seed: readNumber(form, "seed", 1, MAX_SEED, 1),
    });
  });

  (document.querySelector("#settings-form") as HTMLElement).addEventListener("change", () => {
    const form = document.querySelector("#settings-form") as HTMLFormElement;
    const data = new FormData(form);
    settings.botDelay = Number(data.get("botDelay"));
    settings.confirmEnd = data.get("confirmEnd") === "on";
    saveSettings();
    refreshPlay();
  });

  (document.querySelector("#saved-list") as HTMLElement).addEventListener(
    "click",
    (event) => void onSaved(event),
  );

  showTab("play");
  const last = await call<{ id: string }[]>("GET", "/api/games").catch(() => []);
  const open = last.find((game) => game.id === settings.lastGame) ?? last[0];
  if (open) await openGame(open.id);
}

// Fits the new game dialog to its picked map. Start is off on a map no game can be set up on.
function fitNewGame(form: HTMLFormElement): void {
  const start = form.querySelector(`button[value="start"]`) as HTMLButtonElement;
  start.disabled = !fitModules(form, pickedMap(form));
  start.className = `${start.disabled ? "cursor-not-allowed" : "cursor-pointer"} primary`;
}

// True when a reading is switched on. Blockade 8 is a count: two demons is on, one is off.
function isOn(rulings: Rulings, name: keyof Rulings): boolean {
  return name === "blockade8Demons" ? rulings.blockade8Demons === 2 : rulings[name] === true;
}

// Wires a click on the element that matches `selector`.
function on(selector: string, handler: () => void): void {
  (document.querySelector(selector) as HTMLElement).addEventListener("click", handler);
}

// Esc clears the selection, Ctrl+Z or Cmd+Z takes back the last action. Keys are left alone while a dialog is open
// or a field has the focus.
function onKey(event: KeyboardEvent): void {
  const typing = event.target instanceof Element && event.target.matches("input, select, textarea");
  if (document.querySelector("dialog[open]") || typing) return;
  if ((document.querySelector("#view-play") as HTMLElement).hidden) return;
  if (event.key === "Escape") clearSelection();
  else if (event.key.toLowerCase() === "z" && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
    event.preventDefault();
    undoMove();
  }
}

// The map picked in the new game dialog.
function pickedMap(form: HTMLFormElement): MapDef | undefined {
  const id = (form.elements.namedItem("map") as HTMLSelectElement).value;

  return allMaps().find((entry) => entry.id === id);
}

// A click in the saved games list: open a game, or delete one after asking.
async function onSaved(event: Event): Promise<void> {
  const target = (event.target as Element).closest("[data-do]") as HTMLElement | null;
  if (!target) return;
  const id = target.dataset.value as string;
  if (target.dataset.do === "open") {
    savedGames.close();
    showTab("play");
    await openGame(id);

    return;
  }
  savedGames.close();
  const answer = await confirmChoice("Delete this saved game? It cannot be brought back.", [
    { value: "", label: "Keep" },
    { value: "delete", label: "Delete" },
  ]);
  let problem = "";
  if (answer === "delete") {
    await closeGame(id);
    const gone = await call("DELETE", `/api/games/${id}`).then(
      () => true,
      () => false,
    );
    if (!gone) problem = "Not deleted: the server did not answer.";
  }
  await openSaved(problem);
}

// Shows the saved games, with a message above the list when the last change failed.
async function openSaved(problem: string = ""): Promise<void> {
  const list = document.querySelector("#saved-list") as HTMLElement;
  const games = await call<{ id: string; name: string; updated: string }[]>(
    "GET",
    "/api/games",
  ).catch(() => null);
  const open = currentGame();
  list.innerHTML = !games
    ? `<p class="warn">The saved games could not be loaded: the server did not answer.</p>`
    : (problem ? `<p class="warn">${esc(problem)}</p>` : "") +
      (games.length === 0
        ? `<p class="note">No saved games yet. Every game is saved as you play.</p>`
        : games
            .map(
              (game) =>
                `<div class="row saved">${listButton(`${esc(game.name)} <span class="note">${esc(new Date(game.updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }))}${game.id === open ? ", open" : ""}</span>`, "open", game.id, game.id === open)}${button("Delete", { act: "delete", value: game.id })}</div>`,
            )
            .join(""));
  savedGames.showModal();
}

function openSettings(): void {
  (document.querySelector("#settings-fields") as HTMLElement).innerHTML =
    field("Bot speed", select(`name="botDelay"`, SPEEDS, String(settings.botDelay))) +
    checkbox(
      "confirmEnd",
      "Ask before ending a turn with cards still in hand",
      settings.confirmEnd,
    );
  (document.querySelector("#settings") as HTMLDialogElement).showModal();
}

// Reads the rulebook readings picked in the new game dialog.
function readRulings(form: FormData): Rulings {
  const rulings = { ...DEFAULT_RULINGS };
  for (const { key } of READINGS) {
    const on = form.get(`rule-${key}`) === "on";
    if (key === "blockade8Demons") rulings.blockade8Demons = on ? 2 : 1;
    else rulings[key] = on;
  }

  return rulings;
}

// Restarts the open game after asking. The same shuffle replays the same draws, a new shuffle changes the seed.
async function restart(): Promise<void> {
  if (!currentGame()) return openNewGame();
  const answer = await confirmChoice(
    "Restart this game from the first turn? Map, seats and modules stay the same.",
    [
      { value: "", label: "Cancel" },
      { value: "same", label: "Same shuffle" },
      { value: "new", label: "New shuffle" },
    ],
  );
  if (!answer) return;
  restartGame(answer === "new");
  showTab("play");
}
