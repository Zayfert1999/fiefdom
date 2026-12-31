/** Панель хода, запас фигурок и подтверждение выбранной на доске цели. */
import { useTranslation } from 'react-i18next';
import { getTotalUnitCount, getUnitCount } from '@fiefdom/shared/game/unitInventory';
import { Clock, RotateCw, Undo2 } from 'lucide-react';
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { useGameStore } from '@/state/useGameStore';
import { recallPoints } from '@/state/unitActionSelectors';
import { TileThumbnail } from '@/ui/tile/TileThumbnail';
import { MoveButtons } from './MoveButtons';
import { Button } from '../common/Button';
import Meeple from '@/assets/svg/meeples/meeple.svg?react';
import Abbot from '@/assets/svg/meeples/abbot.svg?react';
import styles from './game.module.css';

export function ActionPanel({ ownsTurn }: { ownsTurn: boolean }) {
  const { t } = useTranslation();
  const network = useGameStore(s => s.roomId !== null);
  const phase = useGameStore(s => s.phase);
  const drawnTile = useGameStore(s => s.drawnTile);
  const preview = useGameStore(s => s.previewTile);
  const player = useGameStore(s => s.players[s.currentTurn]);
  const draft = useGameStore(s => s.unitActionDraft);
  const points = useGameStore(s => s.unitActionDraft?.selected?.type === 'recallUnit'
    ? recallPoints(s, s.unitActionDraft.selected) : undefined);
  const board = useGameStore(s => s.board);
  const { confirmPreview, cancelPreview, rotatePreview, confirmUnitAction, rollbackMove, selectUnitType } = useGameStore.getState();

  const finalScoring = useGameStore(s => s.roomId === null && s.finalScoringInProgress);
  if (finalScoring) return (
    <section className={styles.actionPanel} data-camera-occluder data-step="waiting" aria-label={t("game.scoring")}>
      <Button onClick={() => useGameStore.getState().skipScoreAnimations()}>
        <Clock size={20} aria-hidden="true" /> {t("game.skipScoring")}
      </Button>
    </section>
  );

  if (!player) return null;
  if (phase === 'endTurn') return network ? (
    <section className={styles.actionPanel} data-camera-occluder data-step="waiting" role="status">{t("game.endingTurn")}</section>
  ) : null;
  if (ownsTurn && phase !== 'unitAction' && (phase !== 'placeTile' || !drawnTile)) return null;
  const types = Object.keys(player.inventory);
  const multiple = types.length > 1;
  const selected = draft?.selected?.type;
  const confirmLabel = selected === 'recallUnit' ? (points === undefined ? t("game.recall") : t('game.recallPoints', { points }))
    : selected === 'placeUnit' ? t("game.placeUnit") : t("common.skip");
  const recallTypes = new Set(draft?.actions.flatMap(action => {
    if (action.type !== 'recallUnit') return [];
    const unit = getPlacedUnits(board.get(action.tileKey)).find(unit => unit.id === action.unitId);
    return unit ? [unit.unitType] : [];
  }));

  return (
    <section className={styles.actionPanel} data-camera-occluder aria-label={t("game.turnActions")}
      data-step={!ownsTurn ? "waiting" : phase === "unitAction" ? "unit" : preview ? "preview" : "tile"}>
      {!ownsTurn ? <span>{t('game.playerTurn', { name: player.name })}</span> : phase === 'unitAction' ? (
        <>
          <div className={styles.unitHeading}>{t("game.chooseAction")}</div>
          {multiple ? (
            <div className={styles.unitTypes} role="group" aria-label={t("game.unitType")}>
              {types.map(type => (
                <Button key={type} onClick={() => selectUnitType(type)} aria-pressed={draft?.unitType === type}
                  aria-label={t(recallTypes.has(type) ? 'game.unitRecallOption' : 'game.unitOption', {
                    unit: t('units.' + type, { defaultValue: type }), count: getUnitCount(player.inventory, type),
                  })}
                  disabled={!draft?.availableTypes.includes(type)}>
                  {type === 'abbot' ? <Abbot className={styles.unitIcon} aria-hidden="true" />
                    : <Meeple className={styles.unitIcon} viewBox="8 8 34 34" aria-hidden="true" />}
                  <span>×{getUnitCount(player.inventory, type)}</span>
                  {recallTypes.has(type) && <Undo2 size={16} aria-hidden="true" />}
                </Button>
              ))}
            </div>
          ) : (
            <span className={styles.reserve} data-empty={getTotalUnitCount(player.inventory) === 0} title={t("game.reserve")}>
              <Meeple width={32} height={32} viewBox="8 8 34 34" color={player.color} aria-hidden="true" />×{getTotalUnitCount(player.inventory)}
            </span>
          )}
          <MoveButtons unitAction confirmLabel={confirmLabel} onCancel={rollbackMove} onConfirm={confirmUnitAction} />
        </>
      ) : preview ? (
        <>
          <Button data-game-action onClick={rotatePreview} disabled={preview.validRotations.length < 2}
            aria-label={t("game.rotateTile")} title={t("game.nextRotation")}><RotateCw size={20} /></Button>
          <MoveButtons confirmLabel={t('game.placeTile')} onCancel={cancelPreview} onConfirm={confirmPreview} />
        </>
      ) : drawnTile && (
        <>
          <div className={styles.tilePreview} data-camera-occluder-child>
            <TileThumbnail id={drawnTile.id} geometrySeed={drawnTile.geometrySeed} source="instance" />
          </div>
          <span>{t("game.chooseCell")}</span>
        </>
      )}
    </section>
  );
}
