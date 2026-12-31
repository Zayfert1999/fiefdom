/** Граница ошибок React и общий экран восстановления клиента. */
import { useTranslation } from 'react-i18next';
import { TriangleAlert, ClipboardList, Download, RotateCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { cleanDiagnosticText, downloadDiagnosticReport, logger } from '@/utils/logger';
import styles from './ErrorBoundary.module.css';

export function ErrorFallback({ kind = 'render', message, retry }: {
  kind?: 'startup' | 'board' | 'render';
  message?: string;
  retry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.panel} role="alert">
      <TriangleAlert size={36} aria-hidden="true" />
      <h2>{t("errors.renderTitle")}</h2>
      <p>{t(kind === 'render' ? 'errors.renderBody' : 'errors.' + kind)}</p>
      {message && (
        <details>
          <summary><ClipboardList size={16} aria-hidden="true" /> {t("errors.details")}</summary>
          <div>{cleanDiagnosticText(message)}</div>
        </details>
      )}
      <div className={styles.actions}>
        <button onClick={retry}><RotateCw size={16} aria-hidden="true" /> {t("common.retry")}</button>
        <button onClick={() => window.location.reload()}>{t("errors.reload")}</button>
        <DownloadReport />
      </div>
    </div>
  );
}

function DownloadReport() {
  const { t } = useTranslation();
  return (
    <button onClick={downloadDiagnosticReport}>
      <Download size={16} aria-hidden="true" /> {t("errors.downloadReport")}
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
    return <ErrorFallback message={this.state.error?.message} retry={this.handleReset} />;
  }
}
