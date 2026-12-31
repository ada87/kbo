import { Fragment, useEffect, type FC } from 'react';
import { Typography } from '@heroui/react';
import { Button, Loading, Result } from 'ehi';
import { WindowTool } from '../components/WindowTool';
import { Header } from './Header';
import { Cover } from './Cover';
import { Local } from './Local';
import { Sync } from './Sync';
import { useSetupStore } from './useSetup';
import { i, text, getCurrentLang } from 'ehi/utils/i18n';

const Main: FC = () => {
  const page = useSetupStore(s => s.page);
  // useEffect(() => {
  //   switch (page) {
  //     case 'cover':
  //       document.title = i('dd', [], '设置向导')
  //       break;
  //     case 'local':
  //       document.title = i('dd', [], '仅本机使用')
  //       break;
  //     case 'restore':
  //       document.title = i('dd', [], '同步')
  //       break;
  //   }
  // }, [page])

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
  if (page == 'sync' || page == 'restore') return <Sync />
  return <Result title="加载失败" status="error" />
};


const StartUp: FC = () => {
  const startup = useSetupStore((state) => state.startup);
  const error = useSetupStore((state) => state.error);
  const load = useSetupStore((state) => state.load);
  if (startup === null) return <div className='flex-auto h-full flex items-center justify-center'>
    <Loading />
  </div>

  if (error) return <Result
    title="加载失败"
    status="error"
    subTitle={<Button variant="secondary" onPress={() => void load()}>重试</Button>}
  />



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
