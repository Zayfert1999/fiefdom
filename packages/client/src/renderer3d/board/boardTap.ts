/** Связывает проверку сенсорного жеста камеры с целями выбора в 3D-сцене. */
import type { ThreeEvent } from '@react-three/fiber';
import { BOARD_DRAG_THRESHOLD_PX } from './boardMath';

const taps = new WeakSet<PointerEvent>();

export function registerBoardTap(event: PointerEvent) {
  taps.add(event);
}

export function unitTargetEvents(onSelect: () => void) {
  return {
    onPointerUp(event: ThreeEvent<PointerEvent>) {
      if (!taps.delete(event.nativeEvent)) return;
      event.stopPropagation();
      onSelect();
    },
    onClick(event: ThreeEvent<MouseEvent>) {
      event.stopPropagation();
      // Сенсорный выбор уже обработан на pointerup. В WebKit click может быть MouseEvent.
      const pointer = event.nativeEvent as PointerEvent & { sourceCapabilities?: { firesTouchEvents: boolean } };
      if (pointer.pointerType === 'touch' || pointer.sourceCapabilities?.firesTouchEvents ||
          event.delta > BOARD_DRAG_THRESHOLD_PX) return;
      onSelect();
    },
  };
}
