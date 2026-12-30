import type { ReactElement, ReactNode } from 'react';
import { Alert } from '@heroui/react';

export type NoticeTone = 'info' | 'success' | 'warning' | 'danger';

type AlertStatus = 'default' | 'success' | 'warning' | 'danger';

const TONE: Record<NoticeTone, { status: AlertStatus; className: string }> = {
  info: { status: 'default', className: 'bg-well/45 text-muted' },
  success: { status: 'success', className: 'bg-brand/10 text-brand' },
  warning: { status: 'warning', className: 'bg-well/60 text-ink' },
  danger: { status: 'danger', className: 'bg-danger/10 text-danger' },
};

type NoticeProps = {
  tone?: NoticeTone;
  title?: ReactNode;
  children: ReactNode;
  className?: string;
};

/** Inline status message built on HeroUI Alert. */
export function Notice({
  tone = 'info',
  title,
  children,
  className = '',
}: NoticeProps): ReactElement {
  const { status, className: toneClass } = TONE[tone];
  return (
    <Alert
      status={status}
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`rounded-lg px-3 py-2.5 text-xs leading-relaxed shadow-none ${toneClass} ${className}`}
    >
      <Alert.Indicator className="p-0 pt-0.5" />
      <Alert.Content>
        {title ? <Alert.Title className="text-inherit">{title}</Alert.Title> : null}
        <Alert.Description className="text-xs leading-relaxed text-current">
          {children}
        </Alert.Description>
      </Alert.Content>
    </Alert>
  );
}
