/** Озвучивает игровые переходы Zustand и фактические этапы визуального представления. */
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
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
  garden: 'monastery_complete',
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
  if (move && move !== prev.moveSnapshot && prev.phase === 'placeTile' && next.phase === 'unitAction') {
    sounds.push('tile_place');
  }
  if (prev.moveSnapshot && prev.phase === 'unitAction' && preview && !move) {
    const { x, y } = prev.moveSnapshot.previewTile;
    if (getPlacedUnits(prev.board.get(`${x},${y}`)).some(unit => unit.isTemporary)) sounds.push('meeple_return');
  }
  if (move && move === prev.moveSnapshot && next.phase === 'unitAction' && next.board !== prev.board) {
    const { x, y } = move.previewTile;
    const key = `${x},${y}`;
    const before = getPlacedUnits(prev.board.get(key)).find(unit => unit.isTemporary);
    const after = getPlacedUnits(next.board.get(key)).find(unit => unit.isTemporary);
    if (after && (!before || after.id !== before.id || after.x !== before.x || after.y !== before.y)) {
      sounds.push('meeple_place');
    } else if (before?.isTemporary && !after) {
      sounds.push('meeple_return');
    }
  }

  const placement = next.placementAnimation;
  if (online && placement && placement !== prev.placementAnimation) {
    if (placement.tile && !placement.unitsStarted) sounds.push('tile_place');
    if (placement.units.length && placement.unitsStarted) sounds.push('meeple_place');
  }

  // Приватный тайл и остаток колоды приходят в одном снимке открытого хода.
  if (next.drawnTile && next.deckCount < prev.deckCount &&
      (online ? next.players[next.currentTurn]?.id === next.playerId : prev.phase === 'startTurn')) {
    sounds.push('turn_start');
  }

  // При перекрытии регионов каждый звук привязан к переходу своего эффекта.
  if (next.completionAnimations !== prev.completionAnimations) {
    for (const animation of next.completionAnimations) {
      const previous = prev.completionAnimations.find(item => item.region === animation.region);
      if (!previous && !animation.finalScoring && animation.region.reason !== 'recall') {
        const sound = completionSound[animation.region.type];
        if (sound) sounds.push(sound);
      }
      if (animation.scoreRevealed && !previous?.scoreRevealed && animation.region.points > 0 &&
          animation.region.winners.length) sounds.push('score');
      if (animation.returnStarted && !previous?.returnStarted) sounds.push('meeple_return');
    }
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
