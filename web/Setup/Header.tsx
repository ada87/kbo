import type { FC } from 'react';
import { Typography } from '@heroui/react';
import { Button } from 'ehi';
import { useSetupStore } from './useSetup';

export const Header: FC = () => {
  const page = useSetupStore((state) => state.page);
  const back = useSetupStore((state) => state.back);

  return (
    <header className="flex items-center gap-4 px-8 pt-7 sm:px-10">
        <div className="flex items-center gap-3">
          <img
            src="/logo.svg"
            alt=""
            className="h-10 w-10"
            style={{ filter: 'var(--kbo-logo-filter)' }}
          />
          <Typography.Heading
            level={1}
            color="muted"
            className="text-base font-medium leading-tight tracking-normal"
          >
            Knowledge Base Organizer
          </Typography.Heading>
        </div>
    </header>
  );
};
