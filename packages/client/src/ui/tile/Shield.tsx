// packages/client/src/ui/tile/Shield.tsx
// 🛡️ Компонент щита. Рендерится поверх тайла.
// Позиция определяется через shieldSpot фичи.
// Поворот компенсируется, чтобы щит всегда был "вертикальным".

import { memo } from 'react';
import { SHIELD_ARTWORK, SHIELD_FACE, SHIELD_INSET, SHIELD_RIM, shieldPath } from '../../theme/shieldArtwork';

interface ShieldProps {
    /** Размер щита (по умолчанию 16) */
    size?: number;
}

const RIM_PATH = shieldPath(SHIELD_RIM);
const INSET_PATH = shieldPath(SHIELD_INSET);
const FACE_PATH = shieldPath(SHIELD_FACE);

export const Shield = memo(({ size = 16 }: ShieldProps) => {
    return (
        <svg
            width={size}
            height={size}
            viewBox={`0 0 ${SHIELD_ARTWORK.width} ${SHIELD_ARTWORK.height}`}
            aria-hidden="true"
            focusable="false"
            pointerEvents="none"
        >
            <path d={RIM_PATH} fill={SHIELD_ARTWORK.rim} />
            <path d={INSET_PATH} fill={SHIELD_ARTWORK.edge} />
            <path d={FACE_PATH} fill={SHIELD_ARTWORK.face} />
        </svg>
    );
});
Shield.displayName = 'Shield';
