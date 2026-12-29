/** Согласует фоновый режим с сервером и открывает комнату по нажатию уведомления. */
import { useEffect } from 'react';
import { i18n } from '@/i18n';
import { getSocket } from '@/network/socket';
import { loadConnectionInfo } from '@/network/persistence';
import { useGameStore } from '@/state/useGameStore';
import { refreshPushConfig, syncPushSubscription, usePushAvailability, usePushSettings } from './pushSettings';

let resumeRoom: string | null = null;

export function useGameLifecycle() {
  useEffect(() => {
    const socket = getSocket();
    const url = new URL(location.href);
    resumeRoom = url.searchParams.get('resumeRoom') ?? resumeRoom;
    let resumeTimeout: ReturnType<typeof setTimeout> | undefined;
    if (resumeRoom) {
      url.searchParams.delete('resumeRoom');
      history.replaceState(history.state, '', url);
    }

    const resume = () => {
      const roomId = resumeRoom;
      const state = useGameStore.getState();
      if (!roomId || !state.isConnected || state.isReconnectingToRoom ||
          state.phase !== 'lobby' || state.lobbyScreen !== 'modeSelect' || state.roomId) return;
      resumeRoom = null;
      const saved = loadConnectionInfo();
      if (!saved || saved.roomId !== roomId) return;
      useGameStore.setState({ isReconnectingToRoom: true });
      socket.emit('lobby:reconnect', { playerId: saved.playerId, roomId, sessionToken: saved.sessionToken });
      resumeTimeout = setTimeout(() => {
        if (useGameStore.getState().isReconnectingToRoom) {
          useGameStore.setState({ isReconnectingToRoom: false, reconnectError: 'errors.resumeTimeout' });
        }
      }, 8000);
    };

    let lastForeground: boolean | undefined;
    let needsSync = document.hidden;
    const publish = () => {
      const foreground = !document.hidden && document.hasFocus();
      if (socket.connected && foreground !== lastForeground) socket.emit('push:presence', foreground);
      lastForeground = foreground;
    };
    const syncPush = () => { void syncPushSubscription().catch(() => undefined); };
    const clearNotifications = () => {
      navigator.serviceWorker?.controller?.postMessage({ type: 'fiefdom:clear-notifications' });
    };
    const resumePage = () => {
      publish();
      if (document.hidden) {
        needsSync = true;
        useGameStore.getState().skipScoreAnimations();
        return;
      }
      clearNotifications();
      resume();
      const state = useGameStore.getState();
      if (!socket.connected && navigator.onLine && state.connectionError !== 'protocol.PROTOCOL_MISMATCH') {
        socket.connect();
      } else if (needsSync && socket.connected && !state.isReconnectingToRoom) {
        needsSync = false;
        if (state.roomId && state.phase !== 'lobby') socket.emit('game:request-sync');
        syncPush();
      }
    };
    const pageHide = () => {
      needsSync = true;
      lastForeground = false;
      if (socket.connected) socket.emit('push:presence', false);
    };
    const notification = (event: MessageEvent) => {
      if (event.source !== navigator.serviceWorker.controller || event.data?.type !== 'fiefdom:open-room') return;
      if (typeof event.data.room !== 'string' || Date.now() >= event.data.deadline) return;
      const state = useGameStore.getState();
      const sameRoom = state.roomId === event.data.room;
      const atMenu = state.phase === 'lobby' && state.lobbyScreen === 'modeSelect' && !state.roomId && !state.isReconnectingToRoom;
      event.ports[0]?.postMessage(sameRoom || atMenu);
      event.ports[0]?.close();
      if (!sameRoom && !atMenu) return;
      if (atMenu) resumeRoom = event.data.room;
      if (sameRoom) needsSync = true;
      resumePage();
    };
    const stopGame = useGameStore.subscribe((state, previous) => {
      if (state.isConnected && !previous.isConnected) {
        lastForeground = undefined;
        publish();
        void refreshPushConfig();
        resume();
      }
      if (state.roomId !== previous.roomId || (previous.isReconnectingToRoom && !state.isReconnectingToRoom && state.roomId)) {
        lastForeground = undefined;
        publish();
        syncPush();
      }
    });
    const stopSettings = usePushSettings.subscribe(syncPush);
    const stopAvailability = usePushAvailability.subscribe(syncPush);
    i18n.on('languageChanged', syncPush);
    document.addEventListener('visibilitychange', resumePage);
    const returnEvents = ['pageshow', 'focus', 'online'] as const;
    for (const event of returnEvents) window.addEventListener(event, resumePage);
    window.addEventListener('blur', publish);
    window.addEventListener('pagehide', pageHide);
    navigator.serviceWorker?.addEventListener('message', notification);
    publish();
    if (useGameStore.getState().isConnected) void refreshPushConfig();
    syncPush();
    resume();
    return () => {
      stopGame();
      stopSettings();
      stopAvailability();
      i18n.off('languageChanged', syncPush);
      clearTimeout(resumeTimeout);
      document.removeEventListener('visibilitychange', resumePage);
      for (const event of returnEvents) window.removeEventListener(event, resumePage);
      window.removeEventListener('blur', publish);
      window.removeEventListener('pagehide', pageHide);
      navigator.serviceWorker?.removeEventListener('message', notification);
    };
  }, []);
}
