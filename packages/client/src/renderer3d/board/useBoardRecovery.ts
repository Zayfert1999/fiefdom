/** Останавливает доску при потере контекста и даёт браузеру время восстановить его. */
import { useCallback, useState } from 'react';
import { DirectionalLight } from 'three';
import type { RootState } from '@react-three/fiber';
import { diagnosticSource, logger } from '@/utils/logger';
import { contextStatus, rendererStats } from '../rendererStats';

const RESTORE_TIMEOUT = 5000;

export function useBoardRecovery() {
  const [key, setKey] = useState(0);
  const [failed, setFailed] = useState(false);
  const [suspended, setSuspended] = useState(false);

  const attach = useCallback(({ gl, scene, invalidate }: RootState) => {
    const canvas = gl.domElement;
    const unregister = diagnosticSource('board', () => rendererStats(gl, 'board'));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let incident: object | undefined;
    const lost = (event: Event) => {
      event.preventDefault();
      if (incident) return;
      incident = {};
      setSuspended(true);
      logger.warn('renderer', 'board-context-lost', 'Потерян WebGL-контекст доски', {
        incident, error: new Error('Потерян WebGL-контекст доски'), critical: true, captureContext: true,
        fields: { ...rendererStats(gl, 'board'), statusMessage: contextStatus(event) },
      });
      timer = setTimeout(() => {
        logger.error('renderer', 'board-restore-timeout', 'Не удалось восстановить WebGL-контекст доски', {
          incident, critical: true, captureContext: true,
        });
        setFailed(true);
      }, RESTORE_TIMEOUT);
    };
    const restored = () => {
      if (!incident) return;
      clearTimeout(timer);
      logger.info('renderer', 'board-recovered', 'WebGL-контекст доски восстановлен', { incident });
      incident = undefined;
      scene.traverse(object => {
        if (object instanceof DirectionalLight && object.castShadow) object.shadow.needsUpdate = true;
      });
      setSuspended(false);
      invalidate();
    };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    return () => {
      unregister();
      clearTimeout(timer);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
    };
  }, []);

  const creationFailed = useCallback((error: unknown, statusMessage: string) => {
    logger.error('renderer', 'board-context-create-failed', 'Не удалось создать WebGL-контекст доски', {
      error, fields: { statusMessage }, critical: true, captureContext: true,
    });
    setFailed(true);
  }, []);

  const retry = useCallback(() => {
    setKey(value => value + 1);
    setSuspended(false);
    setFailed(false);
  }, []);

  return { attach, key, creationFailed, failed, suspended, retry };
}
