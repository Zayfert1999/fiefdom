// 🧪 АВТОТЕСТЫ ГЕОМЕТРИИ
// Запуск: pnpm --filter @fiefdom/client test
//
// Тесты разделены по зависимости от булевых операций:
//   • «контуры»  — считаются по тесселяции, не зависят от clipper2-ts
//   • «булевы»   — поля получили полигоны, дороги не вырезаны целиком
//
// Мутационные тесты сдвигают торец готовой ленты и проверяют реакцию аудита.
// Расширенный набор проверяет ленты, поля, швы, контакты и меши на разных seed и шагах дорожной сетки,
// масштабы откатов городских контуров и воспроизводимость геометрии после восстановления тайлов.
import { describe, it, expect } from 'vitest';
import { monasteryModel } from '../monasteryModel.fixture';
import { getTileDefinitions } from '@fiefdom/shared/content/tileData';
import type { MultiPolygon, Point } from '@fiefdom/shared/geometry/types';
import { createDeck, drawPlayableTile, takeStartTile } from '@fiefdom/shared/game/deck';
import { resolveGameContent } from '@fiefdom/shared/content/resolveGameContent';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { applyTileToBoardAndRM, rotateFeature } from '@fiefdom/shared/game/tileUtils';
import { deserializeGameState, serializeGameState } from '@/state/gameSaveManager';
import type { TileFeature } from '@fiefdom/shared/game/types';
import { GEOMETRY_PARAMS } from '../config/loadedGeometryParams';
import { countSelfIntersections } from '../math/ringOverlap';
import { getPortPoint, HALF } from '../tile/generators/sides';
import { checkRoadRibbon, deformRoad, roadCurvature, roadLocks, roadRing, type RoadDiagnostic } from '../tile/roads/roadDeformation';
import { buildLineRibbon, sampleRoad } from '../tile/tessellate';
import { deformCities, type CityDiagnostic } from '../tile/cities/cityDeformation';
import { preservesRoadContacts, processTileGeometry as processTile, type ProcessOptions } from '../tile/geometryProcessor';
import { intersectPolygons } from '../math/booleanOps';
import { pointInPolygon } from '../math/pointInPolygon';
import { computeFieldPolygons } from '../tile/generators/field';
import { buildTileMesh } from '../tile/tileMesh';
import {
    CLIPPER_DEPENDENT_CODES,
    auditGeometry,
    auditSeams,
    auditTile,
    auditTiles,
    generateSeamBoard,
    type AuditPipelineOptions,
    type TileAudit,
} from './geometryAudit';

const tiles = getTileDefinitions();

/**
 * Геометрия строго из портов — как в целевом пайплайне — с закоммиченными
 * параметрами (geometryParams.json). Если подкрутить параметры в песочнице и
 * сохранить, тесты проверят именно их, а снимок сигнатур покажет, что изменилось.
 */
const GENERATED: AuditPipelineOptions = { geometryParams: GEOMETRY_PARAMS, monasteryModel };

/** Срезаем торцы на портах после процессора, чтобы проверять именно аудит. */
function breakRoadEnds(audit: TileAudit): TileAudit {
    const { tessellation } = audit.geometry;
    const lines = new Map([...tessellation.lines].map(([id, line]) => {
        const move = (p: Point, i: number): Point =>
            line.center[i].some(v => Math.abs(v) === HALF) ? [p[0] * 0.88, p[1] * 0.88] : p;
        return [id, { ...line, left: line.left.map(move), right: line.right.map(move) }];
    }));
    return auditGeometry({
        tessellation: GEOMETRY_PARAMS.tessellation,
        spots: GEOMETRY_PARAMS.spots,
        tileId: audit.tileId,
        seed: audit.seed,
        features: audit.features,
        result: { ...audit.geometry, tessellation: { ...tessellation, lines } },
    });
}

const byId = (audits: readonly TileAudit[]): Map<string, TileAudit> =>
    new Map(audits.map((a) => [a.tileId, a]));

const describeIssues = (audit: TileAudit, clipperDependent: boolean): string[] =>
    audit.issues
        .filter((i) => i.severity === 'error' && CLIPPER_DEPENDENT_CODES.has(i.code) === clipperDependent)
        .map((i) => `[${i.code}] ${i.message}`);

// 🏷 КОНТУРЫ ТАЙЛОВ
// В тестах переопределяем только свойства шума, связанные с конкретным сценарием.
function processTileGeometry(
    features: readonly TileFeature[],
    options: Pick<ProcessOptions, 'noiseSeed' | 'onRoadDiagnostic' | 'roadObstacles'> & {
        noise?: Partial<ProcessOptions['roadDeformation']> & { byType?: { city: Partial<ProcessOptions['cityNoise']> } };
    } = {},
) {
    const { noise, ...rest } = options;
    return processTile(features, {
        ...rest,
        junctionProps: GEOMETRY_PARAMS.junctionProps,
        decor: GEOMETRY_PARAMS.decor,
        noise: GEOMETRY_PARAMS.noise,
        roadDeformation: { ...GEOMETRY_PARAMS.noiseByType.road, ...noise },
        cityNoise: { ...GEOMETRY_PARAMS.noiseByType.city, ...noise?.byType?.city },
        tessellation: GEOMETRY_PARAMS.tessellation,
        junction: GEOMETRY_PARAMS.junction,
        monasteryShape: GEOMETRY_PARAMS.shapes.monastery,
        roadShape: GEOMETRY_PARAMS.shapes.road,
    });
}

