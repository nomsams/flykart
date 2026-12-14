// Loading the brains the car's scripts start from, whatever kind of file they come in.
import { readFileSync } from "node:fs";
import { SpikingNetwork, type BrainSnapshot } from "../src/core";
import { widenBrain } from "../src/vision/inputs";
import { FITTED_ROAD_GAINS, transplantRacer } from "../src/evolve/racer-transplant";

export type Driver = BrainSnapshot | { baseline: "spinner" | "expert" | "explorerNoMemory" | "explorer" };
type Node = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A file with a track racer in it is translated to the open world (racer-transplant.ts); "baseline:explorer" is a hand-written driver. */
export function loadDriver(file: string): Driver {
  if (file.startsWith("baseline:")) return { baseline: file.slice(9) as "explorer" };
  const j = JSON.parse(readFileSync(file, "utf8")) as Node;
  const racer = j.racer?.controller?.network as BrainSnapshot | undefined;
  const raw = SpikingNetwork.fromJSON(racer ?? j.network ?? j.controller?.network ?? j.world?.controller?.network).toJSON() as BrainSnapshot;
  return racer ? transplantRacer(raw, FITTED_ROAD_GAINS) : raw.inputCount === 17 ? widenBrain(raw) : raw;
}
/** "name:file,name:file". */
export const loadList = (text: string): { name: string; driver: Driver }[] => text.split(",").filter(Boolean).map((entry) => {
  const at = entry.indexOf(":");
  return { name: entry.slice(0, at), driver: loadDriver(entry.slice(at + 1)) };
});
export const SOURCES = {
  room9: "C:/Users/grand/Downloads/flykart brains/flykart-room-brain (9).json",
  racer: "assets/flykart-visual.json",
  school: "brains/driver-school-1.json",
};
