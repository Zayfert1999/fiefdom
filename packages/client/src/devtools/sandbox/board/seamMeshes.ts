/** Проверки готовой геометрии доски для отчёта Geometry Lab. Меши остаются у сцены. */
import { DEFAULT_AUDIT_THRESHOLDS, auditTileKey, type SeamOptions } from '@/geometry/diagnostics/geometryAudit';
import { sampleMeshHeight, type TileMeshData, type TileBundle } from '@/geometry/tile/tileMesh';
import type { BoardAuditMeshes } from './Board3D';

const eps = DEFAULT_AUDIT_THRESHOLDS.outOfTile;

/** Векторное произведение работает и на вертикальных гранях стен. */
export function invalidTriangles({ positions: p, indices }: Pick<TileMeshData, 'positions' | 'indices'>) {
  let count = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
    const x = p[b]-p[a], y = p[b+1]-p[a+1], z = p[b+2]-p[a+2];
    const u = p[c]-p[a], v = p[c+1]-p[a+1], w = p[c+2]-p[a+2];
    const area = Math.hypot(y*w-z*v, z*u-x*w, x*v-y*u);
    // Невалидный индекс также даёт NaN при чтении массива.
    if (!Number.isFinite(area) || area <= eps * eps) count++;
  }
  return count;
}

/** Сечение кладки в мировых координатах. Разрыв между двумя частями стены
 * ищем в пределах её толщины. Ворота и башни тоже замыкают кладку. */
export function wallGap(mesh: Pick<TileMeshData, 'positions' | 'indices' | 'groups'>,
  axis: 0 | 2, plane: number, center: number, width: number) {
  const { indices, positions } = mesh;
  const cut = (at: number) => {
    const spans: [number, number][] = [];
    for (const group of mesh.groups) {
      if (group.featureId === 'merlon') continue;
      for (let i = group.start; i < group.start + group.count; i += 3) {
        let min = Infinity, max = -Infinity;
        for (let k = 0; k < 3; k++) {
          const a = indices[i+k]*3, b = indices[i+(k+1)%3]*3;
          const x = positions[a+axis], y = positions[b+axis];
          if (x === y || at < Math.min(x,y) || at > Math.max(x,y)) continue;
          const t = (at-x)/(y-x);
          const z = positions[a+2-axis]*(1-t) + positions[b+2-axis]*t;
          min = Math.min(min, z);
          max = Math.max(max, z);
        }
        if (min <= max && max >= center-50 && min <= center+50) spans.push([min, max]);
      }
    }
    return spans;
  };
  const left = cut(plane-width/2);
  if (!left.length) return false;
  const right = cut(plane+width/2), middle = cut(plane);
  return left.some(([a,b]) => right.some(([c,d]) => {
    const start = Math.max(a,c,center-50), end = Math.min(b,d,center+50);
    return end-start > eps && !middle.some(([x,y]) => x <= end+eps && y >= start-eps);
  }));
}

export function meshChecks(bundles: ReadonlyMap<string, TileBundle>, meshes: BoardAuditMeshes,
  curbGapRatio: number | undefined, wallWidth: number): SeamOptions {
  const errors = new Map<TileMeshData, number>();
  const check = (mesh: TileMeshData) => {
    if (!errors.has(mesh)) errors.set(mesh, invalidTriangles(mesh));
    return errors.get(mesh);
  };
  return {
    sampleHeight(key, [x,z], [wx,wz], surface) {
      const bundle = bundles.get(key);
      if (!bundle) return null;
      if (bundle.fieldsOmitted && surface === 'field') {
        for (const field of meshes.fields) {
          const height = sampleMeshHeight(field.mesh, wx, wz);
          if (height !== null) return height;
        }
        return null;
      }
      return sampleMeshHeight(bundle.mesh, x, z);
    },
    checkDetails(placed, road, side) {
      const issues: string[] = [];
      const bundle = bundles.get(auditTileKey(placed.tile.id, placed.tile.instanceIndex));
      if (!bundle) return ['Нет меша'];
      const prefix = placed.col + ',' + placed.row + ':';
      const owns = (part: { featureKeys: readonly string[] }) => part.featureKeys.some(k => k.startsWith(prefix));
      const walls = meshes.walls.filter(owns);
      const parts = [bundle.mesh, ...meshes.fields.filter(owns).map(f => f.mesh), ...walls.map(w => w.mesh)];
      if (bundle.mesh.junctionCurbs) parts.push(bundle.mesh.junctionCurbs);
      const bad = parts.reduce((sum, mesh) => sum + (check(mesh) ?? 0), 0);
      if (bad) issues.push('Некорректные треугольники в мешах тайла/региона: ' + bad);
      if (road && curbGapRatio !== undefined) {
        const curb = bundle.roadCurbs?.get(road.id);
        // Генератор оставляет половину межблочного зазора у каждого порта.
        if (!curb || [road.left, road.right].some(([x,z]) => !curb.blocks.some(block =>
          block.sections.some(({ point }) => Math.hypot(point[0]-x, point[1]-z) <=
            curb.width * curbGapRatio / 2 + DEFAULT_AUDIT_THRESHOLDS.roadEndGap)))) issues.push('Разрыв бордюра');
      }
      if (side === 1 || side === 2) {
        const x = placed.col * 100, z = placed.row * 100;
        if (walls.some(w => wallGap(w.mesh, side === 1 ? 0 : 2,
          (side === 1 ? x : z) + 50, side === 1 ? z : x, wallWidth))) issues.push('Разрыв стены');
      }
      return issues;
    },
  };
}
