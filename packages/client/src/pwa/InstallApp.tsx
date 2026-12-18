/** Показывает установку, ручные инструкции и статус обновления в главном меню. */
import { useState, useSyncExternalStore } from 'react';
import { Download, RefreshCw, Info } from 'lucide-react';
import { Modal } from '../ui/common/Modal';
import { Button } from '../ui/common/Button';
import { subscribe, getStatus, install } from './runtime';
import styles from './install.module.css';

const guides = {
  'iPhone / iPad': [
    'Откройте игру в Safari и нажмите «Поделиться».',
    'Выберите «На экран Домой». Если пункт скрыт, откройте «Изменить действия».',
    'Если доступно, включите «Открывать как веб-приложение» и нажмите «Добавить».',
  ],
  Android: [
    'Откройте игру в Chrome и нажмите ⋮.',
    'Выберите «Установить приложение» или «Добавить на главный экран». Подтвердите установку, если она доступна.',
  ],
  ПК: [
    'Откройте игру в Chrome или Edge.',
    'Нажмите значок установки в адресной строке или найдите установку приложения в меню браузера.',
  ],
};
type Device = keyof typeof guides;
function device(): Device {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
    ? 'iPhone / iPad'
    : /Android/.test(navigator.userAgent)
      ? 'Android'
      : 'ПК';
}
export function InstallApp() {
  const status = useSyncExternalStore(subscribe, getStatus);
  const [dialog, open] = useState<'install' | 'update' | 'failure' | null>(null);
  const [platform, select] = useState(device);
  const [message, setMessage] = useState('');
  function close() {
    open(null);
    setMessage('');
  }
  async function request() {
    const outcome = await install();
    setMessage(
      outcome === 'dismissed'
        ? 'Установка отменена. Вы можете вернуться к ней позже.'
        : outcome === 'error'
          ? 'Не удалось открыть запрос. Попробуйте через меню браузера.'
          : '',
    );
  }
  const failureTitle = status.offlineReady ? 'Не удалось подготовить обновление' : 'Офлайн-режим недоступен';
  const title =
    dialog === 'update'
      ? 'Доступно обновление'
      : dialog === 'failure'
        ? failureTitle
        : status.installed
          ? 'Приложение установлено'
          : status.accepted
            ? 'Запрос принят'
            : 'Установка приложения';
  if (!dialog && status.installed && !status.update && !status.failed) return null;
  return (
    <div className={styles.install}>
      {!status.installed && (
        <Button onClick={() => open('install')}>
          <Download size={18} /> Установка приложения
        </Button>
      )}
      {status.update ? (
        <Button onClick={() => open('update')}>
          <RefreshCw size={18} /> Доступно обновление
        </Button>
      ) : (
        status.failed && (
          <Button onClick={() => open('failure')}>
            <Info size={18} /> {failureTitle}
          </Button>
        )
      )}
      {dialog && (
        <Modal
          title={title}
          onClose={close}
          actions={
            dialog === 'install' && !status.installed && status.ready && !status.busy ? (
              <Button variant="primary" onClick={request}>
                Установить
              </Button>
            ) : (
              <Button onClick={close}>Понятно</Button>
            )
          }
        >
          {dialog === 'update' ? (
            <p>
              Завершите партию и закройте все вкладки и окна Fiefdom. При следующем запуске игра обновится.
            </p>
          ) : dialog === 'failure' ? (
            <p>
              {status.offlineReady ? 'Можно продолжать играть на текущей версии. ' : ''}
              Проверьте подключение и свободное место, затем откройте игру снова.
            </p>
          ) : status.installed ? (
            <p>Откройте Fiefdom с помощью значка приложения.</p>
          ) : (
            <div className={styles.guide}>
              <p>
                Запускайте Fiefdom с домашнего экрана или рабочего стола. Для сетевой партии нужен интернет.
              </p>
              <div role="status">{status.busy ? 'Подтвердите установку в браузере.' : message ||
                (status.accepted ? 'Дождитесь завершения установки в браузере.' :
                  status.offlineReady ? 'Локальная игра доступна без сети.' : '')}</div>
              {!status.ready && !status.busy && (
                <>
                  <div className={styles.tabs}>
                    {(Object.keys(guides) as Device[]).map((d) => (
                      <Button key={d} aria-pressed={platform === d} onClick={() => select(d)}>
                        {d}
                      </Button>
                    ))}
                  </div>
                  <ol>
                    {guides[platform].map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ol>
                  <p>
                    Нет пункта установки? Проверьте, установлена ли игра, или откройте ссылку в другом
                    браузере.
                  </p>
                </>
              )}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