describe('контуры тайлов (без булевых операций)', () => {
    const audits = auditTiles(tiles, GENERATED);

    it.each(audits.map((a) => a.tileId))('%s: нет ошибок аудита', (tileId) => {
        const audit = byId(audits).get(tileId)!;
        expect(describeIssues(audit, false)).toEqual([]);
    });

    it('геометрия детерминирована: одинаковые параметры дают одинаковые сигнатуры', () => {
        const again = auditTiles(tiles, GENERATED);
        expect(again.map((a) => a.signature)).toEqual(audits.map((a) => a.signature));
    });

    it('снимок сигнатур: любое изменение формы тайлов видно в диффе', () => {
        const snapshot = Object.fromEntries(audits.map((a) => [a.tileId, a.signature]));
        expect(snapshot).toMatchSnapshot();
    });
});

// 🌊 ШУМ
describe('шум Перлина', () => {
    // Тайлы, где есть контур, не лежащий целиком на границе тайла
    const WITH_FREE_CONTOURS = ['tile_CCFC', 'tile_CRRC', 'tile_RFRF'];

    it.each(WITH_FREE_CONTOURS)('%s: шум меняет свободные контуры городов и дорог', (id) => {
        const tile = tiles.find((t) => t.id === id)!;
        const noisy = auditTile(tile, { ...GENERATED, noiseEnabled: true });
        const clean = auditTile(tile, { ...GENERATED, noiseEnabled: false });
        expect(noisy.signature).not.toBe(clean.signature);
    });

    it('нулевые амплитуды дают ту же форму, что и выключенный шум', () => {
        const tile = tiles.find((t) => t.id === 'tile_CRRC')!;
        const zero = auditTile(tile, {
            ...GENERATED,
            geometryParams: {
                ...GEOMETRY_PARAMS,
                noiseByType: {
                    ...GEOMETRY_PARAMS.noiseByType,
                    city: { ...GEOMETRY_PARAMS.noiseByType.city, areaAmplitude: 0 },
                    road: { ...GEOMETRY_PARAMS.noiseByType.road, noiseAmplitude: 0, deformationAmplitude: 0 },
                },
            },
        });
        const clean = auditTile(tile, { ...GENERATED, noiseEnabled: false });
        expect(zero.signature).toBe(clean.signature);
    });

    it('даже при огромной амплитуде геометрия не выходит за тайл, а торцы дорог лежат на границе', () => {
        const audits = auditTiles(tiles, {
            ...GENERATED,
            geometryParams: {
                ...GEOMETRY_PARAMS,
                noiseByType: {
                    ...GEOMETRY_PARAMS.noiseByType,
                    city: { ...GEOMETRY_PARAMS.noiseByType.city, areaAmplitude: 40 },
                    road: { ...GEOMETRY_PARAMS.noiseByType.road, noiseAmplitude: 40 },
                },
            },
        });
        for (const audit of audits) {
            expect(audit.outOfTile).toBe(0);
            expect(audit.roadEndGap).toBe(0);
        }
    });

    it('крайние настройки дороги дают ограниченный детерминированный откат', () => {
        const diagnostics: number[] = [];
        const options: AuditPipelineOptions = {
            ...GENERATED,
            seedOverride: 'extreme-road',
            onRoadDiagnostic: (_, road) => diagnostics.push(road.scale),
            geometryParams: {
                ...GEOMETRY_PARAMS,
                noiseByType: {
                    ...GEOMETRY_PARAMS.noiseByType,
                    road: {
                        ...GEOMETRY_PARAMS.noiseByType.road,
                        noiseAmplitude: 1000,
                        noiseFrequency: 10,
                    },
                },
            },
        };
        const audits = auditTiles(tiles, options);
        const firstDiagnostics = diagnostics.splice(0);
        expect(firstDiagnostics).toContain(0);
        expect(auditTiles(tiles, options).map(a => a.signature)).toEqual(audits.map(a => a.signature));
        expect(diagnostics).toEqual(firstDiagnostics);
        for (const audit of audits) {
            expect(audit.issues.filter(i => i.severity === 'error')).toEqual([]);
            for (const line of audit.geometry.tessellation.lines.values()) {
                expect(line.center.flat().every(Number.isFinite)).toBe(true);
                expect(countSelfIntersections(roadRing(line), true)).toBe(0);
            }
        }
    });

    it('мутация: аудит ловит смещённые торцы дорог', () => {
        const audits = auditTiles(tiles, GENERATED).map(breakRoadEnds);
        const flagged = audits.filter((a) =>
            a.issues.some((i) => i.code === 'out-of-tile' || i.code === 'road-end-gap')
        );
        expect(flagged.length).toBeGreaterThan(0);
    });
});

// 🧵 ШВЫ
describe('однооктавный шум города', () => {
    it('откатывает амплитуду из эталона и оставляет закреплённые рёбра', () => {
        const square: MultiPolygon = [[[[-40, -40], [40, -40], [40, 40], [-40, 40]]]];
        const base = new Map([['city', square]]);
        const params = { areaAmplitude: 10, areaFrequency: 0.01, fadeDistance: 0 };
        const full = deformCities(base, () => 1, params, () => undefined);
        expect(full.diagnostic.scale).toBe(1);
        const half = deformCities(base, () => 1, { ...params, areaAmplitude: 20 }, () => undefined);
        expect(half.diagnostic).toMatchObject({ scale: 0.5, reason: 'граница тайла' });
        expect(half.areas).toEqual(full.areas);
        const clean = deformCities(base, () => 1, { ...params, areaAmplitude: 40 }, () => undefined);
        expect(clean.diagnostic.scale).toBe(0);
        expect(clean.areas).toBe(base);

        const pinned: MultiPolygon = [[[[-50, -50], [50, -50], [30, 0], [-30, 0]]]];
        const result = deformCities(new Map([['city', pinned]]), () => 1, params, () => undefined);
        expect(result.areas.get('city')?.[0][0].slice(0, 2)).toEqual(pinned[0][0].slice(0, 2));
    });

    it('штатный контур сохраняет масштаб деформации при разной плотности сетки', () => {
        const tile = tiles.find(tile => tile.id === 'tile_CFCF')!;
        const sample = (citySampleSpacing: number, seedOverride: string) => {
            const diagnostics: CityDiagnostic[] = [];
            const result = auditTile(tile, {
                ...GENERATED,
                seedOverride,
                onCityDiagnostic: diagnostic => diagnostics.push(diagnostic),
                geometryParams: {
                    ...GEOMETRY_PARAMS,
                    tessellation: { ...GEOMETRY_PARAMS.tessellation, citySampleSpacing },
                },
            });
            expect(describeIssues(result, true)).toEqual([]);
            return { signature: result.signature, peak: diagnostics[0].maxOffset };
        };
        const dense = sample(3, 'city-scale');
        const coarse = sample(7, 'city-scale');
        expect(dense).toEqual(sample(3, 'city-scale'));
        expect(dense.signature).not.toEqual(sample(3, 'city-other').signature);
        expect(dense.peak).toBeGreaterThan(1);
        expect(Math.abs(coarse.peak - dense.peak)).toBeLessThan(0.65);
    });
});

