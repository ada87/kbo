import { Fragment, useEffect, type FC } from 'react';
import { Typography } from '@heroui/react';
import { Button, Loading } from 'ehi';
import { ArrowLeftIcon, ArrowRightIcon } from '@heroicons/react/24/outline';
import { WindowTool } from '../components/WindowTool';
import { Header } from './Header';
import { Cover } from './Cover';
import { Local } from './Local';
import { Sync } from './Sync';
import { Notice } from './Notice';
import { useSetupStore } from './useSetup';

const Main: FC = () => {
  const page = useSetupStore(s => s.page);




  if (page === 'cover') return <Fragment>
    <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
      <Cover />
    </main>
    <footer className="border-t border-separator py-1 text-center">
      <Typography type="body-xs" color="muted" align="center" className="font-mono">
        version {__APP_VERSION__}
      </Typography>
    </footer>
  </Fragment>

  if (page == 'local') return <Local />
  if (page == 'sync') return <Sync />
  return <div>errro</div>



};


const StartUp: FC = () => {
  const startup = useSetupStore((state) => state.startup);
  const error = useSetupStore((state) => state.error);
  const load = useSetupStore((state) => state.load);
  if (startup === null) return <Loading />

  if (error) return <div className="flex w-full max-w-md flex-col items-center gap-4">
    <div className="w-full">
      <Notice tone="danger" title="加载失败">
        {error}
      </Notice>
    </div>
    <Button variant="secondary" onPress={() => void load()}>
      重试
    </Button>
  </div>

  return <Main />

}


export const Setup: FC = () => {
  useEffect(() => {
    useSetupStore.getState().load();
  }, []);
  return <Fragment>
    <WindowTool />
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Header />
      <StartUp />
    </div>
  </Fragment>
};
