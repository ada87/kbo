/**
 * Add-ons: optional device-local capabilities that stay off until the user
 * activates them. Core (Base, Vault, reader, assistant) never depends on one.
 *
 * Contract: docs/addons.md
 */

export const ADDON_IDS = ['secure', 'materials', 'clipboard', 'inbox'] as const;

export type AddonId = (typeof ADDON_IDS)[number];

export type Addons = {
  version: 1;
  enabled: Record<AddonId, boolean>;
};

export type AddonsPatch = Partial<Record<AddonId, boolean>>;
