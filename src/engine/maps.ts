// The seven layouts printed on the official setup sheet (research/base-tiles.md section 8).
import mapsData from "../data/maps.json";
import type { MapDef } from "./map.ts";

export const OFFICIAL_MAPS: MapDef[] = mapsData as MapDef[];

// Finds an official layout by id, for example "hills-of-gold".
export function officialMap(id: string): MapDef {
  const found = OFFICIAL_MAPS.find((map) => map.id === id);
  if (!found) throw new Error(`unknown official map ${id}`);

  return found;
}
