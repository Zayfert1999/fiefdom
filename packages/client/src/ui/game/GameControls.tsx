/** Общая компоновка HUD для партии и визуальных проверок. Положение панели не входит в сохранение игры. */
import { ErrorBoundary } from '../common/ErrorBoundary';
import { GameHUD } from './GameHUD';
import { ActionPanel } from './ActionPanel';
import '@/theme/tokens.css';

export function GameControls({ ownsTurn }: { ownsTurn: boolean }) {
  return (
    <div className="fief-ui">
      <ErrorBoundary name="GameHUD">
        <GameHUD />
      </ErrorBoundary>
      <ErrorBoundary name="ActionPanel">
        <ActionPanel ownsTurn={ownsTurn} />
      </ErrorBoundary>
    </div>
  );
}
