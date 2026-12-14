import type { Move } from "@/types/repeater";

/** How many times more likely a move being learned is to be picked than a learned one. */
export const LEARNING_WEIGHT = 3;

/** Orders moves within a group slightly earlier-first: 1.5x for the top, 1x for the bottom. */
function getPositionWeight(groupSize: number, groupIndex: number): number {
  if (groupSize <= 1) return 1;
  return 1 + 0.5 * ((groupSize - 1 - groupIndex) / (groupSize - 1));
}

function getEligibleMoves(moves: Move[]): Move[] {
  return moves.filter((move) => move.name.trim().length > 0);
}

/** Weights every eligible move: learning moves count more, then list order within its own section. */
function getPracticeWeights(eligible: Move[]): Map<string, number> {
  const learning = eligible.filter((move) => !move.learned);
  const learned = eligible.filter((move) => move.learned);
  const weights = new Map<string, number>();
  learning.forEach((move, index) =>
    weights.set(move.id, LEARNING_WEIGHT * getPositionWeight(learning.length, index)),
  );
  learned.forEach((move, index) =>
    weights.set(move.id, getPositionWeight(learned.length, index)),
  );
  return weights;
}

/** Returns each move's rounded baseline chance from its learning state and order among named moves. */
export function getMovePracticeChances(moves: Move[]): Map<string, number> {
  const weights = getPracticeWeights(getEligibleMoves(moves));
  const totalWeight = [...weights.values()].reduce((sum, weight) => sum + weight, 0);

  return new Map(
    moves.map((move) => {
      const weight = weights.get(move.id);
      if (weight === undefined || totalWeight === 0) return [move.id, 0];
      return [move.id, Math.round((weight / totalWeight) * 100)];
    }),
  );
}

/** Selects from named moves using learning-state and list-order weighting, excluding the prior move when possible. */
export function selectRandomMove(
  moves: Move[],
  previousMoveId: string | null,
  random: () => number = Math.random,
): Move | null {
  const eligible = getEligibleMoves(moves);
  if (!eligible.length) return null;

  const weights = getPracticeWeights(eligible);
  const candidates =
    eligible.length > 1
      ? eligible.filter((move) => move.id !== previousMoveId)
      : eligible;
  const weightedCandidates = candidates.map((move) => ({
    move,
    weight: weights.get(move.id) ?? 1,
  }));
  const totalWeight = weightedCandidates.reduce((sum, candidate) => sum + candidate.weight, 0);
  const target = Math.min(
    totalWeight - Number.EPSILON,
    Math.max(0, random()) * totalWeight,
  );

  let accumulatedWeight = 0;
  for (const candidate of weightedCandidates) {
    accumulatedWeight += candidate.weight;
    if (target < accumulatedWeight) return candidate.move;
  }

  return weightedCandidates.at(-1)?.move ?? null;
}
