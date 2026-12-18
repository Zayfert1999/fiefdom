/** Кнопки камеры наследуют тему игрового экрана и показывают выбранный профиль. */
import { Box, Grid2X2, LocateFixed } from 'lucide-react';
import { Button } from '../common/Button';
import { HOTKEY_DEFINITIONS as keys } from '../hotkeys/hotkeys';
import styles from './game.module.css';

export function CameraButtons({ tactical, onToggle, onOverview }: {
  tactical: boolean;
  onToggle: () => void;
  onOverview: () => void;
}) {
  const ViewIcon = tactical ? Box : Grid2X2;
  const nextView = tactical ? 'Перспективный вид' : 'Тактический вид';

  return (
    <div className={styles.cameraButtons} role="group" aria-label="Камера" data-camera-occluder>
      <Button aria-label="Тактический вид" aria-pressed={tactical}
        title={nextView + ' (' + keys.TOGGLE_CAMERA_VIEW.key + ')'} onClick={onToggle}>
        <ViewIcon size={20} aria-hidden="true" />
      </Button>
      <Button aria-label="Обзор всей карты" title={'Обзор всей карты (' + keys.OVERVIEW_CAMERA.key + ')'} onClick={onOverview}>
        <LocateFixed size={20} aria-hidden="true" />
      </Button>
    </div>
  );
}
