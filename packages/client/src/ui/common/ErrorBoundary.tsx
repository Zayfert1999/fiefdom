/** Граница ошибок React и общий экран восстановления клиента. */
import { TriangleAlert, ClipboardList, Download, RotateCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { cleanDiagnosticText, downloadDiagnosticReport, logger } from '@/utils/logger';
import styles from './ErrorBoundary.module.css';

export function ErrorFallback({ name, message, retry }: {
  name?: string;
  message?: string;
  retry: () => void;
}) {
  return (
    <div className={styles.panel} role="alert">
      <TriangleAlert size={36} aria-hidden="true" />
      <h2>Что-то пошло не так</h2>
      <p>В компоненте <strong>{name ?? 'игровое поле'}</strong> произошла ошибка.</p>
      {message && (
        <details>
          <summary><ClipboardList size={16} aria-hidden="true" /> Детали ошибки</summary>
          <div>{cleanDiagnosticText(message)}</div>
        </details>
      )}
      <div className={styles.actions}>
        <button onClick={retry}><RotateCw size={16} aria-hidden="true" /> Попробовать снова</button>
        <button onClick={() => window.location.reload()}>Перезагрузить игру</button>
        <DownloadReport />
      </div>
    </div>
  );
}

function DownloadReport() {
  return (
    <button onClick={downloadDiagnosticReport}>
      <Download size={16} aria-hidden="true" /> Скачать отчёт об ошибке
    </button>
  );
}

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  name?: string;
}

interface State {
  failed: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(error: Error): State {
    return { failed: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error('app', 'react-render-failed', 'Ошибка рендеринга React', {
      error, critical: true,
      fields: { component: this.props.name ?? 'React', componentStack: errorInfo.componentStack ?? '' },
    });
  }

  handleReset = () => this.setState({ failed: false, error: undefined });

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback) return <>{this.props.fallback}<DownloadReport /></>;
    return <ErrorFallback name={this.props.name} message={this.state.error?.message} retry={this.handleReset} />;
  }
}
