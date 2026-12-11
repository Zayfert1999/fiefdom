// packages/client/src/geometry/tile/tileMesh.test.ts
// ============================================
// 🧪 ТЕСТЫ МЕША ТАЙЛА
// ============================================
// Проверяют размещение моделей в превью и на доске, а также что буферы, отданные в three, корректны на ВСЕХ тайлах:
//   • триангуляция покрывает площадь полигонов с учётом дырок
//   • дорожная крышка на Т-перекрёстке состоит из сечений и стыкуется с площадью
//   • нормали согласованы с ориентацией граней (нет вывернутых треугольников)
//   • геометрия лежит внутри тайла и ниже максимальной высоты
//   • группы по фичам покрывают весь буфер индексов без дыр и наложений
//   • ось север-юг не зеркалится (юг = +z, как в 2D)
//   • стены на границе тайла не строятся, пока их не попросили
//
// Тесты не зависят от того, правильно ли clipper вырезал дороги:
// они проверяют соответствие меша ПОЛИГОНАМ, которые ему дали.
// ============================================
import { describe, it, expect } from 'vitest';
import baseData from '@fiefdom/shared/content/expansions/base.json';
import { rotatePoint } from '@fiefdom/shared/game/tileUtils';
import { GEOMETRY_PARAMS } from '../config/loadedGeometryParams';
import { auditTile, type AuditTile, type TileAudit } from '../diagnostics/geometryAudit';
import { monasteryModel } from '../monasteryModel.fixture';
import { getTileBundle } from '../cache/geometryBundleCache';
import { getSolidMesh } from '@/renderer3d/tiles/solidTileMesh';
import { intersectPolygons } from '../math/booleanOps';
import {
    buildTileMesh,
    resolveMeshParams,
    type MeshParamsInput,
    findMeshGroup,
    tileYaw,
    type TileMeshData,
} from './tileMesh';

const tiles = (baseData as unknown as { tiles: AuditTile[] }).tiles;
const GENERATED = { geometryParams: GEOMETRY_PARAMS, monasteryModel } as const;
const MESH = GEOMETRY_PARAMS.mesh;

const audits = new Map<string, TileAudit>(tiles.map((t) => [t.id, auditTile(t, GENERATED)]));
const meshOf = (id: string, params?: MeshParamsInput): TileMeshData => {
    const audit = audits.get(id)!;
    return buildTileMesh(audit.geometry, audit.features, params ? resolveMeshParams(params) : MESH);
};

describe('Модели на принятых площадях базовой колоды', () => {
    it('ставит одну модель только в узлах отдельных дорог', () => {
        for (const tile of tiles) {
            const props = meshOf(tile.id).modelSites?.filter(site => site.kind !== 'monastery') ?? [];
            if (tile.id === 'tile_RRRR') {
                expect(props).toHaveLength(1);
                expect(props[0].kind).toMatch(/^well_/);
            } else if (['tile_CRRR', 'tile_FRRR'].includes(tile.id)) {
                expect(props).toHaveLength(1);
                expect(props[0].kind).toBe('signpost');
            } else expect(props, tile.id).toHaveLength(0);
        }
    });
    it('использует одну и ту же модель в превью и на установленном тайле', () => {
        for (const id of ['tile_FRRR', 'tile_RRRR']) {
            const bundle = getTileBundle({ ...tiles.find(tile => tile.id === id)!, geometrySeed: 'preview' }, GEOMETRY_PARAMS);
            expect(bundle.mesh.modelSites).toHaveLength(1);
            expect(getSolidMesh(bundle).modelSites).toEqual(bundle.mesh.modelSites);
        }
    });
    it('сохраняет выбор при отключении шума и ставит основание на высоту площади', () => {
        const tile = tiles.find(t => t.id === 'tile_RRRR')!;
        const withNoise = auditTile(tile, GENERATED);
        const flat = auditTile(tile, { ...GENERATED, noiseEnabled: false });
        expect(flat.geometry.junctionProps).toEqual(withNoise.geometry.junctionProps);
        const raised = buildTileMesh(flat.geometry, flat.features, resolveMeshParams({ baseHeight: 6, heights: { plaza: 3 } }));
        expect(raised.modelSites?.[0].y).toBe(9);
        const off = auditTile(tile, { geometryParams: { ...GEOMETRY_PARAMS,
            junctionProps: { ...GEOMETRY_PARAMS.junctionProps, enabled: false } } });
        const plain = buildTileMesh(off.geometry, off.features, MESH);
        expect(plain.modelSites).toBeUndefined();
        expect(plain.positions).toEqual(meshOf(tile.id).positions);
        expect(plain.indices).toEqual(meshOf(tile.id).indices);
    });
});

