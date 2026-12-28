import { create } from 'zustand';
import { API } from '../utils/api';

export type SetupPage = 'cover' | 'local' | 'sync' | 'restore';

export type SetupState = {
  startup: StartupState | null;
  error: string | null;
  page: SetupPage;
  /** Loads startup state; calls made while a request is in flight are ignored. */
  load: () => Promise<void>;
  go: (page: SetupPage) => void;
  back: () => void;
  setRemote: (remote: string) => void;
};

export const useSetupStore = create<SetupState>()((set, get) => {
  let pending = false;

  return {
    startup: null,
    error: null,
    page: 'cover',

    load: async () => {
      if (pending) return;
      pending = true;
      set({ error: null });
      try {
        set({ startup: await API.startup() });
      } catch (caught) {
        set({ error: caught instanceof Error ? caught.message : String(caught) });
      } finally {
        pending = false;
      }
    },

    go: (page) => set({ page }),
    back: () => set({ page: 'cover' }),
    setRemote: (remote) => {
      const startup = get().startup;
      if (startup) set({ startup: { ...startup, baseRemote: remote } });
    },
  };
});
