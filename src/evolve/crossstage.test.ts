import { describe, expect, it } from "vitest";
import { SpikingNetwork } from "../core";
import { InlineBackend } from "./backend";
import { growBrain } from "./brain-size";
import { EvolutionEngine, type Individual, type LocalMax } from "./engine";

const seed = new SpikingNetwork(21, 19).toJSON();
type Hidden = { geneDonors(wanted: number, pool: Individual[], gen: number): { id: string; brain: { hiddenCount: number } }[] };
const maxima = (id: string, stage: number, hidden: number): LocalMax => ({
  id, stage, branch: 0, branchType: "seed", emphasis: "balanced", generation: 1, hidden,
  exam: { score: 1, se: 1, reach: 0.5, crash: 0 }, traits: { search: 0, safety: 0, speed: 0, smooth: 0, tidy: 0 }, descriptor: [], proj: [], parentId: null,
  brain: hidden === 48 ? seed : growBrain(seed, hidden - 48, 3), note: "test",
});

describe("gene flow from earlier stages", () => {
  it("offers the winners of the two latest earlier stages, grown to the pool's size, and never a bigger brain", () => {
    const engine = EvolutionEngine.fresh(seed, { population: 6, runSeed: 5 }, new InlineBackend());
    const s = engine.state, hidden = engine as unknown as Hidden;
    s.stage = 3;
    s.archive = [maxima("A", 0, 48), maxima("B", 1, 48), maxima("C", 2, 56), maxima("D", 3, 56)];
    const result = (stage: number, winner: string) => ({ stage, winner, score: 1, se: 1, reach: 0.5, mastered: true, ranking: [], generation: 1 });
    s.stageResults = [result(0, "A"), result(1, "B"), result(2, "C")];
    const ids = (wanted: number): string[] => hidden.geneDonors(wanted, [], 9).map((d) => d.id).sort();
    // This stage's own maxima (D) are donors as before; of the earlier winners only the latest two (B, C) are added, A is too old.
    expect(ids(56)).toEqual(["B", "C", "D"]);
    expect(hidden.geneDonors(56, [], 9).every((d) => d.brain.hiddenCount === 56)).toBe(true);
    // A pool of 48 neurons cannot take a 56-neuron donor; the grown-up smaller winner is still fine.
    expect(ids(48)).toEqual(["B"]);
    // Nothing from earlier stages before the second stage has a winner.
    s.stage = 0; s.stageResults = []; s.archive = [maxima("X", 0, 48)];
    expect(ids(48)).toEqual(["X"]);
  });
});
