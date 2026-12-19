/** Корневая композиция клиента: экраны, доска и подключение аудио к игровому состоянию. */
import { Bug } from 'lucide-react';
import { useEffect, useRef, useState, useMemo, useCallback, lazy, Suspense } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { getValidPlacementCells } from '@fiefdom/shared/game/tileUtils';
import { HOTKEY_DEFINITIONS } from '../ui/hotkeys/hotkeys';
import { useHotkeys } from '@/ui/hotkeys/useHotkeys';

// Статические импорты
import type { RootState } from '@react-three/fiber';
import stylesDebugger from '@/ui/game/game.module.css';
import { GameControls } from '@/ui/game/GameControls';
import { ErrorBoundary } from '@/ui/common/ErrorBoundary';
import { MainMenu } from '@/ui/menu/MainMenu';
import { ReconnectingOverlay } from '@/ui/common/ReconnectingOverlay';
import { ToastContainer } from '@/ui/common/ToastContainer';
import { useLocalClock } from '@/app/useLocalClock';
import { useActivityReporter } from '@/network/useActivityReporter';
import { startGameAudio } from '@/audio/audioEvents';
import { audioManager } from '@/audio/audioManager';
import { diagnosticSource, logger } from '@/utils/logger';

// Ленивый импорт
const LocalLobby = lazy(() => import('@/ui/lobby/LocalLobby').then(m => ({ default: m.Lobby })));
const GameOverScreen = lazy(() => import('@/ui/game/GameOverScreen').then(m => ({ default: m.GameOverScreen })));
const DebugPanel = import.meta.env.DEV ? lazy(() => import('@/devtools/debug/DebugPanel').then(m => ({ default: m.DebugPanel }))) : null;
const NetworkLobby = lazy(() => import('@/ui/lobby/NetworkLobby').then(m => ({ default: m.NetworkLobby })));
// 🧪 Песочница геометрии — только dev. В прод-сборке import.meta.env.DEV === false,
// ветка вырезается целиком, и чанк песочницы в dist не попадает.
const GeometrySandbox = import.meta.env.DEV
  ? lazy(() => import('@/devtools/sandbox').then(m => ({ default: m.GeometrySandbox })))
  : null;
// 🧊 3D-доска (three.js — отдельный чанк, грузится только при входе в игру)
const GameBoard3D = lazy(() => import('@/renderer3d/board/GameBoard3D').then(m => ({ default: m.GameBoard3D })));

// 🌟 Fallback для Suspense — минимальный, не мешает UX
const LazyFallback = () => <div className={stylesDebugger.loading} role="status">Загрузка…</div>;

/**
 * 🌟 Корень приложения: экраны + toast-уведомления поверх любого экрана
 * (меню, лобби, игра). Контейнер вынесен сюда, чтобы не дублировать его
 * в каждой ветке рендера AppScreens.
 */
export default function App() {
  useEffect(startGameAudio, []);
  useEffect(() => {
    const unregister = diagnosticSource('game', () => {
      const state = useGameStore.getState();
      return {
        phase: state.phase,
        tiles: state.board.size,
        connected: state.isConnected,
        reconnecting: state.isReconnecting || state.isReconnectingToRoom,
        networkGame: state.roomId !== null,
        completionAnimations: state.completionAnimations.length,
        placementAnimation: state.placementAnimation !== null,
      };
    });
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.completionAnimations.length > previous.completionAnimations.length) {
        logger.info('game', 'completion-started', 'Началась анимация завершения региона', {
          fields: {
            activeAnimations: state.completionAnimations.length,
            activeCityAnimations: state.completionAnimations.filter(({ region }) => region.type === 'city').length,
            tiles: state.board.size,
          },
        });
      }
    });
    return () => { unsubscribe(); unregister(); };
  }, []);
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) useGameStore.getState().skipScoreAnimations();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    onVisibilityChange();
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);
  return (
    <>
      <AppScreens />
      <ReconnectingOverlay />
      <ToastContainer />
    </>
  );
}

