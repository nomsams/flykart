// A trained brain for tests and fixtures: the repository's own visual explorer (flykart-visual.json), widened to the 19
// inputs Evolve breeds. Engine tests that start from it behave like a real run: it reaches flags, so trials end when they
// are found, and stages have something to stall on or to keep. A random network mostly just drives until the time runs out.
import visual from "../../assets/flykart-visual.json?raw";
import type { BrainSnapshot } from "../core";
import { readFounder } from "./founders";

export const repositoryBrain = (): BrainSnapshot => readFounder(visual, "assets/flykart-visual.json").brain;
