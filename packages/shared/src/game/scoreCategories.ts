/** Категории очков, их принадлежность наборам и начальный счёт партии. */
export type ScoreCategoryId = string;
export type ScoreBreakdown = Readonly<Record<ScoreCategoryId, number>>;
export type ScoreReason = 'completion' | 'final' | 'recall';

export interface ScoreCategoryDefinition {
  readonly id: ScoreCategoryId;
  readonly expansionId: string;
  readonly order: number;
}

export function createScoreCategoryRegistry(definitions: readonly ScoreCategoryDefinition[]): readonly ScoreCategoryDefinition[] {
  const ids = new Set<ScoreCategoryId>();
  const categories = definitions.map(definition => {
    const { id, expansionId, order } = definition;
    if (!id.trim() || !expansionId.trim() || !Number.isSafeInteger(order)) {
      throw new Error(`Некорректное определение категории очков «${id}»`);
    }
    if (ids.has(id)) throw new Error(`Повторная категория очков «${id}»`);
    ids.add(id);
    return Object.freeze({ ...definition });
  });
  return Object.freeze(categories.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1)));
}

export const baseScoreCategories = createScoreCategoryRegistry([
  { id: 'city', expansionId: 'base', order: 10 },
  { id: 'road', expansionId: 'base', order: 20 },
  { id: 'monastery', expansionId: 'base', order: 30 },
  { id: 'field', expansionId: 'base', order: 50 },
]);

export function createScoreBreakdown(categories: readonly ScoreCategoryDefinition[]): ScoreBreakdown {
  return Object.fromEntries(categories.map(({ id }) => [id, 0]));
}

export function getCategoryPoints(scores: ScoreBreakdown | undefined, id: ScoreCategoryId): number {
  return scores && Object.prototype.hasOwnProperty.call(scores, id) ? scores[id] : 0;
}

export function restoreScoreBreakdown(scores: ScoreBreakdown, categories: readonly ScoreCategoryDefinition[]): ScoreBreakdown {
  const active = new Set(categories.map(({ id }) => id));
  for (const [id, points] of Object.entries(scores)) {
    if (!active.has(id) || !Number.isSafeInteger(points) || points < 0) {
      throw new Error(`Некорректные очки в категории «${id}»`);
    }
  }
  return Object.fromEntries(categories.map(({ id }) => [id, getCategoryPoints(scores, id)]));
}