describe('швы между тайлами', () => {
    const SEEDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

    it('доска всегда собирается', () => {
        for (const seed of SEEDS) {
            expect(generateSeamBoard(tiles, 6, 4, seed)).not.toBeNull();
        }
    });

    it('на корректной геометрии типы поверхности на стыках совпадают', () => {
        const audits = byId(auditTiles(tiles, GENERATED));
        for (const seed of SEEDS) {
            const board = generateSeamBoard(tiles, 6, 4, seed)!;
            const report = auditSeams(board, audits);
            expect(report.pairs.length).toBe(6 * 3 + 5 * 4);
            expect(report.badPairs).toBe(0);
        }
    });

    it('перепад высоты при равных поверхностях попадает в сводку и подсветку', () => {
        const tile = tiles.find(t => t.id === 'tile_RFRF')!;
        const board = [0, 1].map(row => ({ tile, row, col: 0, rotation: 0 as const }));
        const audits = byId([auditTile(tile, GENERATED)]);
        const report = auditSeams(board, audits, { sampleHeight: (_, [, z]) => z > 0 ? 1 : 0 });
        expect(report.badPairs).toBe(1);
        expect(report.pairs[0]).toMatchObject({ failed: true, heightGap: 1, missingHeights: 0 });
        expect(report.pairs[0].mismatchSegments).toHaveLength(1);
        expect(report.pairs[0].roadWidth[0]).toBeGreaterThan(0);
        const unknown = auditSeams(board, audits, { sampleHeight: () => null, samples: 7 });
        expect(unknown.pairs[0]).toMatchObject({ heightGap: null, missingHeights: 7 });
        const broken = auditSeams(board, audits, { checkDetails: () => ['Разрыв стены'] });
        expect(broken.badPairs).toBe(1);
        expect(broken.pairs[0].mismatchSegments).toHaveLength(1);
    });

    it('мутация: при сломанных краях хотя бы один стык расходится', () => {
        const tile = tiles.find(t => t.id === 'tile_RFRF')!;
        const broken = { ...tile, id: 'broken_RFRF' };
        const audits = byId([auditTile(tile, GENERATED), breakRoadEnds(auditTile(broken, GENERATED))]);
        const board = [{ tile, col: 0, row: 0, rotation: 0 }, { tile: broken, col: 0, row: 1, rotation: 0 }] as const;
        expect(auditSeams(board, audits).badPairs).toBe(1);
    });
});

