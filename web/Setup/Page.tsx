import { Button } from 'ehi';
import { Typography, Card, Separator } from '@heroui/react'
import { ArrowLeftIcon, ArrowRightIcon } from '@heroicons/react/24/outline';

import type { PropsWithChildren, ReactNode, FC } from 'react';
import { useSetupStore } from './useSetup';

type PageProps = {
    title: string,
    desc: ReactNode
    onNext: () => void,
    nextDisabled?: boolean


}

export const Page: FC<PropsWithChildren<PageProps>> = ({ children, onNext, nextDisabled, title, desc }) => {
    const back = useSetupStore(s => s.back)
    return <main className="flex flex-1 flex-col items-center justify-start px-3 pt-8">
        <div className="w-full max-w-2xl pl-1 mb-4 flex items-center justify-around">
            <Button variant="danger-soft" onClick={back} className=" justify-self-start shrink-0">
                <ArrowLeftIcon /> 返回
            </Button>
            <Typography.Heading className='flex-auto text-center' level={4} weight="normal">{title}</Typography.Heading>
            <div className='w-24'></div>
        </div>
        <Card.Root className="w-full max-w-2xl gap-0 overflow-hidden rounded-2xl  bg-elevated p-0 shadow-[0_20px_55px_-38px_rgba(15,23,42,0.45)]">
            <Card.Header className="gap-1.5 px-6 pb-5 pt-6">
                <Card.Description className="text-[13px] leading-5 text-muted">
                    {desc}
                </Card.Description>
            </Card.Header>
            <Separator className="bg-line" />
            <Card.Content className="flex flex-col gap-5 px-6 pb-6 pt-5">

                {children}
            </Card.Content>
        </Card.Root>

        <div className="w-full max-w-2xl pr-1 text-right mt-4">
            <Button variant="primary" onPress={onNext} isDisabled={nextDisabled}>
                下一步
                <ArrowRightIcon />
            </Button>
        </div>
    </main>
}