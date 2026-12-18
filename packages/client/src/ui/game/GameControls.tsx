/** Общая компоновка HUD для партии и визуальных проверок, включая общий кэш миниатюр. */
import { ErrorBoundary } from '../common/ErrorBoundary';
import { GameHUD } from './GameHUD';
import { ActionPanel } from './ActionPanel';
import { TileThumbnailSession } from '../tile/TileThumbnail';
import '@/theme/tokens.css';

export function GameControls({ ownsTurn }: { ownsTurn: boolean }) {
  return (
    <div className="fief-ui">
      <TileThumbnailSession ownsTurn={ownsTurn}>
        <ErrorBoundary name="GameHUD">
          <GameHUD />
        </ErrorBoundary>
        <ErrorBoundary name="ActionPanel">
          <ActionPanel ownsTurn={ownsTurn} />
        </ErrorBoundary>
      </TileThumbnailSession>
    </div>
  );
}
