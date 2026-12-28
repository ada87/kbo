import type { FC, ReactNode } from 'react';
import { Alert } from '@heroui/react';

type NoticeTone = 'info' | 'warning' | 'danger';

const STATUS: Record<NoticeTone, 'default' | 'warning' | 'danger'> = {
  info: 'default',
  warning: 'warning',
  danger: 'danger',
};

type NoticeProps = {
  tone?: NoticeTone;
  title?: ReactNode;
  children: ReactNode;
};

export const Notice: FC<NoticeProps> = ({ tone = 'info', title, children }) => (
  <Alert status={STATUS[tone]}>
    <Alert.Indicator />
    <Alert.Content>
      {title ? <Alert.Title>{title}</Alert.Title> : null}
      <Alert.Description>{children}</Alert.Description>
    </Alert.Content>
  </Alert>
);
