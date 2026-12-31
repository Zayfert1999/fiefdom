/** Браузерные фикстуры доски и игровой камеры. */
import { _roots } from '@react-three/fiber';
import { Vector3 } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { createPlacedUnit, withPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { MEEPLE_UNIT_ID, spendUnit } from '@fiefdom/shared/game/unitInventory';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { applyTileToBoardAndRM } from '@fiefdom/shared/game/tileUtils';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import { useGameStore } from '../../src/state/useGameStore';

export function projectBoardTile(x: number, y: number) {
  const canvas = document.querySelector<HTMLCanvasElement>('.board-3d canvas');
  const camera = canvas && _roots.get(canvas)?.store.getState().camera;
  if (!camera) return null;
  const point = new Vector3(x * TILE_SIZE, 0, y * TILE_SIZE).project(camera);
  return { x: point.x, y: point.y, position: camera.position.toArray() };
}

export function previewTileHeight() {
  const canvas = document.querySelector<HTMLCanvasElement>('.board-3d canvas');
  const scene = canvas && _roots.get(canvas)?.store.getState().scene;
  return scene?.getObjectByName('preview-tile')?.parent?.position.y ?? 0;
}

export function prepareTripleCompletion(): void {
  const state = useGameStore.getState();
  const field = state.deck.find(tile => tile.id === 'tile_FFFF-M');
  const city = state.deck.find(tile => tile.id === 'tile_CFFF');
  if (!field || !city) throw new Error('В базовой колоде нет тайлов сценария');
  let board = new Map<string, PlacedTile>();
  let regionManager = new RegionManager();
  const place = (x: number, y: number, tile = field, rotation: PlacedTile['rotation'] = 0) => {
    if (!tile) throw new Error('Нет тайла для установки');
    const result = applyTileToBoardAndRM(board, regionManager, tile, x, y, rotation);
    board = result.newBoard;
    regionManager = result.newRM;
  };
  for (let y = -1; y <= 3; y++) {
    for (let x = -1; x <= 1; x++) {
      if (x !== 1 || y !== 1) place(x, y);
    }
  }
  place(2, 0);
  place(2, 1, city, 270);

  const players = state.players.map(player => ({ ...player }));
  for (const [tileKey, featureId, playerIndex] of [['0,0', 'monastery', 0], ['0,2', 'monastery', 1], ['2,1', 'city_n', 0]] as const) {
    const tile = board.get(tileKey);
    if (!tile) throw new Error(`Отсутствует тайл ${tileKey}`);
    const player = players[playerIndex];
    board.set(tileKey, withPlacedUnits(tile, [createPlacedUnit({ playerId: player.id, color: player.color, featureId, x: 50, y: 50 }, 'meeple')]));
    player.inventory = spendUnit(player.inventory, MEEPLE_UNIT_ID);
    regionManager.addUnit(`${tileKey}:${featureId}`, player.id, 'meeple');
    regionManager.addOwner(`${tileKey}:${featureId}`, player.id);
  }
  useGameStore.setState({ board, regionManager, players, deck: [city], deckCount: 1 });
}
