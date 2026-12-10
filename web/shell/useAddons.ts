import { useCallback, useEffect, useState } from 'react';
import { API } from '../../src/base/ui/api';
import type { AddonId, Addons } from '../../src/addons/types';

const INITIAL: Addons = {
  version: 1,
  enabled: { secure: false, materials: false, clipboard: false, inbox: false },
};

/**
 * Device-local add-on activation. Defaults to everything off until the host
 * answers, so a slow or failed read never exposes an add-on.
 */
export function useAddons(): {
  addons: Addons;
  toggle: (id: AddonId) => Promise<void>;
  refresh: () => Promise<void>;
} {
  const [addons, setAddons] = useState<Addons>(INITIAL);

  useEffect(() => {
    let cancelled = false;
    void API
      .addons()
      .then((next) => {
        if (!cancelled) setAddons(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    setAddons(await API.addons());
  }, []);

  const toggle = useCallback(
    async (id: AddonId): Promise<void> => {
      const next = await API.setAddons({ [id]: !addons.enabled[id] });
      setAddons(next);
    },
    [API, addons],
  );

  return { addons, toggle, refresh };
}
