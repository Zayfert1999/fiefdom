/** Проверяет определение узла по портам, общие сечения, скругление и отсутствие наложений. */
import { describe, it, expect } from 'vitest';
import { getTileDefinitions } from '@fiefdom/shared/content/tileData';
import type { Point } from '@fiefdom/shared/geometry/types';
import { GEOMETRY_PARAMS } from '../../config/loadedGeometryParams';
import { auditTile, type AuditTile } from '../../diagnostics/geometryAudit';
import { countSelfIntersections, ringsOverlap } from '../../math/ringOverlap';
import { signedArea as ringArea } from '../../regions/regionStitch';

const tiles = getTileDefinitions();
const tileById = (id: string): AuditTile => tiles.find(tile => tile.id === id)!;
const JUNCTIONS = ['tile_CRRR', 'tile_FRRR', 'tile_RRRR'];
const SEEDS = Array.from({ length: 30 }, (_, i) => String(i + 1));
type Pt = Point;
const selfIntersections = (ring: readonly Point[]) => countSelfIntersections(ring, true);
const samePoint = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;

function distanceToSegment(p: Point, a: Point, b: Point): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

describe('дорожный перекрёсток', () => {
    it('определяет узел по портам, сохраняет сквозной край и общие поперечники при смене seed', () => {
        const tile = tileById('tile_FRRR');
        const base = auditTile(tile, { geometryParams: GEOMETRY_PARAMS, noiseEnabled: false }).geometry;
        const [junction] = base.decorations.junctions;
        expect(junction.center).toEqual([0, 0]);
        expect(junction.cuts).toHaveLength(3);
        expect(junction.geometry.outline.filter(segment => segment.type === 'quadratic')).toHaveLength(2);
        for (const seedOverride of SEEDS) {
            const result = auditTile(tile, { geometryParams: GEOMETRY_PARAMS, seedOverride }).geometry;
            expect(result.decorations).toEqual(base.decorations);
            for (const { roadId, index } of junction.cuts) {
                const road = result.tessellation.lines.get(roadId)!;
                const reference = base.tessellation.lines.get(roadId)!;
                expect(road.left[index]).toEqual(reference.left[index]);
                expect(road.right[index]).toEqual(reference.right[index]);
                const ring = result.decorations.junctionRings[0];
                expect(ring).toContainEqual(road.left[index]);
                expect(ring).toContainEqual(road.right[index]);
            }
        }
        expect(auditTile(tileById('tile_RFRF')).geometry.decorations.junctions).toEqual([]);
    });

    describe.each(JUNCTIONS)('%s', (id) => {
        it.each([4, 12, 24])('ширина дороги %i: контур перекрёстка простой на любом зерне', (width) => {
            for (const seed of SEEDS) {
                const audit = auditTile(tileById(id), {
                    seedOverride: seed,
                    geometryParams: {
                        ...GEOMETRY_PARAMS,
                        shapes: { ...GEOMETRY_PARAMS.shapes, road: { ...GEOMETRY_PARAMS.shapes.road, width } },
                    },
                });
                const rings = audit.geometry.decorations.junctionRings;
                expect(rings.length, `перекрёсток есть (зерно ${seed})`).toBeGreaterThan(0);
                for (const ring of rings) {
                    expect(selfIntersections(ring as Pt[]), `сид ${seed}`).toBe(0);
                }
            }
        });
    });

    describe.each(JUNCTIONS)('%s: дороги у перекрёстка', (id) => {
        const audits = SEEDS.map((seed) => ({
            seed,
            geometry: auditTile(tileById(id), { geometryParams: GEOMETRY_PARAMS, seedOverride: seed }).geometry,
        }));

        it.each(['43', '45', '59', ...SEEDS])('сид %s: у каждой дороги один кусок, без оторванных обрезков', (seed) => {
            const { geometry } = auditTile(tileById(id), { geometryParams: GEOMETRY_PARAMS, seedOverride: seed });
            expect(geometry.clipping.clippedLines.size).toBeGreaterThan(0);
            for (const [roadId, polygons] of geometry.clipping.clippedLines) {
                const areas = polygons.map((polygon) => Math.abs(ringArea(polygon[0]))).sort((a, b) => b - a);
                const detached = areas.slice(1).reduce((sum, a) => sum + a, 0);
                expect(detached, `дорога ${roadId}: площади лишних кусков ${areas.slice(1)}`).toBeLessThan(0.5);
            }
        });

        it('остаток дороги не заходит на перекрёсток и стыкуется с ним вершина в вершину', () => {
            for (const { seed, geometry } of audits) {
                for (const junction of geometry.decorations.junctionRings as Pt[][]) {
                    for (const [roadId, polygons] of geometry.clipping.clippedLines) {
                        for (const polygon of polygons) {
                            const ring = polygon[0] as Pt[];
                            expect(ringsOverlap(ring, junction), `сид ${seed}, дорога ${roadId}: заходит на перекрёсток`).toBe(false);
                            // Вершина одного контура на ребре другого обязана быть и его вершиной:
                            // иначе после округления координат между ними остаётся щель или осколок
                            const edgesOf = (r: Pt[]) => r.map((p, k) => [p, r[(k + 1) % r.length]] as const);
                            for (const [a, b] of [[ring, junction], [junction, ring]] as const) {
                                for (const p of a) {
                                    const onEdge = edgesOf(b).some(([e1, e2]) => distanceToSegment(p, e1, e2) < 1e-7);
                                    if (onEdge) {
                                        expect(
                                            b.some((q) => samePoint(p, q)),
                                            `сид ${seed}, дорога ${roadId}: вершина ${p} на ребре, но не вершина`
                                        ).toBe(true);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        });
    });
});
