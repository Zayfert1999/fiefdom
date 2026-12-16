/** Озвучивает игровые переходы Zustand и фактические этапы визуального представления. */
import { useGameStore, type GameStore } from '@/state/useGameStore';
import type { SfxId } from './audioConfig';
import { audioManager, type AudioScene } from './audioManager';

export function getAudioScene(state: Pick<GameStore, 'phase' | 'lobbyScreen'>): AudioScene {
  if (state.phase === 'lobby') return state.lobbyScreen === 'geometrySandbox' ? 'silent' : 'menu';
  return state.phase === 'gameOver' ? 'gameOver' : 'game';
}

const completionSound = {
  road: 'road_complete',
  city: 'city_complete',
  monastery: 'monastery_complete',
  field: undefined,
} satisfies Record<GameStore['completionAnimations'][number]['region']['type'], SfxId | undefined>;

export function getGameSounds(next: GameStore, prev: GameStore): SfxId[] {
  const sounds: SfxId[] = [];
  if (next.phase === 'lobby' || prev.isReconnecting || next.isReconnecting ||
      prev.isReconnectingToRoom || next.isReconnectingToRoom) return sounds;
  const online = next.roomId !== null;
  if (online && (!next.isConnected || prev.roomId !== next.roomId)) return sounds;

  const preview = next.previewTile;
  const previousPreview = prev.previewTile;
  if (preview && !previousPreview) sounds.push('tile_pickup');
  if (preview && previousPreview) {
    // Новая клетка может автоматически выбрать другой угол при переносе тайла.
    if (preview.x !== previousPreview.x || preview.y !== previousPreview.y) {
      sounds.push('tile_place');
    } else if (preview.rotation !== previousPreview.rotation) {
      sounds.push('tile_rotate');
    }
  }

  // Снимок хода указывает на единственную редактируемую клетку. Сетевой ответ
  // сбрасывает снимок, а уже добавленный локально тайл не появляется в анимации соперника.
  const move = next.moveSnapshot;
  if (move && move !== prev.moveSnapshot && prev.phase === 'placeTile' && next.phase === 'placeMeeple') {
    sounds.push('tile_place');
  }
  if (prev.moveSnapshot && prev.phase === 'placeMeeple' && preview && !move) {
    const { x, y } = prev.moveSnapshot.previewTile;
    if (prev.board.get(`${x},${y}`)?.meeple?.isTemporary) sounds.push('meeple_return');
  }
  if (move && move === prev.moveSnapshot && next.phase === 'placeMeeple' && next.board !== prev.board) {
    const { x, y } = move.previewTile;
    const key = `${x},${y}`;
    const before = prev.board.get(key)?.meeple;
    const after = next.board.get(key)?.meeple;
    if (after?.isTemporary && (!before || after.featureId !== before.featureId || after.x !== before.x || after.y !== before.y)) {
      sounds.push('meeple_place');
    } else if (before?.isTemporary && !after) {
      sounds.push('meeple_return');
    }
  }

  const placement = next.placementAnimation;
  if (online && placement && placement !== prev.placementAnimation) {
    if (placement.tile && !placement.meepleStarted) sounds.push('tile_place');
    if (placement.meeple && placement.meepleStarted) sounds.push('meeple_place');
  }

  // Онлайн сервер сначала уменьшает колоду и присылает приватный тайл, затем
  // повторяет его в your-turn. Повторный ответ после отклонения хода колоду не уменьшает.
  if (next.drawnTile && next.deckCount < prev.deckCount &&
      (online ? next.players[next.currentTurn]?.id === next.playerId : prev.phase === 'startTurn')) {
    sounds.push('turn_start');
  }

  const animation = next.completionAnimations[0];
  const previousAnimation = prev.completionAnimations[0];
  if (animation && animation.region !== previousAnimation?.region) {
    const { region } = animation;
    const sound = completionSound[region.type];
    if (sound && !animation.finalScoring) sounds.push(sound);
  }
  if (animation?.returnStarted && animation !== previousAnimation) sounds.push('meeple_return');
  // При пропуске очереди активный объект исчезает одновременно с pendingScore.
  // При обычном показе счёт меняется внутри той же анимации, один раз на регион.
  if (animation && animation === prev.completionAnimations[0] && next.pendingScore !== prev.pendingScore &&
      animation.region.winners.some(id => (next.pendingScore[id] ?? 0) < (prev.pendingScore[id] ?? 0))) {
    sounds.push('score');
  }
  if (next.phase === 'gameOver' && prev.phase !== 'gameOver' && prev.phase !== 'lobby' &&
      next.gameEndTime !== null && next.gameEndTime !== prev.gameEndTime) {
    sounds.push('victory');
  }
  return sounds;
}

export function startGameAudio(): () => void {
  audioManager.init();
  audioManager.setScene(getAudioScene(useGameStore.getState()));
  const unsubscribe = useGameStore.subscribe((next, prev) => {
    audioManager.setScene(getAudioScene(next));
    getGameSounds(next, prev).forEach(id => audioManager.playSfx(id));
  });
  return () => {
    unsubscribe();
    audioManager.dispose();
  };
}