describe('расширенный аудит дорожных лент', () => {
    it.each([0, 90, 180, 270] as const)('все типы тайлов, поворот %d°', (rotation) => {
        const rotated = tiles.map(tile => ({
            ...tile,
            features: tile.features.map(feature => rotateFeature(feature, rotation)),
        }));
        const seedOf = (seed: number) => 'road-audit-' + seed;
        const variants = new Map<string, Set<string>>();
        const fullAudit = process.env.FIEFDOM_FULL_ROAD_AUDIT === '1';
        const seedCount = rotation === 0 || fullAudit ? 32 : 4;
        const stats = { invalidRoads: 0, vertices: 0, triangles: 0, generationMs: 0 };
        const byType = new Map<RoadDiagnostic['type'], {
            scales: Record<number, number>; maxOffset: number; rejections: Partial<Record<NonNullable<RoadDiagnostic['reason']>, number>>;
        }>();
        const cityStats = { scales: { 0: 0, 0.5: 0, 1: 0 }, maxOffset: 0, rejections: {} as Partial<Record<NonNullable<CityDiagnostic['reason']>, number>> };
        for (let i = 0; i < seedCount; i++) {
            const options = { ...GENERATED, seedOverride: seedOf(i) };
            const audits = auditTiles(rotated, fullAudit ? {
                ...options,
                onRoadDiagnostic: (_, road) => {
                    const entry = byType.get(road.type) ?? { scales: { 0: 0, 0.5: 0, 1: 0 }, maxOffset: 0, rejections: {} };
                    entry.scales[road.scale]++;
                    entry.maxOffset = Math.max(entry.maxOffset, road.maxOffset);
                    if (road.reason) entry.rejections[road.reason] = (entry.rejections[road.reason] ?? 0) + 1;
                    byType.set(road.type, entry);
                },
                onCityDiagnostic: ({ scale, maxOffset, reason }) => {
                    cityStats.scales[scale]++;
                    cityStats.maxOffset = Math.max(cityStats.maxOffset, maxOffset);
                    if (reason) cityStats.rejections[reason] = (cityStats.rejections[reason] ?? 0) + 1;
                },
            } : options);
            const base = auditTiles(rotated, {
                ...options,
                geometryParams: {
                    ...GEOMETRY_PARAMS,
                    noiseByType: {
                        ...GEOMETRY_PARAMS.noiseByType,
                        road: { ...GEOMETRY_PARAMS.noiseByType.road, noiseAmplitude: 0, deformationAmplitude: 0 },
                    },
                },
            });
            for (const [j, audit] of audits.entries()) {
                const label = [audit.tileId, rotation, audit.seed].join(' / ');
                const result = audit.geometry;
                const reference = base[j].geometry;
                expect(audit.issues.filter(issue => issue.severity === 'error'), label).toEqual([]);
                if (fullAudit) {
                    const mesh = buildTileMesh(result, audit.features, GEOMETRY_PARAMS.mesh);
                    expect(mesh.stats.maxTopDeviation, `${label} / ${mesh.stats.worstTopPolygon}`).toBeLessThan(1e-6);
                    expect(mesh.positions.every(Number.isFinite), label).toBe(true);
                    stats.invalidRoads += result.invalidRoads?.length ?? 0;
                    stats.vertices += mesh.stats.vertices;
                    stats.triangles += mesh.stats.triangles;
                    stats.generationMs += audit.elapsedMs;
                }
                expect(result.fields.fieldPolygons.map(p => p.length).sort(), label)
                    .toEqual(reference.fields.fieldPolygons.map(p => p.length).sort());
                expect([...result.assignments.fieldBinding ?? []], label).toEqual([...reference.assignments.fieldBinding ?? []]);
                expect(result.decorations.junctionRings.length, label).toBe(reference.decorations.junctionRings.length);

                for (const feature of audit.features.filter(f => f.type === 'road')) {
                    const line = result.tessellation.lines.get(feature.id)!;
                    const clean = reference.tessellation.lines.get(feature.id)!;
                    const last = line.center.length - 1;
                    const portWidth = 2 * line.halfWidth;
                    expect(line.left.length, label).toBe(line.center.length);
                    expect(line.right.length, label).toBe(line.center.length);
                    expect(countSelfIntersections(roadRing(line), true), label).toBe(0);
                    for (const ring of [line.center, line.left, line.right]) {
                        expect(ring.every(p => p.every(v => Number.isFinite(v) && Math.abs(v) <= HALF + 1e-6)), label).toBe(true);
                        expect(ring.slice(1).every(([x, y], k) => Math.hypot(x - ring[k][0], y - ring[k][1]) > 1e-6), label).toBe(true);
                    }
                    for (const port of feature.ports) {
                        const [x, y] = getPortPoint(port);
                        const start = line.center[0][0] === x && line.center[0][1] === y;
                        const k = start ? 0 : last;
                        const adjacent = start ? 1 : last - 1;
                        const alongEdge = Math.abs(x) === HALF ? 1 : 0;
                        expect(line.center[k], label).toEqual([x, y]);
                        expect(line.center[adjacent][alongEdge], label).toBe(line.center[k][alongEdge]);
                        expect(line.left[k], label).toEqual(clean.left[k]);
                        expect(line.right[k], label).toEqual(clean.right[k]);
                        expect(Math.abs(line.right[k][alongEdge] - line.left[k][alongEdge]), label).toBe(portWidth);
                    }
                    const widths = line.center.map((_, k) =>
                        Math.hypot(line.right[k][0] - line.left[k][0], line.right[k][1] - line.left[k][1]));
                    const approach = !!result.monastery?.footprint;
                    const entranceRatio = GEOMETRY_PARAMS.shapes.road.entranceWidthRatio;
                    const minWidth = portWidth * (approach ? entranceRatio : 1);
                    expect(Math.min(...widths), label).toBeGreaterThanOrEqual(minWidth - 1e-6);
                    expect(Math.max(...widths), label).toBeLessThanOrEqual(portWidth + 1e-6);
                    if (approach) {
                        expect(widths[last], label).toBeCloseTo(portWidth * entranceRatio);
                        expect(line.center[last], label).toEqual(clean.center[last]);
                        expect(line.center[last - 1], label).toEqual(clean.center[last - 1]);
                    }
                    const curvatureRatios = line.center.slice(1, -1).map((b, k) =>
                        roadCurvature(line.center[k], b, line.center[k + 2]) * widths[k + 1] / 2);
                    expect(Math.max(...curvatureRatios), label).toBeLessThan(1);
                    expect(result.clipping.clippedLines.get(feature.id)?.length, label)
                        .toBe(reference.clipping.clippedLines.get(feature.id)?.length);
                    const key = audit.tileId + '/' + feature.id;
                    const shapes = variants.get(key) ?? new Set<string>();
                    shapes.add(JSON.stringify(line.center));
                    variants.set(key, shapes);
                }
            }
        }
        const straightVariants = [...variants].find(([key]) => key.startsWith('tile_RFRF/'));
        expect(straightVariants?.[1].size ?? 0).toBeGreaterThan(1);
        if (seedCount === 32) {
            const monasteryVariants = [...variants].find(([key]) => key.startsWith('tile_FFRF-M/'));
            expect(monasteryVariants?.[1].size ?? 0).toBeGreaterThan(1);
        }
        if (fullAudit) {
            console.info(`Дорожный аудит ${rotation}°, ${seedCount * tiles.length} тайлов`, stats, Object.fromEntries(byType));
            console.info(`Городской аудит ${rotation}°`, cityStats);
        }
    }, 30_000);

    it('сквозная прямая заметно отклоняется на длинном участке оси', () => {
        const tile = tiles.find(t => t.id === 'tile_RFRF')!;
        // Проверяем выразительность сохранённого пресета и разброс на разных seed.
        const lineFor = (seedOverride: string) =>
            [...auditTile(tile, {
                ...GENERATED, seedOverride,
            }).geometry.tessellation.lines.values()][0];
        const standard = lineFor(tile.id);
        const peak = Math.max(...standard.center.map(([x]) => Math.abs(x)));
        expect(peak).toBeGreaterThan(5);
        // Ищем пересечения порога на сегментах, чтобы величина не теряла
        // по части шага при переходе к более редкой дорожной сетке.
        const crossings = standard.center.slice(1).flatMap(([x, y], i) => {
            const [px, py] = standard.center[i];
            const from = Math.abs(px) - peak / 2;
            const to = Math.abs(x) - peak / 2;
            return (from < 0) === (to < 0) ? [] : [py + (y - py) * from / (from - to)];
        });
        expect(crossings[crossings.length - 1] - crossings[0]).toBeGreaterThan(30);

        const peaks = Array.from({ length: 32 }, (_, i) =>
            Math.max(...lineFor('road-audit-' + i).center.map(([x]) => Math.abs(x))));
        peaks.sort((a, b) => a - b);
        expect(peaks[peaks.length / 2]).toBeGreaterThan(5);
    });

    it('сужение дороги у монастыря входит в базовую площадь', () => {
        const tile = tiles.find(t => t.id === 'tile_FFRF-M')!;
        const clean = auditTile(tile, { ...GENERATED, noiseEnabled: false });
        expect(clean.geometry.tessellation.lines.size).toBeGreaterThan(0);
        expect(clean.maxAreaDrift).toBeCloseTo(0, 8);
    });

    it('плотность тесселяции контуров не влияет на рабочую дорожную ось', () => {
        const tile = tiles.find(t => t.id === 'tile_FRRF')!;
        const coarse = auditTile(tile, {
            ...GENERATED,
            geometryParams: {
                ...GEOMETRY_PARAMS,
                tessellation: { ...GEOMETRY_PARAMS.tessellation, curveDensity: 0.01 },
            },
        });
        const dense = auditTile(tile, {
            ...GENERATED,
            geometryParams: {
                ...GEOMETRY_PARAMS,
                tessellation: { ...GEOMETRY_PARAMS.tessellation, curveDensity: 2 },
            },
        });
        expect(coarse.geometry.tessellation.lines).toEqual(dense.geometry.tessellation.lines);
    });

    it.each([1, 6])('аудит всех типов тайлов при шаге дорожной сетки %d', roadSampleSpacing => {
        const audits = auditTiles(tiles, { ...GENERATED, geometryParams: { ...GEOMETRY_PARAMS, tessellation: { ...GEOMETRY_PARAMS.tessellation, roadSampleSpacing } } });
        for (const audit of audits) {
            expect(describeIssues(audit, true), audit.tileId).toEqual([]);
            for (const line of audit.geometry.tessellation.lines.values()) {
                expect(checkRoadRibbon(line), audit.tileId).toBeUndefined();
            }
        }
    });

    it('стыкует дороги с разными seed и шагами сетки с общей касательной и шириной', () => {
        const tile = tiles.find(t => t.id === 'tile_RFRF')!;
        const line = (seedOverride: string, roadSampleSpacing: number) => [...auditTile(tile, {
            ...GENERATED,
            seedOverride,
            geometryParams: {
                ...GEOMETRY_PARAMS,
                tessellation: { ...GEOMETRY_PARAMS.tessellation, roadSampleSpacing },
            },
        }).geometry.tessellation.lines.values()][0];
        const north = line('seam-north', 6);
        const south = line('seam-south', 1);
        const last = north.center.length - 1;
        expect(south.center.length).toBeGreaterThan(north.center.length);
        const toNorth = ([x, y]: Point): Point => [x, y + 100];
        expect(north.center[last]).toEqual(toNorth(south.center[0]));
        expect(north.left[last]).toEqual(toNorth(south.left[0]));
        expect(north.right[last]).toEqual(toNorth(south.right[0]));
        expect(north.center[last - 1][0]).toBe(south.center[1][0]);
    });

    it('сохраняет закреплённые участки целиком и возвращает короткую ленту из закреплённых сечений', () => {
        const line = (length: number, endpointLockLength: number) => {
            const feature: TileFeature = {
                id: 'road', type: 'road', ports: [], meepleSpot: { x: 0, y: -50 + length / 2 },
                geometry: { kind: 'line', lineWidth: 10, start: [0, -50], path: [{ type: 'line', to: [0, -50 + length] }] },
            };
            const diagnostics: RoadDiagnostic[] = [];
            const { tessellation } = processTileGeometry([feature], {
                noiseSeed: 'road-audit-2', noise: { noiseAmplitude: 2, endpointLockLength },
                onRoadDiagnostic: (_, road) => diagnostics.push(road),
            });
            return { result: tessellation.lines.get(feature.id)!, diagnostic: diagnostics[0] };
        };
        const { result, diagnostic } = line(100, 8);
        const { base, lockIndices: [start, end] } = diagnostic;
        expect(diagnostic.maxOffset).toBeGreaterThan(0);
        for (const edge of ['center', 'left', 'right'] as const) {
            expect(result[edge].slice(0, start + 1)).toEqual(base[edge].slice(0, start + 1));
            expect(result[edge].slice(end)).toEqual(base[edge].slice(end));
        }
        const short = line(7, 4);
        expect(short.result).toEqual(short.diagnostic.base);
        expect(short.diagnostic.scale).toBe(0);
    });

    it('ограничивает полиномиальный изгиб короткой дороги при выключенном Перлине', () => {
        const settings = { ...GEOMETRY_PARAMS.noiseByType.road, noiseAmplitude: 0 };
        const bend = (length: number) => {
            const samples = sampleRoad({
                kind: 'line', lineWidth: 10, start: [-50, 0], path: [{ type: 'line', to: [-50 + length, 0] }],
            }, settings.endpointLockLength, 2);
            const base = buildLineRibbon(samples.center, 5);
            const result = deformRoad(samples, base, roadLocks(samples), settings, 'short-road', undefined,
                [], 0, line => line, () => undefined);
            expect(result.scale).toBe(0);
            expect(result.deformationScale).toBeGreaterThan(0);
            return Math.max(...result.line.center.map(([, y]) => Math.abs(y)));
        };
        expect(bend(25)).toBeLessThan(bend(100) / 4);
    });

    it('сохраняет простой контур поля вплотную к деформированной дороге у города', () => {
        const tile = tiles.find(tile => tile.id === 'tile_CCRC-S')!;
        const rotated = { ...tile, features: tile.features.map(feature => rotateFeature(feature, 270)) };
        const audit = auditTile(rotated, { ...GENERATED, seedOverride: 'road-audit-17' });
        for (const polygon of audit.geometry.fields.fieldPolygons) {
            for (const ring of polygon) expect(countSelfIntersections(ring, true)).toBe(0);
        }
        expect(buildTileMesh(audit.geometry, audit.features, GEOMETRY_PARAMS.mesh).stats.maxTopDeviation).toBeLessThan(1e-6);
    });
});

