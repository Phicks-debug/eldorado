// Local server: serves the UI, stores games, maps and simulation results in SQLite, and runs simulations.
// Start with `bun run dev`, then open the printed address.
import { Database } from "bun:sqlite";
import { STRATEGIES } from "./bot/bot.ts";
import { checkMap } from "./engine/map.ts";
import type { MapDef } from "./engine/map.ts";
import { OFFICIAL_MAPS } from "./engine/maps.ts";
import { analyzeMap } from "./mapgen/analyze.ts";
import { SEAT_GAMES, STYLE_NAMES, gameMap, generateSteps } from "./mapgen/generate.ts";
import { batchSteps } from "./sim/run.ts";
import index from "./ui/index.html";

const PORT = Number(process.env.PORT ?? 4177);

interface Row {
  id: string;
  name: string;
  data: string;
  updated: string;
}

const db = new Database(process.env.ELDORADO_DB ?? "eldorado.sqlite");
db.run(
  "CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL)",
);
db.run(
  "CREATE TABLE IF NOT EXISTS maps (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL)",
);
db.run(
  "CREATE TABLE IF NOT EXISTS sims (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL)",
);

const server = Bun.serve({
  port: PORT,
  development: process.env.NODE_ENV !== "production",
  routes: {
    "/": index,
    "/api/games": {
      GET: (): Response => Response.json(list("games")),
    },
    "/api/games/:id": {
      GET: (request): Response => one("games", request.params.id),
      PUT: async (request): Promise<Response> =>
        attempt(async () => save("games", request.params.id, await request.json())),
      DELETE: (request): Response => remove("games", request.params.id),
    },
    "/api/maps": {
      GET: (): Response => Response.json(allMaps()),
    },
    "/api/maps/:id": {
      PUT: async (request): Promise<Response> =>
        attempt(async () => {
          const body = (await request.json()) as { name: string; data: MapDef };
          const problems = checkMap(body.data);
          if (problems.length > 0) throw new Error(problems.join(" "));

          return save("maps", request.params.id, body);
        }),
      DELETE: (request): Response => remove("maps", request.params.id),
    },
    "/api/analyze": {
      POST: async (request): Promise<Response> =>
        attempt(async () => analyzeMap((await request.json()) as MapDef)),
    },
    "/api/generate": {
      POST: async (request): Promise<Response> =>
        attempt(async () => {
          const body = (await request.json()) as {
            tiles: number;
            strips: number;
            seed: number;
            attempts: number;
            heroes?: boolean;
            muisca?: boolean;
            targetRounds?: number;
            style?: string;
          };
          const target = Number(body.targetRounds) || 0;
          const style = STYLE_NAMES.find((name) => name === body.style);

          return inSteps(
            generateSteps({
              tiles: clamp(body.tiles, 2, 6),
              strips: clamp(body.strips, 0, 2),
              seed: body.seed,
              attempts: clamp(body.attempts, 10, 2000),
              heroes: body.heroes === true,
              muisca: body.muisca === true,
              seatGames: SEAT_GAMES,
              ...(target > 0 ? { targetRounds: target } : {}),
              ...(style ? { style: style } : {}),
            }),
          );
        }),
    },
    "/api/sims": {
      GET: (): Response => Response.json(list("sims")),
      POST: async (request): Promise<Response> =>
        attempt(async () => {
          const body = (await request.json()) as {
            map: MapDef;
            bots: string[];
            games: number;
            seed: number;
            caves: boolean;
            heroes?: boolean;
            muisca?: boolean;
            dragons?: boolean;
            treasures?: boolean;
            mysteries?: boolean;
            valleysUp?: boolean;
          };
          const problems = checkMap(body.map);
          if (problems.length > 0) throw new Error(problems.join(" "));
          const bots = body.bots.filter(
            (bot) => bot === "random" || Object.hasOwn(STRATEGIES, bot),
          );
          if (bots.length < 2 || bots.length > 4) throw new Error("pick 2 to 4 bots");
          const started = performance.now();
          const heroes = body.heroes === true;
          const muisca = body.muisca === true;
          const dragons = body.dragons === true;
          const treasures = body.treasures === true;
          const mysteries = body.mysteries === true;
          const valleysUp = body.valleysUp === true;
          const steps = batchSteps(
            gameMap(body.map, heroes),
            bots,
            clamp(body.games, 1, 2000),
            body.seed,
            {
              caves: body.caves,
              heroes: heroes,
              muisca: muisca,
              dragons: dragons,
              treasures: treasures,
              mysteries: mysteries,
              valleysUp: valleysUp,
            },
          );
          const summary = await inSteps(steps);
          const result = {
            map: body.map.name,
            bots: bots,
            seed: body.seed,
            caves: body.caves,
            heroes: heroes,
            muisca: muisca,
            dragons: dragons,
            treasures: treasures,
            mysteries: mysteries,
            valleysUp: valleysUp,
            seconds: (performance.now() - started) / 1000,
            summary: summary,
          };
          const id = crypto.randomUUID();
          save("sims", id, { name: `${body.map.name}: ${bots.join(" vs ")}`, data: result });

          return { id: id, ...result };
        }),
    },
  },
  fetch(): Response {
    return new Response("Not found", { status: 404 });
  },
});

console.log(`El Dorado simulator running at ${server.url}`);

function allMaps(): { official: MapDef[]; custom: MapDef[] } {
  const custom = (
    db.query("SELECT data FROM maps ORDER BY updated DESC").all() as { data: string }[]
  ).map((row) => JSON.parse(row.data) as MapDef);

  return { official: OFFICIAL_MAPS, custom: custom };
}

async function attempt(work: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await work());
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 400 },
    );
  }
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, Math.floor(Number(value) || low)));
}

// Runs a stepped job to its end, giving other requests a turn after every step.
async function inSteps<T>(steps: Generator<void, T>): Promise<T> {
  let step = steps.next();
  while (!step.done) {
    await new Promise((resolve) => setImmediate(resolve));
    step = steps.next();
  }

  return step.value;
}

function list(table: string): { id: string; name: string; updated: string }[] {
  return db
    .query(`SELECT id, name, updated FROM ${table} ORDER BY updated DESC LIMIT 100`)
    .all() as {
    id: string;
    name: string;
    updated: string;
  }[];
}

function one(table: string, id: string): Response {
  const row = db
    .query(`SELECT id, name, data, updated FROM ${table} WHERE id = ?`)
    .get(id) as Row | null;
  if (!row) return Response.json({ error: "not found" }, { status: 404 });

  return Response.json({
    id: row.id,
    name: row.name,
    updated: row.updated,
    data: JSON.parse(row.data),
  });
}

function remove(table: string, id: string): Response {
  db.query(`DELETE FROM ${table} WHERE id = ?`).run(id);

  return Response.json({ ok: true });
}

function save(table: string, id: string, body: unknown): { ok: boolean; id: string } {
  const entry = body as { name: string; data: unknown };
  db.query(
    `INSERT INTO ${table} (id, name, data, updated) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, data = excluded.data, updated = excluded.updated`,
  ).run(id, entry.name, JSON.stringify(entry.data), new Date().toISOString());

  return { ok: true, id: id };
}
