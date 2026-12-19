/** Наблюдает перекрытия игровой области и хранит свободную область для камеры. */
import { useLayoutEffect, useRef } from 'react';
import { FULL_VIEW, measureSafeArea, type SafeArea } from './cameraFraming';

const selector = '[data-camera-occluder], [data-camera-occluder-child] > :first-child';

export function observeBoardSafeArea(area: HTMLElement, onMeasure: (safe: SafeArea) => void, fullWidth = false) {
  const host = area.closest('.board-3d')?.parentElement;
  let overlays: Element[] = [];
  const measure = () => {
    const bounds = area.getBoundingClientRect();
    const rectangles = overlays.map(element => element.getBoundingClientRect());
    // Панель по центру поля занимает полосу между верхним и нижним HUD.
    const obstacles = fullWidth
      ? rectangles.filter(rect => rect.width > 0 && rect.right > bounds.left && rect.left < bounds.right)
        .map(rect => new DOMRect(bounds.left, rect.top, bounds.width, rect.height))
      : rectangles;
    onMeasure(measureSafeArea(bounds, obstacles));
  };
  const resize = new ResizeObserver(measure);
  function refresh() {
    const elements = [...(host?.querySelectorAll(selector) ?? [])];
    if (elements.length !== overlays.length || elements.some((el, i) => el !== overlays[i])) {
      overlays.forEach(element => resize.unobserve(element));
      overlays = elements;
      overlays.forEach(element => resize.observe(element));
    }
    measure();
  }
  const mutation = new MutationObserver(records => {
    // Canvas и всплывающие очки могут менять стили каждый кадр. Замеры
    // нужны только при перестройке DOM или изменении компоновки панелей.
    if (records.some(({ type, target }) => type === 'childList' ||
      overlays.some(element => target instanceof Element && target.contains(element)))) refresh();
  });
  resize.observe(area);
  if (host) {
    resize.observe(host);
    mutation.observe(host, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'data-step', 'data-count'] });
  }
  window.addEventListener('resize', measure);
  window.addEventListener('scroll', measure, true);
  refresh();
  return () => {
    resize.disconnect();
    mutation.disconnect();
    window.removeEventListener('resize', measure);
    window.removeEventListener('scroll', measure, true);
  };
}

export function useCameraSafeArea(canvas: HTMLCanvasElement) {
  const safe = useRef(FULL_VIEW);
  useLayoutEffect(() => observeBoardSafeArea(canvas, area => {
    safe.current = area;
  }), [canvas]);
  return safe;
}
