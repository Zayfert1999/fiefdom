/** Кнопки камеры наследуют тему игрового экрана и показывают выбранный профиль. */
import { useTranslation } from 'react-i18next';
import { Box, Grid2X2, LocateFixed } from 'lucide-react';
import { Button } from '../common/Button';
import { HOTKEY_DEFINITIONS as keys } from '../hotkeys/hotkeys';
import styles from './game.module.css';

export function CameraButtons({ tactical, onToggle, onOverview }: {
  tactical: boolean;
  onToggle: () => void;
  onOverview: () => void;
}) {
  const { t } = useTranslation();
  const ViewIcon = tactical ? Box : Grid2X2;
  const nextView = tactical ? t("camera.perspective") : t("camera.tactical");

  return (
    <div className={styles.cameraButtons} role="group" aria-label={t("camera.title")} data-camera-occluder>
      <Button aria-label={t("camera.tactical")} aria-pressed={tactical}
        title={nextView + ' (' + keys.TOGGLE_CAMERA_VIEW.key + ')'} onClick={onToggle}>
        <ViewIcon size={20} aria-hidden="true" />
      </Button>
      <Button aria-label={t("camera.overview")} title={t('camera.overviewHotkey', { key: keys.OVERVIEW_CAMERA.key })} onClick={onOverview}>
        <LocateFixed size={20} aria-hidden="true" />
      </Button>
    </div>
  );
}
