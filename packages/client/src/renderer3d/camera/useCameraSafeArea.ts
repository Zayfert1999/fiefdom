/** Наблюдает перекрытия Canvas и хранит свободную область для следующего запроса камеры. */
import { useLayoutEffect, useRef } from 'react';
import { FULL_VIEW, measureSafeArea } from './cameraFraming';

const selector = '[data-camera-occluder], [data-camera-occluder-child] > :first-child';

export function useCameraSafeArea(canvas: HTMLCanvasElement) {
  const safe = useRef(FULL_VIEW);
  useLayoutEffect(() => {
    const host = canvas.closest('.board-3d')?.parentElement;
    let overlays: Element[] = [];
    const measure = () => {
      safe.current = measureSafeArea(canvas.getBoundingClientRect(), overlays.map(element => element.getBoundingClientRect()));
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
    resize.observe(canvas);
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
  }, [canvas]);
  return safe;
}