describe('геометрия экземпляров колоды', () => {
    const content = resolveGameContent({ expansions: [] });
    const deckForSeed = (seed: string) => createDeck(content.tiles, seed, value => value);
    it('воспроизводит геометрию всей колоды по зерну и различает экземпляры одного типа', () => {
        const signatures = (seed: string) => deckForSeed(seed).map(tile => auditTile(tile, GENERATED).signature);
        const deck = deckForSeed('party-a');
        expect(new Set(deck.map(tile => tile.geometrySeed)).size).toBe(deck.length);
        expect(deck.map(tile => tile.geometrySeed)).toEqual(deck.map((tile, i) => `party-a:${tile.id}:${i}`));
        const first = signatures('party-a');
        expect(signatures('party-a')).toEqual(first);
        expect(signatures('party-b')).not.toEqual(first);
        const straights = deck.flatMap((tile, i) => tile.id === 'tile_RFRF' ? [first[i]] : []);
        expect(new Set(straights).size).toBeGreaterThan(1);
        const other = deckForSeed('party-b').find(tile => tile.id === 'tile_RFRF')!;
        expect(auditTile(other, GENERATED).signature).not.toBe(straights[0]);
    });

    it('сохраняет зерно при выдаче, размещении с поворотом и чтении сохранения', () => {
        const { startTile, deck } = takeStartTile(deckForSeed('party-save'), content.startTileId);
        const start = applyTileToBoardAndRM(new Map(), new RegionManager(), startTile, 0, 0, 0);
        const { drawnTile, newDeck } = drawPlayableTile(deck, start.newBoard);
        expect(drawnTile).not.toBeNull();
        const drawn = drawnTile!;
        expect(deck).toContain(drawn);
        const placed = applyTileToBoardAndRM(start.newBoard, start.newRM, drawn, 1, 0, 90);
        const snapshot = serializeGameState({
            content,
            board: placed.newBoard, regionManager: placed.newRM, players: [], deck: newDeck, drawnTile: drawn,
            phase: 'placeTile', totalTiles: deck.length + 1, currentTurn: 0, lastPlacedTiles: new Map(),
            showRegions: true, showDeadCells: true, enabledDeckView: true, gameStartTime: null, lobbyPlayers: [],
        });
        const restored = deserializeGameState(JSON.parse(JSON.stringify(snapshot)));
        const restoredTile = restored.board.get('1,0')!;
        expect(restored.board.get('0,0')?.geometrySeed).toBe(startTile.geometrySeed);
        expect(restoredTile.rotation).toBe(90);
        expect(restoredTile.geometrySeed).toBe(drawn.geometrySeed);
        expect(restored.drawnTile?.geometrySeed).toBe(drawn.geometrySeed);
        expect(restored.deck.map(tile => tile.geometrySeed)).toEqual(newDeck.map(tile => tile.geometrySeed));
        expect(auditTile({ ...drawn, geometrySeed: restoredTile.geometrySeed }, GENERATED).geometry)
            .toEqual(auditTile(drawn, GENERATED).geometry);
    });
});

