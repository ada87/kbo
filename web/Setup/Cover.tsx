import { Card, Typography, Alert } from '@heroui/react';
import { Notice } from './Notice';
import { useSetupStore, type SetupPage } from './useSetup';
import type { FC } from 'react';

const OPTIONS: Array<{ page: SetupPage; title: string; description: string }> = [
  {
    page: 'local',
    title: '仅本机使用',
    description: '只在本地电脑上运行，不同步',
  },
  {
    page: 'sync',
    title: '使用个人仓库同步',
    description: '核心库保存在个人仓库中，支持 Git / WebDAV / S3 / 云存储 / 网盘等',
  },
  {
    page: 'restore',
    title: '从之前的主仓库还原',
    description: '从旧的仓库还原核心库，支持 Git / WebDAV / S3 等',
  },
];

export const Cover: FC = () => {
  const go = useSetupStore((state) => state.go);

  return (
    <div className="flex w-full max-w-4xl flex-col items-center pb-12">
      <Typography.Heading level={3}>首次使用，请选择同步方式</Typography.Heading>

      <div className="mt-8 grid w-full grid-cols-1 gap-4 md:grid-cols-3">
        {OPTIONS.map((option) => (
          <button
            key={option.page}
            type="button"
            className="group block h-full w-full cursor-pointer rounded-3xl p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus"
            onClick={() => go(option.page)}
          >
            <Card className="h-full gap-2 p-6 transition group-hover:bg-surface-hover">
              <Card.Header className="gap-1">
                <Card.Title className="text-base">{option.title}</Card.Title>
                <Card.Description>{option.description}</Card.Description>
              </Card.Header>
            </Card>
          </button>
        ))}
      </div>


      <Alert status="default" className='mt-4 opacity-80'>
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Title>提示：核心库（Core Vault）</Alert.Title>
          <Alert.Description>核心库是知识库的入口，负责保存同步与设备配置，并为知识库提供同步、快照、搜索和 AI 等服务。</Alert.Description>
        </Alert.Content>
      </Alert>
    </div>
  );
};
