export type ShellCommandId =
  | 'vault.switch'
  | 'settings.open'
  | 'shortcuts.open'
  | 'palette.open'
  | 'quick.open'
  | 'search.global'
  | 'theme.cycle'
  | 'agent.focus'
  | 'agent.new'
  | 'vault.open.reader'
  | 'vault.open.agent'
  | 'vault.open.workspace'
  | 'open.base';

export type ShellCommand = {
  id: ShellCommandId;
  title: string;
  category: 'Vault' | 'View' | 'Settings' | 'Agent' | 'Open';
  /** Alternatives; each string may itself be a chord such as "Ctrl+K Ctrl+S". */
  keys: string[];
  hint?: string;
};

export type ShellBinding = {
  id: ShellCommandId;
  sequence: string[];
  label: string;
};

export const SHELL_COMMANDS: ShellCommand[] = [
  {
    id: 'vault.switch',
    title: 'Switch Vault',
    category: 'Vault',
    keys: ['Ctrl+R'],
    hint: '最近 Vault 和全部 Vault',
  },
  {
    id: 'palette.open',
    title: 'Show Command Palette',
    category: 'View',
    keys: ['Ctrl+Shift+P', 'F1'],
  },
  {
    id: 'quick.open',
    title: 'Quick Open Document',
    category: 'View',
    keys: ['Ctrl+P'],
    hint: '按标题、正文或路径查找文档',
  },
  {
    id: 'search.global',
    title: 'Search All Vaults',
    category: 'View',
    keys: ['Ctrl+Shift+F'],
    hint: '跨 Vault 全文搜索',
  },
  {
    id: 'theme.cycle',
    title: 'Cycle Theme',
    category: 'View',
    keys: ['Ctrl+K Ctrl+T'],
    hint: 'System → Light → Dark',
  },
  {
    id: 'settings.open',
    title: 'Open Settings',
    category: 'Settings',
    keys: ['Ctrl+,'],
    hint: 'Vault 打开方式、快捷键、管理入口',
  },
  {
    id: 'agent.focus',
    title: 'Focus Assistant',
    category: 'Agent',
    keys: ['Ctrl+L'],
    hint: '在 Assistant 页聚焦输入框；其它页打开 Assistant',
  },
  {
    id: 'agent.new',
    title: 'New Assistant Chat',
    category: 'Agent',
    keys: ['Ctrl+Alt+N'],
    hint: '创建新的 Agent 会话',
  },
  {
    id: 'shortcuts.open',
    title: 'Keyboard Shortcuts',
    category: 'Settings',
    keys: ['Ctrl+K Ctrl+S'],
    hint: '录制和重置快捷键',
  },
  {
    id: 'vault.open.reader',
    title: 'Open Current Vault in Reader',
    category: 'Open',
    keys: [],
  },
  {
    id: 'vault.open.agent',
    title: 'Open Current Vault in Agent',
    category: 'Open',
    keys: [],
  },
  {
    id: 'vault.open.workspace',
    title: 'Open Current Vault in Workspace',
    category: 'Open',
    keys: [],
  },
  {
    id: 'open.base',
    title: 'Open Base Management',
    category: 'Open',
    keys: [],
  },
];

export function formatShortcut(keys: string[]): string {
  return keys.join(' / ');
}

export function normalizeKeyName(key: string): string {
  if (key === ' ') return 'Space';
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export function chordFromKeyboard(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): string | undefined {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return undefined;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(normalizeKeyName(event.key));
  return parts.join('+');
}

export function resolveBindings(
  overrides: Record<string, string[]> | undefined,
): ShellBinding[] {
  const bindings: ShellBinding[] = [];
  for (const command of SHELL_COMMANDS) {
    const alternatives = overrides?.[command.id] ?? command.keys;
    for (const alternative of alternatives) {
      const label = alternative.trim();
      if (!label) continue;
      const sequence = label.split(/\s+/).filter(Boolean);
      if (sequence.length === 0 || sequence.length > 3) continue;
      bindings.push({ id: command.id, sequence, label });
    }
  }
  return bindings;
}

export function bindingKey(binding: ShellBinding): string {
  return binding.sequence.join(' ');
}

export function findBindingConflict(
  bindings: ShellBinding[],
  sequence: string[],
  ignore: ShellCommandId,
): ShellBinding | undefined {
  const target = sequence.join(' ');
  return bindings.find((binding) => {
    if (binding.id === ignore) return false;
    const existing = bindingKey(binding);
    if (existing === target) return true;
    const existingPrefix = binding.sequence.slice(0, sequence.length).join(' ');
    const targetPrefix = sequence.slice(0, binding.sequence.length).join(' ');
    return existingPrefix === target || targetPrefix === existing;
  });
}
