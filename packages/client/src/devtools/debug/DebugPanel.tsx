/** Game Debugger показывает топологию, фигурки и историю оценки региона. */
// packages/client/src/devtools/debug/DebugPanel.tsx
// 🐛 Панель отладки: информация о выбранном тайле, фичах и регионах.
// Ctrl+клик меняет объект инспекции независимо от видимости панели.
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { unitTypeLabel } from '@/ui/game/unitPresentation';
import { getTotalUnitCount } from '@fiefdom/shared/game/unitInventory';
import { X } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';
import type { RootState } from '@react-three/fiber';
import { useGameStore } from '@/state/useGameStore';
import { calculateMonasteryPoints, getAdjacentCitiesForField } from '@fiefdom/shared/game/scoring';
import { selectFieldHighlights } from '@/renderer3d/overlays/regionHighlights';
import styles from './debug.module.css';

// 🏷️ Конфигурация меток типов фич
const FEATURE_TAGS: Record<string, { label: string; className: string }> = {
  city: { label: '[City]', className: styles.debugFeatureTagCity },
  field: { label: '[Field]', className: styles.debugFeatureTagField },
  monastery: { label: '[Monastery]', className: styles.debugFeatureTagMonastery },
  road: { label: '[Road]', className: styles.debugFeatureTagRoad },
};

type RendererInfo = RootState['gl']['info'];

