// Command line simulation. Example: bun run sim --map hills-of-gold --games 200 --bots balanced,rush,builder
// Other switches: --heroes on (Heroes & Hexes), --muisca on (Muisca tribe cards), --dragons on, --treasures on, --mysteries on, --valleys-up on (Mysteries face up), --file map.json (a saved map definition), --caves off, --seed N, --list,
// --rulings polishDragons,sacrificeAnyTime (flips those rulebook readings away from their default).
import { STRATEGIES } from "../bot/bot.ts";
import { CARDS } from "../engine/cards.ts";
import { DEFAULT_RULINGS, MAX_SEED, plural, setupProblem } from "../engine/game.ts";
import type { Rulings } from "../engine/game.ts";
import { checkMap } from "../engine/map.ts";
import type { GameMap, MapDef } from "../engine/map.ts";
import { OFFICIAL_MAPS, officialMap } from "../engine/maps.ts";
import { gameMap } from "../mapgen/generate.ts";
import { playBatch } from "./run.ts";

const args = parseArgs(process.argv.slice(2));
const mapId = args.map ?? "first-game";
const games = Number(args.games ?? 100);
const bots = (args.bots ?? "balanced,rush,builder").split(",");
const seed = Number(args.seed ?? 1);
const caves = readSwitch("caves", true);
const heroes = readSwitch("heroes", false);
const muisca = readSwitch("muisca", false);
const dragons = readSwitch("dragons", false);
const treasures = readSwitch("treasures", false);
const mysteries = readSwitch("mysteries", false);
const valleysUp = readSwitch("valleys-up", false);
const rulings = readRulings(args.rulings ?? "");

if (args.list) {
  for (const map of OFFICIAL_MAPS) console.log(`${map.id}\t${map.name}\t${map.difficulty ?? ""}`);
  process.exit(0);
}

if (!Number.isInteger(games) || games < 1)
  stop(`--games must be a whole number above 0, not ${args.games}`);
const unknown = bots.find((bot) => bot !== "random" && !Object.hasOwn(STRATEGIES, bot));
if (unknown !== undefined)
  stop(
    `unknown bot "${unknown}". The bots are ${[...Object.keys(STRATEGIES), "random"].join(", ")}`,
  );
if (!Number.isInteger(seed) || seed < 1 || seed > MAX_SEED)
  stop(`--seed must be a whole number from 1 to ${MAX_SEED}, not ${args.seed}`);
if (!args.file && !OFFICIAL_MAPS.some((map) => map.id === mapId))
  stop(`unknown map ${mapId}. --list shows the printed maps, --file reads a saved one`);

const started = performance.now();
const def = args.file ? await readMap(args.file) : officialMap(mapId);
const label = def.name?.trim() || def.id || "the map";
const problems = checkMap(def);
if (problems.length > 0) stop(`${label} cannot be played: ${problems.join("; ")}`);
const map = mapFor(def);
const problem = setupProblem(map, bots.length, dragons, treasures);
if (problem) stop(`${label} cannot be played: ${problem}`);
const summary = playBatch(map, bots, games, seed, {
  caves: caves,
  heroes: heroes,
  muisca: muisca,
  dragons: dragons,
  treasures: treasures,
  mysteries: mysteries,
  valleysUp: valleysUp,
  rulings: rulings,
});
const seconds = (performance.now() - started) / 1000;
const heroesOn = heroes || map.sets.includes("heroes");
const expansion =
  (heroesOn ? ", Heroes & Hexes" : "") +
  (muisca || map.sets.includes("muisca") ? ", Dangers & Muisca" : "") +
  (dragons ? ", Dragons" : "") +
  (treasures ? ", Treasures" : "") +
  (mysteries ? (valleysUp ? ", Mysteries face up" : ", Mysteries") : "");

console.log(
  `${label}: ${plural(games, "game")}, ${bots.length} players, caves ${caves || heroesOn ? "on" : "off"}${expansion}, ${seconds.toFixed(1)}s`,
);
console.log(
  `average rounds ${summary.averageRounds.toFixed(1)} (finished games), unfinished ${summary.unfinished}`,
);
console.log("\nwin rate by bot");
for (const [bot, entry] of Object.entries(summary.bots))
  console.log(
    `  ${bot.padEnd(10)} ${(entry.winRate * 100).toFixed(1)}%  (${entry.wins}/${entry.games})`,
  );
console.log("\nwin rate by seat");
summary.seats.forEach((entry, seat) =>
  console.log(`  seat ${seat + 1}     ${(entry.winRate * 100).toFixed(1)}%`),
);
console.log("\ncards bought (total, share bought by the winner)");
const rows = Object.entries(summary.bought).sort((a, b) => b[1].total - a[1].total);
for (const [id, entry] of rows) {
  console.log(
    `  ${CARDS[id].name.padEnd(20)} ${String(entry.total).padStart(5)}  ${((entry.byWinners / entry.total) * 100).toFixed(0)}%`,
  );
}

// The map the games are played on, or a stop when a Heroes & Hexes tavern fits nowhere on it.
function mapFor(def: MapDef): GameMap {
  try {
    return gameMap(def, heroes);
  } catch (error) {
    return stop(
      `${label} cannot be played: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function parseArgs(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < list.length; i++) {
    if (!list[i].startsWith("--")) continue;
    const name = list[i].slice(2);
    const value = list[i + 1] && !list[i + 1].startsWith("--") ? list[++i] : "true";
    out[name] = value;
  }

  return out;
}

// Reads a saved map definition, or stops when the file holds none.
async function readMap(path: string): Promise<MapDef> {
  const def = (await Bun.file(path)
    .json()
    .catch(() => null)) as MapDef | null;
  if (!def || !Array.isArray(def.placements) || !def.end)
    stop(`${path} is not a saved map definition (JSON with placements and end)`);

  return def;
}

// Flips the named rulebook readings away from their default. Blockade 8 switches between two demons and one.
function readRulings(names: string): Rulings {
  const rulings = { ...DEFAULT_RULINGS };
  for (const name of names.split(",").filter((entry) => entry !== "")) {
    if (!Object.hasOwn(rulings, name)) stop(`unknown ruling: ${name}`);
    const key = name as keyof Rulings;
    if (key === "blockade8Demons") rulings.blockade8Demons = rulings.blockade8Demons === 2 ? 1 : 2;
    else rulings[key] = !rulings[key];
  }

  return rulings;
}

// Reads an on/off switch, or stops when its value is neither.
function readSwitch(name: string, fallback: boolean): boolean {
  const value = args[name];
  if (value === undefined) return fallback;
  if (value === "on" || value === "true") return true;
  if (value === "off" || value === "false") return false;
  stop(`--${name} takes on or off, not ${value}`);
}

// Prints why the command cannot run and ends it with exit code 1.
function stop(message: string): never {
  console.error(message);
  process.exit(1);
}
