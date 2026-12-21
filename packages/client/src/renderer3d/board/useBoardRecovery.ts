/** Восстанавливает холст доски, оставляя оболочку партии смонтированной. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RootState } from '@react-three/fiber';
import type { DirectionalLight } from 'three';
import { toast } from '@/state/useToastStore';
import { diagnosticSource, logger } from '@/utils/logger';
import { setBoardRecovering, startBoardIncident } from './boardRecovery';
import { contextStatus, rendererStats } from '../rendererStats';
import { setDynamicShadows, useGraphicsSettings } from '@/state/graphicsSettings';

const RESTORE_TIMEOUT = 5000;
const RETRY_DELAYS = [1000, 3000, 8000];
const STABILITY_WINDOW = 15_000;
const PROBE_FRAMES = 2;

export interface BoardQualityInfo {
  profile: string;
  shadowSize: number;
  shadowReason: 'enabled' | 'settings' | 'recovery' | 'emergency' | 'scene';
}

export function useBoardRecovery(frameloop: RootState['frameloop']) {
  const [canvas, setCanvas] = useState<{ key: number; reduced: boolean; shadowTrial: boolean } | null>(
    { key: 0, reduced: false, shadowTrial: false },
  );
  const [failed, setFailed] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const cycle = useRef({
    key: 0, mount: 0, attempts: 0, pending: false, replacing: false, reduced: false, recoveredAt: 0, incident: {},
    release: undefined as Promise<void> | undefined,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  }).current;

  const finish = useCallback(() => {
    clearTimeout(cycle.timer);
    cycle.pending = false;
    cycle.recoveredAt = Date.now();
    setSuspended(false);
    void setBoardRecovering(cycle);
  }, [cycle]);

  const replace = useCallback(function replaceCanvas() {
    if (!cycle.pending || cycle.replacing) return;
    clearTimeout(cycle.timer);
    cycle.replacing = true;
    setCanvas(null);
    const delay = RETRY_DELAYS[cycle.attempts];
    if (delay === undefined) {
      logger.error('renderer', 'board-recovery-exhausted', 'Не удалось восстановить игровое поле', {
        critical: true, incident: cycle.incident,
        fields: { attempts: cycle.attempts }, captureContext: true,
      });
      setFailed(true);
      return;
    }
    cycle.attempts++;
    // R3F освобождает графический контекст асинхронно после размонтирования.
    cycle.timer = setTimeout(() => {
      const incident = cycle.incident;
      void Promise.resolve(cycle.release).then(() => {
        if (!cycle.pending || !cycle.replacing || incident !== cycle.incident) return;
        // Сначала проверяем обычный профиль, затем отключаем только тени и лишь потом снижаем остальное качество.
        cycle.reduced ||= cycle.attempts === RETRY_DELAYS.length;
        const shadowTrial = !cycle.reduced && cycle.attempts === 2;
        cycle.replacing = false;
        logger.info('renderer', 'board-recreate', 'Пересоздание холста доски', {
          incident, fields: { attempt: cycle.attempts, reduced: cycle.reduced, shadowTrial }, captureContext: true,
        });
        setCanvas({ key: ++cycle.key, reduced: cycle.reduced, shadowTrial });
        cycle.timer = setTimeout(() => {
          logger.warn('renderer', 'board-probe-timeout', 'Истекло время проверки нового холста', {
            incident, fields: { attempt: cycle.attempts, reduced: cycle.reduced }, captureContext: true,
          });
          replaceCanvas();
        }, RESTORE_TIMEOUT);
      });
    }, delay);
  }, [cycle]);

  const creationFailed = useCallback((error: unknown, statusMessage: string) => {
    if (cycle.replacing) return;
    const fields = { statusMessage, attempt: cycle.attempts, reduced: cycle.reduced };
    if (!cycle.pending) {
      cycle.pending = true;
      cycle.incident = startBoardIncident();
      setSuspended(true);
      logger.error('renderer', 'board-context-create-failed', 'Не удалось создать WebGL-контекст доски', {
        error, fields, critical: true, incident: cycle.incident,
      });
      cycle.release = setBoardRecovering(cycle, cycle.incident);
    } else {
      logger.warn('renderer', 'board-context-create-failed', 'Не удалось пересоздать WebGL-контекст доски', {
        error, fields, incident: cycle.incident, captureContext: true,
      });
    }
    replace();
  }, [cycle, replace]);

  const attach = useCallback((state: RootState, quality: () => BoardQualityInfo) => {
    const { gl, get, setFrameloop } = state;
    const element = gl.domElement, key = cycle.key;
    const current = () => key === cycle.key && !cycle.replacing;
    const read = () => {
      const { profile, shadowSize, shadowReason } = quality();
      const light = get().scene.getObjectByProperty('isDirectionalLight', true) as DirectionalLight | undefined;
      const map = light?.shadow.map;
      return { shadowsEnabled: gl.shadowMap.enabled && Boolean(light?.castShadow), shadowReason,
        shadowBufferWidth: map?.width ?? 0, shadowBufferHeight: map?.height ?? 0,
        recovering: cycle.pending, attempts: cycle.attempts, reduced: cycle.reduced, ...rendererStats(gl, profile, shadowSize) };
    };
    const unsubscribe = diagnosticSource('board', read);
    logger.info('renderer', 'board-renderer-created', 'Создан рендерер доски', {
      fields: read(), incident: cycle.pending ? cycle.incident : undefined,
    });
    let frame: number | undefined;
    let probing = false;
    let rendered = false;
    let stableFrames = 0;

    const begin = (event: string, message: string, error: unknown, statusMessage = '') => {
      setFrameloop('never');
      if (!cycle.pending) {
        cycle.pending = true;
        // Canvas может переконфигурироваться на сетевом обновлении и должен
        // сохранить остановленный цикл, пока контекст недоступен.
        setSuspended(true);
        // Если новый холст сразу теряет контекст, продолжаем прежнюю серию попыток.
        if (cycle.attempts === 0 || Date.now() - cycle.recoveredAt >= STABILITY_WINDOW) {
          cycle.attempts = 0;
        }
        cycle.incident = startBoardIncident();
        logger.error('renderer', event, message, { critical: true, error, fields: { statusMessage }, incident: cycle.incident });
        cycle.release = setBoardRecovering(cycle, cycle.incident);
      } else if (event === 'board-context-lost') {
        logger.warn('renderer', event, message, { error, fields: { statusMessage }, incident: cycle.incident, captureContext: true });
      }
    };

    const lost = (event: Event) => {
      if (!current()) return;
      event.preventDefault();
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      stableFrames = 0;
      const message = 'Потерян WebGL-контекст доски';
      const alreadyPending = cycle.pending;
      begin('board-context-lost', message, new Error(message), contextStatus(event));
      if (!alreadyPending) {
        cycle.timer = setTimeout(replace, RESTORE_TIMEOUT);
      }
    };

    const renderFrame = gl.render;
    gl.render = (scene, camera) => {
      try {
        renderFrame.call(gl, scene, camera);
        if (probing) rendered = !gl.getContext().isContextLost();
      } catch (error) {
        if (probing) throw error;
        if (gl.getContext().isContextLost()) return;
        if (!current()) return;
        begin('board-frame-failed', 'Ошибка отрисовки кадра доски', error);
        replace();
      }
    };

    const probe = () => {
      frame = undefined;
      if (!current() || !cycle.pending || gl.getContext().isContextLost()) return;
      try {
        // Обработчик Three.js зарегистрирован первым и уже восстановил внутреннее состояние GL.
        // advance пропускает кадр через все локальные useFrame перед обычным gl.render.
        const { advance, clock } = get();
        probing = true;
        rendered = false;
        advance(clock.elapsedTime + 1 / 60, false);
        if (gl.getContext().isContextLost()) return;
        if (!rendered) throw new Error('R3F не отрисовал контрольный кадр доски');
        if (++stableFrames < PROBE_FRAMES) {
          frame = requestAnimationFrame(probe);
          return;
        }
        const fields = read();
        if (!fields.shadowsEnabled && (fields.shadowReason === 'recovery' || fields.shadowReason === 'emergency')
          && useGraphicsSettings.getState().dynamicShadows) {
          setDynamicShadows(false);
          toast.info('Поле восстановлено. Динамические тени отключены в настройках.');
        }
        setFrameloop(frameloop);
        get().invalidate();
        logger.info('renderer', 'board-recovered', 'Отрисован кадр после восстановления доски', {
          fields, incident: cycle.incident, captureContext: true,
        });
        finish();
      } catch (error) {
        logger.warn('renderer', 'board-probe-failed', 'Не удалось отрисовать контрольный кадр доски', {
          error, incident: cycle.incident, captureContext: true,
        });
        replace();
      } finally {
        probing = false;
      }
    };

    const restore = () => {
      if (current() && cycle.pending && frame === undefined) frame = requestAnimationFrame(probe);
    };
    element.addEventListener('webglcontextlost', lost);
    element.addEventListener('webglcontextrestored', restore);
    restore();
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      unsubscribe();
      gl.render = renderFrame;
      element.removeEventListener('webglcontextlost', lost);
      element.removeEventListener('webglcontextrestored', restore);
      queueMicrotask(() => {
        if (element.isConnected) return;
        logger.info('renderer', 'board-renderer-disposed', 'Рендерер доски размонтирован', {
          fields: { reason: cycle.pending ? 'replacement' : 'unmount', ...read() },
          incident: cycle.pending ? cycle.incident : undefined,
        });
      });
    };
  }, [cycle, finish, frameloop, replace]);

  useEffect(() => {
    const mount = ++cycle.mount;
    return () => queueMicrotask(() => {
      if (mount !== cycle.mount) return;
      clearTimeout(cycle.timer);
      cycle.pending = false;
      void setBoardRecovering(cycle);
    });
  }, [cycle]);

  const retry = () => {
    if (cycle.attempts < RETRY_DELAYS.length) return;
    cycle.pending = true;
    cycle.replacing = false;
    cycle.attempts = 0;
    setSuspended(true);
    cycle.release ??= setBoardRecovering(cycle, cycle.incident);
    setFailed(false);
    replace();
  };
  return { canvas, failed, suspended, attach, creationFailed, retry };
}
