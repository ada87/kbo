import { Button } from 'ehi';
import { Typography, Card, Separator } from '@heroui/react';
import { ArrowLeftIcon, ArrowRightIcon } from '@heroicons/react/24/outline';
import { useSetupStore } from './useSetup';

import type { PropsWithChildren, ReactNode, FC } from 'react';

type PageProps = {
  title: string;
  desc: ReactNode;
  onNext: () => void;
  nextDisabled?: boolean;
  busy?: boolean;
  nextLabel?: string;
  nextLoadingText?: string;
  nextHidden?: boolean;
};

export const Page: FC<PropsWithChildren<PageProps>> = ({
  children,
  onNext,
  nextDisabled,
  busy = false,
  nextLabel = '下一步',
  nextLoadingText = '处理中…',
  nextHidden = false,
  title,
  desc,
}) => {
  const back = useSetupStore((s) => s.back);

  return (
    <main className="flex flex-1 flex-col items-center justify-start px-3 pt-8">
      <div className="mb-4 grid w-full max-w-2xl grid-cols-[1fr_auto_1fr] items-center">
        <Button variant="danger-soft" onClick={back} className="shrink-0 justify-self-start">
          <ArrowLeftIcon /> 返回
        </Button>
        <Typography.Heading className="px-3 text-center" level={4} weight="normal">
          {title}
        </Typography.Heading>
        <span aria-hidden="true" />
      </div>
      <Card.Root className="w-full max-w-2xl gap-0 overflow-hidden rounded-2xl bg-elevated p-0 shadow-[0_20px_55px_-38px_rgba(15,23,42,0.45)]">
        <Card.Header className="gap-1.5 px-6 pb-5 pt-6">
          <Card.Description className="text-[13px] leading-5 text-muted">{desc}</Card.Description>
        </Card.Header>
        <Separator className='bg-transparent border-t border-dashed' variant="tertiary" />
        <Card.Content className="flex flex-col gap-5 px-6 pb-6 pt-5">{children}</Card.Content>
      </Card.Root>

      {nextHidden ? null : (
        <div className="mt-4 w-full max-w-2xl text-right">
          <Button
            variant="primary"
            onPress={onNext}
            isDisabled={nextDisabled}
            loading={busy}
            loadingText={nextLoadingText}
          >
            {nextLabel}
            <ArrowRightIcon />
          </Button>
        </div>
      )}
    </main>
  );
};