export const DebugPanel = ({ onClose, renderer, frames, onSampling, onHighlight, highlighted }: {
  onClose: () => void; renderer: RefObject<RendererInfo | null>;
  frames: RefObject<{ count: number; seconds: number }>; onSampling: (value: boolean) => void;
  onHighlight: (key?: string) => void; highlighted?: string;
}) => {
  // 🎯 Селекторы
  const debugSelectedTile = useGameStore(s => s.debugSelectedTile);
  const board = useGameStore(s => s.board);
  const regionManager = useGameStore(s => s.regionManager);
  const showFieldHighlights = useGameStore(selectFieldHighlights);
  const players = useGameStore(s => s.players);
  const [tab, setTab] = useState<'object' | 'game' | 'render'>('object');
  const phase = useGameStore(s => s.phase);
  const local = useGameStore(s => s.roomId === null);
  const turn = useGameStore(s => s.currentTurn);
  const deck = useGameStore(s => s.deckCount);
  const clock = useGameStore(s => s.clockSnapshot);
  const { x, y } = debugSelectedTile ?? {};
  const tile = board.get(`${x},${y}`);
  useEffect(() => {
    // Ключ привязан к конкретному экземпляру на доске.
    if (highlighted && (!tile || !highlighted.startsWith(x + ',' + y + ':'))) onHighlight(undefined);
  }, [highlighted, tile, x, y, onHighlight]);
  const [stats, setStats] = useState<{ calls: number; triangles: number; geometries: number; textures: number; programs?: number; fps?: number }>();
  useEffect(() => {
    if (tab !== 'render') return;
    onSampling(true);
    frames.current = { count: 0, seconds: 0 };
    const sample = () => {
      const info = renderer.current;
      const { count, seconds } = frames.current;
      frames.current = { count: 0, seconds: 0 };
      if (info) setStats({ calls: info.render.calls, triangles: info.render.triangles,
        ...info.memory, fps: count > 0 && seconds > 0 && Number.isFinite(count / seconds) ? count / seconds : undefined, programs: info.programs?.length });
    };
    sample();
    const timer = window.setInterval(sample, 250);
    return () => { window.clearInterval(timer); onSampling(false); };
  }, [tab, renderer, frames, onSampling]);
  const run = (action: 'saveDebugGame' | 'loadDebugGame' | 'debugForceEndGame') => {
    const state = useGameStore.getState();
    if (import.meta.env.DEV && state.roomId === null && state.phase !== 'lobby') state[action]();
  };

  return (
    <aside className={styles.debugPanel}>
      <div className={styles.debugPanelHeader}>
        <strong>Game Debugger</strong>
        <button onClick={onClose} aria-label="Закрыть"><X size={18} aria-hidden="true" /></button>
      </div>
      <button aria-pressed={tab === 'object'} onClick={() => setTab('object')}>Объект</button>
      <button aria-pressed={tab === 'game'} onClick={() => setTab('game')}>Партия</button>
      <button aria-pressed={tab === 'render'} onClick={() => setTab('render')}>Рендер</button>
      {tab === 'render' ? (
        <section>
          {stats ? <dl>
            {stats.fps !== undefined && <>
              <dt>FPS</dt><dd>{stats.fps.toFixed(1)}</dd>
              <dt>Средний интервал кадра</dt><dd>{(1000 / stats.fps).toFixed(2)} мс</dd>
            </>}
            <dt>Вызовы отрисовки</dt><dd>{stats.calls}</dd>
            <dt>Треугольники</dt><dd>{stats.triangles}</dd>
            <dt>Геометрии</dt><dd>{stats.geometries}</dd>
            <dt>Текстуры</dt><dd>{stats.textures}</dd>
            {stats.programs !== undefined && <><dt>Программы</dt><dd>{stats.programs}</dd></>}
          </dl> : <p>Рендерер ещё загружается.</p>}
        </section>
      ) : tab === 'game' ? (
        <section>
          <p>{phase} · {players[turn]?.name} · Колода {deck} · Тайлы {board.size}</p>
          {players.map(player => <p key={player.id}>{player.name} · {player.score} очк. · ×{getTotalUnitCount(player.inventory)}
            {clock && ` · ${Math.ceil((clock.banksMs[player.id] ?? 0) / 1000)} с по снимку`}</p>)}
          {local && <div>
            <button onClick={() => run('saveDebugGame')}>Сохранить</button>
            <button onClick={() => run('loadDebugGame')}>Загрузить</button>
            <button onClick={() => run('debugForceEndGame')}>Завершить</button>
          </div>}
        </section>
      ) : tile ? <div>
      {/* 📍 Информация о тайле */}
      <div className={styles.debugSection}>
        <h4 className={styles.debugSectionTitle}>📍 Тайл</h4>
        <p><strong>Шаблон:</strong> {tile.templateId}</p>
        <p><strong>Экземпляр на доске:</strong> {x},{y}</p>
        {tile.geometrySeed && <p><strong>Seed геометрии:</strong> {tile.geometrySeed}</p>}
        <p><strong>Поворот:</strong> {tile.rotation}°</p>
        <p>
          <strong>Фигурки:</strong>{' '}
          {getPlacedUnits(tile).map(unit =>
            `${unitTypeLabel(unit.unitType)} · ${players.find(player => player.id === unit.playerId)?.name ?? unit.playerId}`
          ).join(', ') || 'Нет'}
        </p>
      </div>

      {/* 🎯 Фичи и регионы */}
      <div className={styles.debugSection}>
        <h4 className={styles.debugSectionTitle}>🎯 Фичи и регионы</h4>
        {tile.features.map((feature, idx) => {
          if (feature.type === 'field' && !showFieldHighlights) return null;
          const featureKey = `${x},${y}:${feature.id}`;
          const owners = regionManager.getFeatureOwners(featureKey);
          const rootKey = regionManager.find(featureKey);
          const metadata = rootKey ? regionManager.getMetadata(rootKey) : undefined;
          const regionKeys = metadata ? Array.from(metadata.featureKeys) : [];

          // Вычисляем текущее состояние монастыря
          const monasteryState = feature.type === 'monastery' && x !== undefined && y !== undefined
            ? calculateMonasteryPoints(board, x, y)
            : null;

          // Специфичная информация для полей
          const fieldState = feature.type === 'field' && rootKey
            ? getAdjacentCitiesForField(board, regionManager, rootKey)
            : null;

          // Статистика по полю
          let fieldStats = null;
          if (fieldState) {
            const total = fieldState.size;
            let completed = 0;
            for (const isComplete of fieldState.values()) {
              if (isComplete) completed++;
            }
            fieldStats = { total, completed };
          }

          // Получаем конфигурацию метки для типа фичи
          const tag = FEATURE_TAGS[feature.type] ?? { label: `[${feature.type}]`, className: '' };

          return (
            <div key={idx} className={styles.debugFeature}>
              <button aria-pressed={highlighted === featureKey} onClick={() =>
                onHighlight(highlighted === featureKey ? undefined : featureKey)}>Подсветить регион</button>
              {/* Заголовок фичи с меткой типа */}
              <p>
                <span className={`${styles.debugFeatureTag} ${tag.className}`}>
                  {tag.label}
                </span>
                <strong>#{idx + 1} {feature.id}</strong>
              </p>

              <p>Порты: {feature.ports.join(', ')}</p>
              <p>
                Владельцы (локально):{' '}
                {owners.length > 0
                  ? owners.map(id => {
                    const player = players.find(p => p.id === id);
                    return `${player?.name} (${player?.color})`;
                  }).join(', ')
                  : 'Нет'}
              </p>

              {/* Специфичная информация для монастыря */}
              {feature.type === 'monastery' && monasteryState && (
                <p style={{ color: '#d4a373' }}>
                  Соседей вокруг: {monasteryState.points - 1} / 8
                </p>
              )}

              {/* Специфичная информация для поля */}
              {feature.type === 'field' && fieldStats && (
                <p style={{ color: '#4CAF50' }}>
                  Всего/Завершённых городов в регионе: {fieldStats.total}/{fieldStats.completed}
                </p>
              )}

              {metadata && (
                <>
                  <p>Корень DSU: {rootKey}</p>
                  <p>Сегментов: {metadata.segments} · Уникальных тайлов: {new Set(regionKeys.map(key => key.split(':')[0])).size}</p>

                  {/* Щит показываем только для городов */}
                  {metadata.type === 'city' && (
                    <p style={{ color: '#4a90e2' }}>
                      Щит: {metadata.hasShield ? 'Да' : 'Нет'}
                    </p>
                  )}

                  <p style={{ color: metadata.isComplete ? '#4CAF50' : '#FF9800' }}>
                    Статус завершения (DSU): {metadata.isComplete ? 'ЗАВЕРШЁН' : 'НЕ ЗАВЕРШЁН'}
                  </p>

                  {metadata.isScored && <p>Регион оценён · {metadata.points} очков</p>}

                  <div>
                    <p>Фигурки региона:</p>
                    {metadata.unitCounts.size > 0 ? (
                      <ul>
                        {[...metadata.unitCounts].flatMap(([unitType, counts]) => [...counts].map(([playerId, count]) => {
                          const player = players.find(p => p.id === playerId);
                          return (
                            <li key={`${unitType}:${playerId}`}>
                              {player?.name ?? playerId} · {unitTypeLabel(unitType)} ×{count}
                            </li>
                          );
                        }))}
                      </ul>
                    ) : (
                      <p style={{ fontSize: '11px' }}>Нет фигурок</p>
                    )}
                  </div>

                  <details>
                    <summary>Ключи региона ({regionKeys.length})</summary>
                    <ul>
                      {regionKeys.map((key, kidx) => (
                        <li key={kidx}>{key}</li>
                      ))}
                    </ul>
                  </details>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Кнопка закрытия */}
      </div> : <p>Выберите тайл через Ctrl + Click.</p>}
    </aside>
  );
};