function AppScreens() {
  const rendererInfo = useRef<RootState['gl']['info'] | null>(null);
  const captureRenderer = useCallback((root: RootState) => { rendererInfo.current = root.gl.info; }, []);
  const [debugFeature, setDebugFeature] = useState<string>();
  const [samplingFrames, setSamplingFrames] = useState(false);
  const frames = useRef({ count: 0, seconds: 0 });
  const sampleFrame = useCallback((delta: number) => {
    frames.current.count++;
    frames.current.seconds += delta;
  }, []);
  const [debugOpen, setDebugOpen] = useState(false);
  useEffect(() => {
    if (!debugOpen) setDebugFeature(undefined);
  }, [debugOpen]);
  // 🕐 Часы локальной игры и сигнал «я на месте» для онлайн-игры (каждый сам решает, нужен ли он)
  useLocalClock();
  useActivityReporter();

  // 🎯 ЗНАЧЕНИЯ — рендеримся только когда меняются
  const drawnTile = useGameStore(s => s.drawnTile);
  const phase = useGameStore(s => s.phase);
  useEffect(() => {
    if (phase === 'lobby') { setDebugOpen(false); setDebugFeature(undefined); }
  }, [phase]);
  const lobbyScreen = useGameStore(s => s.lobbyScreen);
  const board = useGameStore(s => s.board);
  const previewTile = useGameStore(s => s.previewTile);


  // 🎯 ДЕЙСТВИЯ — стабильные ссылки (Zustand так делает)
  const drawTile = useGameStore(s => s.drawTile);
  const connectToServer = useGameStore(s => s.connectToServer);


  // ============================================
  // 🔒 Блокировка контекстного меню
  // ============================================
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      // Разрешаем контекстное меню в input/textarea
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
    };

    window.addEventListener('contextmenu', handleContextMenu);
    return () => {
      window.removeEventListener('contextmenu', handleContextMenu);
    };
  }, []);

  // ============================================
  // 🔌 ПОДКЛЮЧЕНИЕ К СЕРВЕРУ
  // ============================================
  // connectToServer идемпотентен (безопасен при двойном вызове в StrictMode).
  // Проверка сохранённой сессии («Продолжить») и возврат в комнату после обрыва
  // выполняются в обработчике connect (network/stateSync/connectionHandlers.ts) —
  // на КАЖДОМ подключении, а не только на первом.
  useEffect(() => {

    connectToServer();
  }, [connectToServer]);

  // ============================================
  // 🎴 АВТОВЫДАЧА ТАЙЛА (ТОЛЬКО ЛОКАЛЬНАЯ ИГРА)
  // ============================================
  useEffect(() => {
    const state = useGameStore.getState();

    // 🌟 СЕТЕВОЙ РЕЖИМ: сервер сам выдаст тайл в приватной части снимка
    // Не делаем локальную выдачу из пустой колоды
    if (state.roomId !== null) return;

    if (phase === 'startTurn' && !drawnTile) {

      const timer = setTimeout(() => {
        drawTile();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [phase, drawnTile, drawTile]);

  // ============================================
  // 🎮 ОБРАБОТЧИКИ ХОТКЕЕВ (вынесены из useHotkeys)
  // ============================================
  const handleConfirm = useCallback(() => {
    const state = useGameStore.getState();
    if (state.phase === 'placeTile' && state.previewTile) {
      state.confirmPreview();
    } else if (state.phase === 'placeMeeple') {
      state.confirmMeeple();
    }
  }, []);

  const handleCancel = useCallback(() => {
    const state = useGameStore.getState();
    if (state.phase === 'placeTile' && state.previewTile) {
      state.cancelPreview();
    } else if (state.phase === 'placeMeeple') {
      state.rollbackMove();
    }
  }, []);

  const handleRotate = useCallback(() => {
    useGameStore.getState().rotatePreview();
  }, []);

  // ============================================
  // ⌨️ РЕГИСТРАЦИЯ ХОТКЕЕВ
  // ============================================
  const ownsTurn = useGameStore(s => s.roomId === null ||
    (s.isConnected && !s.isReconnecting && s.players[s.currentTurn]?.id === s.playerId));
  const isGameLocked = !ownsTurn || phase === 'endTurn';

  const confirmEnabled = (!isGameLocked && phase === 'placeTile' && previewTile !== null) || (ownsTurn && phase === 'placeMeeple');
  const rotateEnabled = !isGameLocked && phase === 'placeTile' && previewTile !== null;

  useHotkeys([
    { ...HOTKEY_DEFINITIONS.ROTATE_TILE, action: handleRotate, enabled: rotateEnabled },
    { ...HOTKEY_DEFINITIONS.CONFIRM, action: handleConfirm, enabled: confirmEnabled },
    { ...HOTKEY_DEFINITIONS.CONFIRM_ALT, action: handleConfirm, enabled: confirmEnabled },
    { ...HOTKEY_DEFINITIONS.CANCEL, action: handleCancel, enabled: confirmEnabled },
  ]);

  // ============================================
  // 🟢 РАСЧЁТ ВАЛИДНЫХ КЛЕТОК
  // ============================================
  const validCells = useMemo(() => {
    if (!ownsTurn || !drawnTile) return new Set<string>();
    return getValidPlacementCells(drawnTile, board);
  }, [drawnTile, board, ownsTurn]);

  // ============================================
  // 🖱️ ОБРАБОТЧИК КЛИКА ПО ДОСКЕ
  // ============================================
  const handleBoardClick = useCallback((x: number, y: number) => {
    // 🌟 Проверяем фазу через getState() — избегаем лишних зависимостей
    const state = useGameStore.getState();

    if (state.phase !== 'placeTile' || !state.drawnTile || !ownsTurn) return;

    const cellKey = `${x},${y}`;
    if (!validCells.has(cellKey)) {
      audioManager.playSfx('invalid');
      return;
    }

    // 🌟 Если preview на той же позиции — игнорируем
    if (state.previewTile && state.previewTile.x === x && state.previewTile.y === y) {
      return;
    }

    state.startPreview(x, y);
  }, [ownsTurn, validCells]);

  // ============================================
  // 🌐 ЛОББИ
  // ============================================
  if (phase === 'lobby') {
    if (lobbyScreen === 'modeSelect') {
      return (
        <ErrorBoundary name="ModeSelector">
          <MainMenu />
        </ErrorBoundary>
      );
    }

    if (lobbyScreen === 'networkLobby') {
      return (
        <Suspense fallback={<LazyFallback />}>
          <ErrorBoundary name="NetworkLobby">
            <NetworkLobby />
          </ErrorBoundary>
        </Suspense>
      );
    }

    if (lobbyScreen === 'localLobby') {
      return (
        <Suspense fallback={<LazyFallback />}>
          <ErrorBoundary name="Lobby">
            <LocalLobby />
          </ErrorBoundary>
        </Suspense>
      );
    }
    if (GeometrySandbox && lobbyScreen === 'geometrySandbox') {
      return (
        <Suspense fallback={<LazyFallback />}>
          <ErrorBoundary name="GeometrySandbox">
            <GeometrySandbox />
          </ErrorBoundary>
        </Suspense>
      );
    }
  }

  // ============================================
  // 🎨 РЕНДЕР
  // ============================================
  return (
    <div className="fief-ui" style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: '#111' }}>

      {/* 🖼️ Единый GameHUD — НЕ рендерим при gameOver */}
      {phase !== 'gameOver' && <GameControls ownsTurn={ownsTurn} />}

      {/* 🗺️ Игровое поле (3D) */}
      <ErrorBoundary name="Board">
        <Suspense fallback={<LazyFallback />}>
          <GameBoard3D onGridClick={handleBoardClick} validCells={validCells} debugFeature={import.meta.env.DEV && debugOpen ? debugFeature : undefined}
            onDebugFrame={import.meta.env.DEV && debugOpen && samplingFrames ? sampleFrame : undefined} onCreated={import.meta.env.DEV ? captureRenderer : undefined} />
        </Suspense>
      </ErrorBoundary>

      {DebugPanel && (
        <div className={stylesDebugger.entry}>
          <button onClick={() => setDebugOpen(value => !value)} aria-label="Game Debugger" aria-expanded={debugOpen}><Bug size={20} aria-hidden="true" /></button>
          {debugOpen && <Suspense fallback={null}><DebugPanel renderer={rendererInfo} frames={frames} onSampling={setSamplingFrames}
            onHighlight={setDebugFeature} highlighted={debugFeature} onClose={() => setDebugOpen(false)} /></Suspense>}
        </div>
      )}

      {/* 🏁 Конец игры */}
      {phase === 'gameOver' && (
        <Suspense fallback={<LazyFallback />}>
          <ErrorBoundary name="GameOverScreen">
            <GameOverScreen />
          </ErrorBoundary>
        </Suspense>
      )}
    </div>
  );
}