const ids = tiles.map((t) => t.id);
const MAX_Y = MESH.baseHeight + Math.max(...Object.values(MESH.heights));

/**
 * Треугольники с |нормаль| меньше этого порога считаются вырожденными (площадь < 5e-4 юнит²).
 * Буферы хранятся в float32 (шаг ~4e-6 на координатах ~50), поэтому у почти нулевых
 * треугольников знак ориентации — шум округления, а не дефект. Они не дают ни одного пикселя.
 * Такие появляются из коллинеарных вершин после булевых операций (срез площади, края дорог).
 */
const DEGENERATE_NORMAL_LENGTH = 1e-3;

interface InvertedTriangle {
    triangle: number;
    featureId: string;
    surface: string;
    /** Удвоенная площадь треугольника */
    doubleArea: number;
    /** cos угла между геометрической нормалью и нормалью вершины (−1 = перевёрнут) */
    cos: number;
    points: number[][];
}

/** Треугольники, чья геометрическая нормаль противоположна нормали вершины (с описанием для отчёта) */
function findInverted(mesh: TileMeshData): InvertedTriangle[] {
    const P = mesh.positions;
    const N = mesh.normals;
    const I = mesh.indices;
    const found: InvertedTriangle[] = [];

    for (let i = 0; i < I.length; i += 3) {
        const a = I[i] * 3;
        const b = I[i + 1] * 3;
        const c = I[i + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;

        const length = Math.hypot(nx, ny, nz);
        if (length < DEGENERATE_NORMAL_LENGTH) continue;

        const cos = (nx * N[a] + ny * N[a + 1] + nz * N[a + 2]) / length;
        if (cos >= 0) continue;

        const group = findMeshGroup(mesh, i / 3);
        found.push({
            triangle: i / 3,
            featureId: group?.featureId ?? '?',
            surface: group?.surface ?? '?',
            doubleArea: length,
            cos,
            points: [a, b, c].map((v) => [P[v], P[v + 1], P[v + 2]].map((x) => Math.round(x * 1e4) / 1e4)),
        });
    }
    return found;
}

describe('меш тайла', () => {
    it.each(ids)('%s: площадь триангуляции совпадает с площадью полигонов', (id) => {
        const { stats } = meshOf(id);
        // Если упало, сообщение называет полигон с худшим расхождением (поверхность:фича)
        expect(stats.maxTopDeviation, `худший полигон: ${stats.worstTopPolygon ?? '?'}`).toBeLessThan(1e-6);
    });

    it.each(ids)('%s: нет вывернутых треугольников', (id) => {
        // При падении vitest покажет, какой именно треугольник, в какой фиче и какой он площади
        expect(findInverted(meshOf(id))).toEqual([]);
    });

    it.each(ids)('%s: геометрия лежит внутри тайла и ниже максимальной высоты', (id) => {
        const { positions } = meshOf(id);
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity;
        for (let i = 0; i < positions.length; i += 3) {
            minX = Math.min(minX, positions[i]);
            maxX = Math.max(maxX, positions[i]);
            minY = Math.min(minY, positions[i + 1]);
            maxY = Math.max(maxY, positions[i + 1]);
            minZ = Math.min(minZ, positions[i + 2]);
            maxZ = Math.max(maxZ, positions[i + 2]);
        }
        expect(Math.min(minX, minZ)).toBeGreaterThan(-50 - 1e-6);
        expect(Math.max(maxX, maxZ)).toBeLessThan(50 + 1e-6);
        // Подложка (стены по периметру) идёт от самого низа, y = 0; без неё нижняя точка — верх подложки
        const lowest = MESH.boundaryWalls && MESH.baseHeight > 0 ? 0 : MESH.baseHeight;
        expect(minY).toBeGreaterThan(lowest - 1e-6);
        expect(maxY).toBeLessThan(MAX_Y + 1e-6);
    });

    it.each(ids)('%s: группы покрывают индексы без дыр и наложений', (id) => {
        const mesh = meshOf(id);
        let cursor = 0;
        for (const group of mesh.groups) {
            expect(group.start).toBe(cursor);
            expect(group.count % 3).toBe(0);
            cursor += group.count;
        }
        expect(cursor).toBe(mesh.indices.length);
    });

    it.each(ids)('%s: по индексу любого треугольника находится группа', (id) => {
        const mesh = meshOf(id);
        const triangles = mesh.indices.length / 3;
        for (const face of [0, Math.floor(triangles / 2), triangles - 1]) {
            expect(findMeshGroup(mesh, face)).not.toBeNull();
        }
    });
});

describe('Т-перекрёсток с городом', () => {
    it('строит ленты до точных рёбер площади без перекрытий и внутренних стен', () => {
        const { geometry } = audits.get('tile_CRRR')!;
        const mesh = meshOf('tile_CRRR');
        const { positions, indices, normals } = mesh;
        const triangles = (id: string) => {
            const group = mesh.groups.find(item => item.featureId === id)!;
            const faces = [];
            for (let i = group.start; i < group.start + group.count; i += 3) {
                faces.push([indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3]);
            }
            return faces;
        };
        const plaza = triangles('__plaza_0');
        const top = (a: number) => normals[a + 1] === 1;
        let seamCount = 0;
        for (const [id, cuts] of geometry.decorations.plazaCuts) {
            expect(cuts).toHaveLength(1);
            const [{ index, atStart }] = cuts;
            const line = geometry.tessellation.lines.get(id)!;
            const sections = atStart ? line.center.length - index : index + 1;
            const road = triangles(id);
            const caps = road.filter(([a]) => top(a));
            expect(caps).toHaveLength(2 * (sections - 1));
            const polygons = geometry.clipping.clippedLines.get(id)!;
            expect(intersectPolygons(polygons, [[geometry.decorations.plazas[0]]], 4)).toEqual([]);
            for (const city of geometry.tessellation.areas.values()) {
                expect(intersectPolygons(polygons, city, 4)).toEqual([]);
                expect(intersectPolygons([[geometry.decorations.plazas[0]]], city, 4)).toEqual([]);
            }

            const isSeam = (face: number[]) => [line.left[index], line.right[index]].every(([x, z]) =>
                face.some(v => positions[v] === Math.fround(x) && positions[v + 2] === Math.fround(z)));
            expect(road.filter(isSeam).map(([v]) => top(v))).toEqual([true]);
            expect(plaza.filter(isSeam).map(([v]) => top(v))).toEqual([true]);
            seamCount++;

            let area = 0;
            for (const [a, b, c] of caps) {
                const cross = (positions[b] - positions[a]) * (positions[c + 2] - positions[a + 2])
                    - (positions[b + 2] - positions[a + 2]) * (positions[c] - positions[a]);
                expect(cross).toBeLessThan(-1e-3);
                area -= cross / 2;
                for (const [u, v] of [[a, b], [a, c], [b, c]]) {
                    expect(Math.hypot(positions[u] - positions[v], positions[u + 2] - positions[v + 2])).toBeLessThan(13);
                }
            }
            const [ring] = polygons[0];
            const polygonArea = ring.reduce((sum, [x, z], i) => {
                const [nx, nz] = ring[(i + 1) % ring.length];
                return sum + x * nz - z * nx;
            }, 0) / 2;
            expect(area).toBeCloseTo(Math.abs(polygonArea), 4);
        }
        expect(seamCount).toBe(3);
    });
});

describe('findInverted (самопроверка теста)', () => {
    const synthetic = (positions: number[]): TileMeshData => ({
        positions: new Float32Array(positions),
        normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), // все вершины смотрят вверх
        indices: new Uint32Array([0, 1, 2]),
        groups: [{ featureId: 'f', surface: 'field', start: 0, count: 3 }],
        stats: {
            vertices: 3, triangles: 1, topTriangles: 1, wallQuads: 0,
            maxTopDeviation: 0, skippedBoundaryEdges: 0,
        },
    });

    it('находит настоящий вывернутый треугольник и описывает его', () => {
        // (B−A)×(C−A) направлен вниз, а нормаль вершин — вверх
        const found = findInverted(synthetic([0, 5, 0, 10, 5, 0, 0, 5, 10]));
        expect(found.length).toBe(1);
        expect(found[0].featureId).toBe('f');
        expect(found[0].cos).toBeLessThan(-0.99);
    });

    it('не принимает правильный треугольник за вывернутый', () => {
        expect(findInverted(synthetic([0, 5, 0, 10, 5, 0, 0, 5, -10]))).toEqual([]);
    });

    it('игнорирует вырожденный треугольник, у которого знак — шум округления', () => {
        // Тот же «вниз», но площадь ~1e-5: не дефект, а float32
        expect(findInverted(synthetic([0, 5, 0, 1, 5, 0, 0, 5, 1e-5]))).toEqual([]);
    });
});

