// packages/client/src/ui/tile/ProceduralTile.tsx
// ============================================
// 🖼 ТАЙЛ В HUD: ПРОЦЕДУРНЫЙ SVG
// ============================================
// Рисует экземпляр тайла из руки или шаблон из каталога, берёт готовый бандл (кэш geometryBundleCache,
// поэтому геометрия повторно не строится) и раскладывает его по слоям, как 2D-вид
// песочницы. Без сетки, портов, спотов, вершин и подсветки. Щит — SVG-компонент Shield
// в вычисленном споте.
//
// Самодостаточный <svg>: оборачивать в другой <svg> не нужно.
// ============================================
import { memo, useMemo } from 'react';
import { getBundle, getTemplateBundle } from '@/assets/tileGeometry';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { buildTileSvgModel } from '@/geometry/svg/tileSvg';
import { Shield } from '@/ui/tile/Shield';
import { PAINTERLY_TILE_COLORS } from '@/theme/renderPalette';

/** Размер щита в логических единицах тайла (тайл = 100) */
const SHIELD_SIZE = 16;

interface ProceduralTileProps {
    /** id шаблона тайла из base.json (например, 'tile_CCFC-S') */
    id: string;
    geometrySeed?: string;
    /** Сторона квадрата в пикселях */
    size?: number;
}

export const ProceduralTile = memo(({ id, geometrySeed, size = 100 }: ProceduralTileProps) => {
    const model = useMemo(() => {
        const bundle = geometrySeed === undefined ? getTemplateBundle(id) : getBundle(id, geometrySeed);
        return bundle ? buildTileSvgModel(bundle, getTileDefinition(id)) : null;
    }, [id, geometrySeed]);

    return (
        <svg
            width={size}
            height={size}
            viewBox="-50 -50 100 100"
            role="img"
            aria-label={model?.shields.length ? `${id}, щит даёт городу 2 дополнительных очка` : id}
            style={{ display: 'block', overflow: 'hidden' }}
        >
            {/* Подложка цвета поля: фон на случай мелких щелей между контурами */}
            <rect x={-50} y={-50} width={100} height={100} fill={PAINTERLY_TILE_COLORS.field} />

            {model?.layers.map((layer) => (
                <path
                    key={layer.key}
                    d={layer.d}
                    fill={PAINTERLY_TILE_COLORS[layer.kind]}
                    fillRule="evenodd"
                    stroke="rgba(50,44,32,0.2)"
                    strokeWidth={0.35}
                />
            ))}

            {model?.shields.map((shield) => (
                <g key={shield.featureId} transform={`translate(${shield.x - SHIELD_SIZE / 2}, ${shield.y - SHIELD_SIZE / 2})`}>
                    <Shield size={SHIELD_SIZE} />
                </g>
            ))}
        </svg>
    );
});
ProceduralTile.displayName = 'ProceduralTile';
