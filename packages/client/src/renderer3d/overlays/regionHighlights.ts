/** Визуализация региона по активным миплам и истории оценки. */
// packages/client/src/renderer3d/overlays/regionHighlights.ts
// 🎨 ЧТО ПОДСВЕЧИВАТЬ: РЕГИОНЫ С ВЛАДЕЛЬЦАМИ
// Логика выбора та же, что в SVG-RegionOverlay: подсвечивается фича, у
// региона которой есть владелец (мипл). Цвет штриховки — цвета игроков с
// наибольшим числом миплов в регионе (при равенстве — несколько полос).
//
// Отличие от SVG: там фичи склеивались в регион через clipPath, здесь
// подсветка рисуется отдельно на каждую фичу каждого тайла. Штриховка
// считается в мировых координатах, поэтому полосы продолжаются через
// границы тайлов, как один общий паттерн.
//
// Файл чистый (без React и стора) и тестируется в node; хук — в useRegionHighlights.ts.
import { rotateFeatures } from '@fiefdom/shared/game/tileUtils';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { FeatureType, PlacedTile, Player, PreviewTile } from '@fiefdom/shared/game/types';
import type { GameStore } from '@/state/useGameStore';

/** Цвет игрока, которого нет в списке (как в SVG-версии) */
const UNKNOWN_OWNER_COLOR = '#ffffff';

export function selectFieldHighlights({ content, showRegions }: Pick<GameStore, 'content' | 'showRegions'>): boolean {
  return showRegions && (content?.scoreCategories.some(({ id }) => id === 'field') ?? false);
}

export interface FeatureHighlight {
  readonly featureId: string;
  /** Один цвет — сплошные полосы, несколько — чередование */
  readonly colors: readonly string[];
}

export interface RegionHighlights {
  /** Подсветка тайлов доски по ключу "x,y" */
  readonly byTile: ReadonlyMap<string, readonly FeatureHighlight[]>;
  /**
   * Подсветка полей, нарисованных общими мешами регионов (рельеф): id региона → цвета.
   * Пусто, если поля лежат в мешах тайлов (тогда они в byTile).
   */
  readonly fieldRegions: ReadonlyMap<string, readonly string[]>;
  /** Подсветка тайла-превью (его фичи в системе тайла без поворота) */
  readonly preview: readonly FeatureHighlight[];
}

export interface HighlightInput {
  readonly board: ReadonlyMap<string, PlacedTile>;
  readonly regionManager: Pick<RegionManager, 'getFeatureOwners' | 'getMetadata' | 'getMajorityWeights'>;
  readonly players: readonly Pick<Player, 'id' | 'color'>[];
  readonly visibleFeatureTypes: readonly FeatureType[];
  readonly showFieldHighlights: boolean;
  readonly previewTile: PreviewTile | null;
  /** Ключ "x,y" тайла, который сейчас падает (анимация установки): его подсветку пропускаем */
  readonly skipTileKey: string | null;
  /**
   * Регионы полей, нарисованные общими мешами (fieldTerrain.ts). Если передан, поля
   * поставленных тайлов подсвечиваются через них, а не через byTile — в мешах тайлов полей нет.
   */
  readonly fieldRegions?: readonly { readonly id: string; readonly featureKeys: readonly string[] }[];
}

/** Цвета доминирующих владельцев региона; null — у региона нет владельца */
export function regionColors(
  regionManager: HighlightInput['regionManager'],
  featureKey: string,
  players: HighlightInput['players']
): string[] | null {
  const owners = regionManager.getFeatureOwners(featureKey);
  if (owners.length === 0) return null;

  const meta = regionManager.getMetadata(featureKey);
  if (!meta) return null;

  const weights = regionManager.getMajorityWeights(meta.isScored ? meta.scoredUnitCounts : meta.unitCounts);
  const countOf = (id: string): number => weights.get(id) ?? 0;
  const maxCount = Math.max(...owners.map(countOf));
  if (maxCount <= 0) return null;
  const dominant = owners.filter((id) => countOf(id) === maxCount);
  const colors = dominant.map((id) => players.find((p) => p.id === id)?.color ?? UNKNOWN_OWNER_COLOR);

  // Порядок цветов не должен зависеть от порядка владельцев
  return dominant.length === 1 ? colors : [...colors].sort();
}

export function computeRegionHighlights(input: HighlightInput): RegionHighlights {
  const { board, regionManager, players, visibleFeatureTypes, showFieldHighlights, previewTile, skipTileKey, fieldRegions } = input;
  const isVisible = (type: FeatureType) =>
    visibleFeatureTypes.includes(type) && (type !== 'field' || showFieldHighlights);
  const fieldsInRegions = fieldRegions !== undefined;

  const byTile = new Map<string, FeatureHighlight[]>();
  for (const tile of board.values()) {
    const tileKey = `${tile.x},${tile.y}`;
    if (tileKey === skipTileKey) continue;

    const list: FeatureHighlight[] = [];
    for (const feature of tile.features) {
      if (!isVisible(feature.type)) continue;
      // Поля при рельефе рисуются общим мешем региона — их подсвечивает fieldRegions
      if (fieldsInRegions && feature.type === 'field') continue;
      const colors = regionColors(regionManager, `${tileKey}:${feature.id}`, players);
      if (colors) list.push({ featureId: feature.id, colors });
    }
    if (list.length > 0) byTile.set(tileKey, list);
  }

  // Регион полей — один меш на несколько фич: берём цвета первой фичи с владельцем
  // (фичи одного меша — один игровой регион, у них общие владельцы)
  const fieldHighlights = new Map<string, readonly string[]>();
  if (fieldRegions && isVisible('field')) {
    for (const region of fieldRegions) {
      for (const featureKey of region.featureKeys) {
        const colors = regionColors(regionManager, featureKey, players);
        if (colors) {
          fieldHighlights.set(region.id, colors);
          break;
        }
      }
    }
  }

  const preview: FeatureHighlight[] = [];
  if (previewTile) {
    const tileKey = `${previewTile.x},${previewTile.y}`;
    for (const feature of rotateFeatures(previewTile.tile.features, previewTile.rotation)) {
      if (!isVisible(feature.type)) continue;
      const colors = regionColors(regionManager, `${tileKey}:${feature.id}`, players);
      if (colors) preview.push({ featureId: feature.id, colors });
    }
  }

  return { byTile, fieldRegions: fieldHighlights, preview };
}
