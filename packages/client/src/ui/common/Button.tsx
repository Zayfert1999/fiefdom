/** Кнопка дизайн-системы с нативной клавиатурной активацией и состоянием ожидания. */
import clsx from 'clsx';
import type { ComponentProps } from 'react';
import styles from './designSystem.module.css';

type ButtonProps = ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'quiet';
  pending?: boolean;
};

export function Button({
  variant = 'secondary', pending = false, disabled, className, children, type = 'button', ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      className={clsx(styles.button, styles[variant], className)}
      type={type}
      disabled={disabled || pending}
      aria-busy={pending || props['aria-busy']}
    >
      {children}
    </button>
  );
}