describe('совместная проверка дорожных лент и препятствий', () => {
    const contact = (from: number, to: number, bottom = 0, top = 5): MultiPolygon =>
        [[[[from, bottom], [to, bottom], [to, top], [from, top]]]];

    it('разрешает изменение формы связного контакта', () => {
        expect(preservesRoadContacts(contact(0, 10), contact(-1, 11))).toBe(true);
        expect(preservesRoadContacts(contact(0, 10), contact(-4, 11))).toBe(true);
    });

    it('отклоняет появление или исчезновение области контакта', () => {
        expect(preservesRoadContacts(contact(0, 10), [])).toBe(false);
        expect(preservesRoadContacts([], contact(0, 10))).toBe(false);
    });

    it('отклоняет перенос контакта в несвязанную зону', () => {
        expect(preservesRoadContacts(contact(0, 10), contact(2, 12))).toBe(true);
        expect(preservesRoadContacts(contact(0, 10), contact(11, 15))).toBe(false);
    });

    it('требует взаимно однозначного соответствия при прежнем числе областей', () => {
        const before = [...contact(0, 12), ...contact(15, 20)];
        const after = [...contact(0, 5), ...contact(7, 12)];
        expect(preservesRoadContacts(before, after)).toBe(false);
        expect(preservesRoadContacts(before, [...contact(15, 20), ...contact(0, 12)])).toBe(true);
    });

    const straight = (id: string, x: number): TileFeature => ({
        id, type: 'road', ports: [], meepleSpot: { x, y: 0 },
        geometry: { kind: 'line', lineWidth: 12, start: [x, -HALF], path: [{ type: 'line', to: [x, HALF] }] },
    });

    it('направляет близкие независимые дороги в разные стороны', () => {
        const features = [straight('left', -6.4), straight('right', 6.4)];
        for (let i = 0; i < 16; i++) {
            const result = processTileGeometry(features, {
                noiseSeed: 'roads-contact-' + i,
                noise: { noiseAmplitude: 0, deformationAmplitude: 15 },
            });
            const [a, b] = [...result.tessellation.lines.values()];
            expect(intersectPolygons([[roadRing(a)]], [[roadRing(b)]])).toEqual([]);
            expect(a.center[Math.floor(a.center.length / 2)][0]).toBeLessThan(-6.4);
            expect(b.center[Math.floor(b.center.length / 2)][0]).toBeGreaterThan(6.4);
            const reversed = processTileGeometry([...features].reverse(), {
                noiseSeed: 'roads-contact-' + i, noise: { noiseAmplitude: 0, deformationAmplitude: 15 },
            });
            expect(reversed.tessellation.lines.get('left')).toEqual(a);
            expect(reversed.tessellation.lines.get('right')).toEqual(b);
        }
    });

    it('отклоняет новые пересечения с городом при неизменном городском контуре', () => {
        const city: TileFeature = {
            id: 'city', type: 'city', ports: [], meepleSpot: { x: 10, y: 0 },
            geometry: {
                kind: 'area', start: [6.4, -15], outline: [
                    { type: 'line', to: [16, -15] }, { type: 'line', to: [16, 15] },
                    { type: 'line', to: [6.4, 15] }, { type: 'close' },
                ],
            },
        };
        const features = [straight('road', 0), city];
        const clean = processTileGeometry(features);
        for (let i = 0; i < 16; i++) {
            const result = processTileGeometry(features, {
                noiseSeed: 'city-contact-' + i,
                noise: { noiseAmplitude: 0, deformationAmplitude: 15, byType: { city: { areaAmplitude: 0 } } },
            });
            const line = result.tessellation.lines.get('road')!;
            const area = result.tessellation.areas.get('city')!;
            expect(area).toEqual(clean.tessellation.areas.get('city'));
            expect(intersectPolygons([[roadRing(line)]], area)).toEqual([]);
            expect(line.center[Math.floor(line.center.length / 2)][0]).toBeLessThan(0);
        }
    });

    it('учитывает переданный футпринт и сохраняет основной изгиб при недопустимом шуме', () => {
        const feature = straight('road', 0);
        const obstacle: MultiPolygon = [[[[6.5, -20], [20, -20], [20, 20], [6.5, 20]]]];
        const generate = (noiseAmplitude: number) => {
            const diagnostics: RoadDiagnostic[] = [];
            const result = processTileGeometry([feature], {
                noiseSeed: 'future-garden', roadObstacles: obstacle,
                noise: { noiseAmplitude, noiseFrequency: 0.07 },
                onRoadDiagnostic: (_, road) => diagnostics.push(road),
            });
            const line = result.tessellation.lines.get(feature.id)!;
            expect(intersectPolygons([[roadRing(line)]], obstacle)).toEqual([]);
            expect(line.center[Math.floor(line.center.length / 2)][0]).toBeLessThan(0);
            return { line, diagnostic: diagnostics[0] };
        };
        const pure = generate(0);
        expect(pure.diagnostic.deformationScale).toBe(1);
        for (const amplitude of [1.5, 8]) expect(generate(amplitude).diagnostic.deformationScale).toBe(1);
        const extreme = generate(1000);
        expect(extreme.diagnostic.scale).toBe(0);
        expect(extreme.line).toEqual(pure.line);
    });

    it('помечает базовое наложение дороги на город вне ворот', () => {
        const city: TileFeature = {
            id: 'city', type: 'city', ports: [], meepleSpot: { x: 10, y: 0 },
            geometry: {
                kind: 'area', start: [5.8, -4], outline: [
                    { type: 'line', to: [12, -4] }, { type: 'line', to: [12, 4] },
                    { type: 'line', to: [5.8, 4] }, { type: 'close' },
                ],
            },
        };
        const reasons = new Set<RoadDiagnostic['reason']>();
        for (let i = 0; i < 16; i++) {
            const result = processTileGeometry([straight('road', 0), city], {
                noiseSeed: 'city-contact-' + i,
                noise: { noiseAmplitude: 0, deformationAmplitude: 15, byType: { city: { areaAmplitude: 0 } } },
                onRoadDiagnostic: (_, road) => reasons.add(road.reason),
            });
            const line = result.tessellation.lines.get('road')!;
            const area = result.tessellation.areas.get('city')!;
            expect(intersectPolygons([[roadRing(line)]], area, 4)).toHaveLength(1);
            expect(result.clipping.unclippedLines.has('road')).toBe(false);
            expect(intersectPolygons(result.clipping.clippedLines.get('road')!, area, 8)).toEqual([]);
            expect(result.invalidRoads).toEqual(['road']);
        }
        expect(reasons).toEqual(new Set(['базовая геометрия']));
    });

    it('помечает ошибку базового генератора при вырожденной дороге', () => {
        const feature: TileFeature = {
            ...straight('broken', 0),
            geometry: { kind: 'line', lineWidth: 12, start: [0, -HALF], path: [{ type: 'line', to: [0, -HALF] }] },
        };
        const result = processTileGeometry([feature], { noiseSeed: 'invalid' });
        const audit = auditGeometry({
            tessellation: GEOMETRY_PARAMS.tessellation,
            spots: GEOMETRY_PARAMS.spots,
            tileId: 'broken',
            seed: 'invalid',
            features: [feature],
            result,
        });
        expect(audit.issues.map(i => i.code)).toContain('road-base');
    });
});