describe('ориентация и стены', () => {
    it('юг остаётся югом: город CCFC (север, восток, запад) смещён в −z', () => {
        const mesh = meshOf('tile_CCFC');
        const P = mesh.positions;
        const N = mesh.normals;

        // Центроид крышек города по площади треугольников
        let weighted = 0;
        let total = 0;
        for (const group of mesh.groups) {
            if (group.surface !== 'city') continue;
            for (let i = group.start; i < group.start + group.count; i += 3) {
                const a = mesh.indices[i] * 3;
                const b = mesh.indices[i + 1] * 3;
                const c = mesh.indices[i + 2] * 3;
                if (N[a + 1] < 0.99) continue; // только горизонтальные крышки
                const area =
                    Math.abs((P[b] - P[a]) * (P[c + 2] - P[a + 2]) - (P[b + 2] - P[a + 2]) * (P[c] - P[a])) / 2;
                weighted += area * ((P[a + 2] + P[b + 2] + P[c + 2]) / 3);
                total += area;
            }
        }
        // Зеркало по оси север-юг дало бы положительное значение
        expect(total).toBeGreaterThan(0);
        expect(weighted / total).toBeLessThan(0);
    });

    it('поворот инстанса: rotation.y = −θ даёт тот же результат, что 2D-поворот тайла', () => {
        // Матрица поворота three вокруг Y (правая система, y вверх)
        const rotateY = (x: number, z: number, phi: number): [number, number] => [
            x * Math.cos(phi) + z * Math.sin(phi),
            -x * Math.sin(phi) + z * Math.cos(phi),
        ];
        for (const rotation of [0, 90, 180, 270] as const) {
            for (const [x, y] of [[0, -50], [50, 0], [13, -27], [-40, 22]]) {
                const expected = rotatePoint(x, y, rotation); // y 2D == z в 3D
                const [rx, rz] = rotateY(x, y, tileYaw(rotation));
                expect(Math.abs(rx - expected.x)).toBeLessThan(1e-9);
                expect(Math.abs(rz - expected.y)).toBeLessThan(1e-9);
            }
        }
    });

    it.each(ids)('%s: стены по границе тайла не строятся по умолчанию и строятся по запросу', (id) => {
        const off = meshOf(id, { ...MESH, boundaryWalls: false });
        const on = meshOf(id, { ...MESH, boundaryWalls: true });
        expect(off.stats.skippedBoundaryEdges).toBeGreaterThan(0);
        expect(on.stats.skippedBoundaryEdges).toBe(0);
        expect(on.stats.wallQuads).toBeGreaterThan(off.stats.wallQuads);
        expect(findInverted(on)).toEqual([]);
    });

    it('снимок размеров мешей: рост числа треугольников виден в диффе', () => {
        const sizes = Object.fromEntries(
            ids.map((id) => {
                const { stats } = meshOf(id);
                return [id, [stats.vertices, stats.triangles]];
            })
        );
        expect(sizes).toMatchSnapshot();
    });
});
