/** Восстанавливает холст доски, оставляя оболочку партии смонтированной. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RootState } from '@react-three/fiber';
import { diagnosticSource, logger } from '@/utils/logger';
import { setBoardRecovering } from './boardRecovery';
import { rendererStats } from '../rendererStats';

const RESTORE_TIMEOUT = 5000;
const RELEASE_DELAY = 600;
const MAX_REPLACEMENTS = 2;
const STABILITY_WINDOW = 15_000;

export function useBoardRecovery(frameloop: RootState['frameloop']) {
  const [canvas, setCanvas] = useState<number | null>(0);
  const [failed, setFailed] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const cycle = useRef({
    key: 0, attempts: 0, pending: false, recoveredAt: 0, incident: {},
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  }).current;

  const finish = useCallback(() => {
    clearTimeout(cycle.timer);
    cycle.pending = false;
    cycle.recoveredAt = Date.now();
    setSuspended(false);
    setBoardRecovering(cycle, false);
  }, [cycle]);

  const replace = useCallback(function replaceCanvas() {
    clearTimeout(cycle.timer);
    setCanvas(null);
    if (cycle.attempts >= MAX_REPLACEMENTS) {
      logger.error('renderer', 'board-recovery-exhausted', 'Не удалось восстановить игровое поле', {
        critical: true, incident: cycle.incident,
        fields: { attempts: cycle.attempts },
      });
      setFailed(true);
      return;
    }
    cycle.attempts++;
    // R3F освобождает графический контекст асинхронно после размонтирования.
    cycle.timer = setTimeout(() => {
      logger.info('renderer', 'board-recreate', 'Пересоздание холста доски', {
        incident: cycle.incident, fields: { attempt: cycle.attempts },
      });
      setCanvas(++cycle.key);
      cycle.timer = setTimeout(replaceCanvas, RESTORE_TIMEOUT);
    }, RELEASE_DELAY);
  }, [cycle]);

  const creationFailed = useCallback((error: unknown) => {
    if (!cycle.pending) {
      cycle.pending = true;
      cycle.incident = {};
      setSuspended(true);
      logger.error('renderer', 'board-context-create-failed', 'Не удалось создать WebGL-контекст доски', {
        error, critical: true, incident: cycle.incident,
      });
      setBoardRecovering(cycle, true);
    } else {
      logger.warn('renderer', 'board-context-create-failed', 'Не удалось пересоздать WebGL-контекст доски', {
        error, incident: cycle.incident,
      });
    }
    replace();
  }, [cycle, replace]);

  const attach = useCallback((state: RootState) => {
    const { gl, get, setFrameloop } = state;
    const element = gl.domElement;
    const read = () => ({ ...rendererStats(gl), recovering: cycle.pending, attempts: cycle.attempts });
    const unsubscribe = diagnosticSource('board', read);

    const begin = (event: string, message: string, error: unknown) => {
      setFrameloop('never');
      if (!cycle.pending) {
        cycle.pending = true;
        // Canvas может переконфигурироваться на сетевом обновлении и должен
        // сохранить остановленный цикл, пока контекст недоступен.
        setSuspended(true);
        // Если новый холст сразу теряет контекст, продолжаем прежнюю серию попыток.
        if (cycle.attempts === 0 || Date.now() - cycle.recoveredAt >= STABILITY_WINDOW) {
          cycle.incident = {};
          cycle.attempts = 0;
        }
        logger.error('renderer', event, message, { critical: true, error, incident: cycle.incident });
        setBoardRecovering(cycle, true);
      }
    };

    const lost = (event: Event) => {
      event.preventDefault();
      const message = 'Потерян WebGL-контекст доски';
      begin('board-context-lost', message, new Error(message));
      clearTimeout(cycle.timer);
      cycle.timer = setTimeout(replace, RESTORE_TIMEOUT);
    };

    const renderFrame = gl.render;
    gl.render = (scene, camera) => {
      try {
        renderFrame.call(gl, scene, camera);
      } catch (error) {
        if (gl.getContext().isContextLost()) return;
        if (cycle.pending) {
          logger.warn('renderer', 'board-frame-failed', 'Кадр доски завершился ошибкой', {
            error, incident: cycle.incident,
          });
        }
        begin('board-frame-failed', 'Ошибка отрисовки кадра доски', error);
        replace();
      }
    };

    const restore = () => {
      if (!cycle.pending || gl.getContext().isContextLost()) return;
      try {
        // Обработчик Three.js зарегистрирован первым и уже восстановил внутреннее состояние GL.
        const { scene, camera } = get();
        renderFrame.call(gl, scene, camera);
        if (gl.getContext().isContextLost()) return;
        setFrameloop(frameloop);
        get().invalidate();
        logger.info('renderer', 'board-recovered', 'Отрисован кадр после восстановления доски', {
          fields: read(), incident: cycle.incident,
        });
        finish();
      } catch (error) {
        logger.warn('renderer', 'board-probe-failed', 'Не удалось отрисовать контрольный кадр доски', {
          error, incident: cycle.incident,
        });
        replace();
      }
    };

    element.addEventListener('webglcontextlost', lost);
    element.addEventListener('webglcontextrestored', restore);
    const frame = cycle.pending ? requestAnimationFrame(restore) : undefined;
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      unsubscribe();
      gl.render = renderFrame;
      element.removeEventListener('webglcontextlost', lost);
      element.removeEventListener('webglcontextrestored', restore);
    };
  }, [cycle, finish, frameloop, replace]);

  useEffect(() => () => {
    clearTimeout(cycle.timer);
    setBoardRecovering(cycle, false);
  }, [cycle]);

  const retry = () => {
    cycle.pending = true;
    cycle.attempts = 0;
    setSuspended(true);
    setBoardRecovering(cycle, true);
    setFailed(false);
    replace();
  };
  return { canvas, failed, suspended, attach, creationFailed, retry };
}
