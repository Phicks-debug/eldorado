// Map list shared by the three views.
import type { MapDef } from "../engine/map.ts";
import { call } from "./api.ts";

// `custom` holds the maps saved on the server, whose ids are in `saved`, and maps handed to Play or Simulate
// without saving. `edited` holds the ids of maps handed on with changes the server does not have.
export const store: {
  official: MapDef[];
  custom: MapDef[];
  saved: Set<string>;
  edited: Set<string>;
  picked: MapDef | null;
} = {
  official: [],
  custom: [],
  saved: new Set(),
  edited: new Set(),
  picked: null,
};

// Whether the map in the list matches its copy on the server. Official maps always do.
export function isSaved(map: MapDef): boolean {
  return map.official === true || (store.saved.has(map.id) && !store.edited.has(map.id));
}

// All maps, official first.
export function allMaps(): MapDef[] {
  return [...store.official, ...store.custom];
}

// The name of a map as shown in a dropdown, with the printed difficulty of an official map and a mark for custom maps.
export function mapLabel(map: MapDef): string {
  const level =
    map.official && map.difficulty && map.difficulty !== "none printed"
      ? ` (${map.difficulty})`
      : "";

  return `${map.name}${level}${map.official ? "" : ", custom"}`;
}

// Reloads the map list from the server. Maps not saved yet, and unsaved changes to saved maps, stay in the list.
export async function refreshMaps(): Promise<void> {
  const data = await call<{ official: MapDef[]; custom: MapDef[] }>("GET", "/api/maps");
  const saved = new Set(data.custom.map((map) => map.id));
  const unsaved = store.custom.filter(
    (map) => store.edited.has(map.id) || (!saved.has(map.id) && !store.saved.has(map.id)),
  );
  const kept = new Set(unsaved.map((map) => map.id));
  store.official = data.official;
  store.custom = [...unsaved, ...data.custom.filter((map) => !kept.has(map.id))];
  store.saved = saved;
  if (!store.picked) store.picked = data.official[0] ?? null;
}
