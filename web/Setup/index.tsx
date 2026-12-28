import { Fragment, useEffect, type FC } from 'react';
import { Spinner, Typography } from '@heroui/react';
import { Button, Loading } from 'ehi';
import { WindowTool } from '../components/WindowTool';
import { Header } from './Header';
import { Cover } from './Cover';
import { Local } from './Local';
import { Sync } from './Sync';
import { Notice } from './Notice';
import { useSetupStore } from './useSetup';

const Main: FC = () => {
  const page = useSetupStore((state) => state.page);



  if (page === 'cover') return <Fragment>
    <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
      <Cover />
      <footer className="border-t border-separator py-1 text-center">
        <Typography type="body-xs" color="muted" align="center" className="font-mono">
          version {__APP_VERSION__}
        </Typography>
      </footer>
    </main>
  </Fragment>


  return <Fragment>
    <Button className="flex-col items-center justify-center px-6 py-12">AA</Button>
    <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
      {page == 'local' ? <Local /> : (page == 'restore' ? <Sync /> : <Sync />)}
    </main>
  </Fragment>


};


{/* <Button variant="ghost" className="-ml-3" onPress={back}>
  返回
</Button> */}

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