describe('нормальная лента у монастыря', () => {
    const tile = tiles.find(t => t.id === 'tile_FFRF-M')!;
    const approach = (scale: number) => auditTile(tile, {
        ...GENERATED,
        noiseEnabled: false,
        geometryParams: {
            ...GEOMETRY_PARAMS,
            shapes: {
                ...GEOMETRY_PARAMS.shapes,
                monastery: { ...GEOMETRY_PARAMS.shapes.monastery, scale },
                road: { ...GEOMETRY_PARAMS.shapes.road, width: 24, entranceWidthRatio: 1, entranceTaperLength: 5 },
            },
        },
    });

    it('строит нормальную ленту для ширины 24 при размере модели 60', () => {
        const result = approach(0.6);
        const [line] = result.geometry.tessellation.lines.values();
        expect(result.geometry.invalidRoads).toBeUndefined();
        expect(checkRoadRibbon(line, line)).toBeUndefined();
    });

    it('строит нормальную ленту даже для самого короткого широкого подхода', () => {
        const result = approach(0.8);
        const [line] = result.geometry.tessellation.lines.values();
        expect(result.geometry.invalidRoads).toBeUndefined();
        expect(checkRoadRibbon(line)).toBeUndefined();
    });
});

// 🏛 ПЛОЩАДИ НА ПЕРЕКРЁСТКАХ
// «Заливка» площади = её часть вне дорожных полос. Она должна
// складываться ТОЛЬКО из скруглённых углов между дорогами:
// при радиусе 0 она равна нулю, иначе площадь где-то не совпала бы
// с краем зашумлённой дороги (ступенька или щель).
describe('площади на перекрёстках', () => {
    const junctionTiles = tiles.filter(
        (t) => t.features.filter((f) => f.type === 'road').length >= 3
    );
    const junctionIds = junctionTiles.map((t) => t.id);

    const roadsOf = (id: string): number =>
        tiles.find((t) => t.id === id)!.features.filter((f) => f.type === 'road').length;

    it('в наборе есть тайлы с перекрёстками', () => {
        expect(junctionIds.length).toBeGreaterThan(0);
    });

    it.each(junctionIds)('%s: при радиусе 0 площадь точно повторяет края дорог', (id) => {
        const tile = tiles.find((t) => t.id === id)!;
        const audit = auditTile(tile, {
            ...GENERATED,
            geometryParams: {
                ...GEOMETRY_PARAMS,
                junction: { ...GEOMETRY_PARAMS.junction, cornerRadius: 0 },
                noiseByType: {
                    ...GEOMETRY_PARAMS.noiseByType,
                    road: { ...GEOMETRY_PARAMS.noiseByType.road, noiseAmplitude: 12 },
                },
            },
        });
        expect(audit.geometry.decorations.junctionRings.length).toBeGreaterThan(0);
        expect(audit.junctionExcessArea).toBeLessThan(1);
    });

    it.each(junctionIds)('%s: скругление добавляет заливку, но не больше треугольников угла', (id) => {
        const tile = tiles.find((t) => t.id === id)!;
        const radius = 12;
        const audit = auditTile(tile, {
            ...GENERATED,
            geometryParams: {
                ...GEOMETRY_PARAMS,
                junction: { ...GEOMETRY_PARAMS.junction, cornerRadius: radius },
                noiseByType: {
                    ...GEOMETRY_PARAMS.noiseByType,
                    road: { ...GEOMETRY_PARAMS.noiseByType.road, noiseAmplitude: 12 },
                },
            },
        });
        expect(audit.junctionExcessArea).toBeGreaterThan(1);
        expect(audit.junctionExcessArea).toBeLessThan(roadsOf(id) * (radius * radius) / 2);
    });

    // До амплитуды ~16 сами дороги остаются простыми; площадь не должна ломаться раньше них
    it.each(junctionIds)('%s: контур площади простой и лежит внутри тайла при сильном шуме', (id) => {
        const tile = tiles.find((t) => t.id === id)!;
        const audit = auditTile(tile, {
            ...GENERATED,
            geometryParams: {
                ...GEOMETRY_PARAMS,
                noiseByType: {
                    ...GEOMETRY_PARAMS.noiseByType,
                    road: { ...GEOMETRY_PARAMS.noiseByType.road, noiseAmplitude: 16 },
                },
            },
        });
        expect(describeIssues(audit, false)).toEqual([]);
        expect(audit.outOfTile).toBe(0);
    });
});

// ✂️ БУЛЕВЫ ОПЕРАЦИИ (нужен настоящий clipper2-ts)
describe('булевы операции', () => {
    const audits = auditTiles(tiles, GENERATED);

    it('сохраняет отдельное поле и его отверстие внутри кольцевого препятствия', () => {
        const square = (radius: number): Point[] =>
            [[-radius, -radius], [radius, -radius], [radius, radius], [-radius, radius]];
        const fields = computeFieldPolygons([[square(30), square(20)], [square(5)]]);
        const inside = (x: number) => fields.some(polygon => pointInPolygon([x, 0], polygon));
        expect(fields.map(polygon => polygon.length)).toEqual([2, 2]);
        expect([0, 10, 25, 40].map(inside)).toEqual([false, true, false, true]);
    });

    it.each(audits.map((a) => a.tileId))('%s: все поля получили полигоны, дороги не вырезаны', (tileId) => {
        const audit = byId(audits).get(tileId)!;
        expect(describeIssues(audit, true)).toEqual([]);
    });
});
