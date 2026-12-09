import type { ValidationIssue } from '../shared/validation';
import type { Base } from './schema';
import type { FileBaseStore } from './store/file/store';
import { BUILTIN_TEMPLATE_IDS } from './template';

export type DoctorCheckLevel = 'ok' | 'warn' | 'error';

export type DoctorCheck = {
  id: string;
  level: DoctorCheckLevel;
  message: string;
};

export type BaseDoctorReport = {
  ok: boolean;
  checks: DoctorCheck[];
  base?: Base;
};

function issueCheck(prefix: string, issue: ValidationIssue): DoctorCheck {
  return {
    id: `${prefix}.${issue.code}`,
    level: 'error',
    message: `${issue.path}: ${issue.message}`,
  };
}

function warningCheck(issue: ValidationIssue): DoctorCheck {
  return {
    id: `warning.${issue.code}`,
    level: 'warn',
    message: `${issue.path}: ${issue.message}`,
  };
}

/**
 * Doctor ????:base.json ??????????
 * ????????? restore/import ????
 */
export async function diagnoseBase(store: FileBaseStore): Promise<BaseDoctorReport> {
  const verified = await store.verify();

  if (!verified.ok) {
    return {
      ok: false,
      checks: [
        {
          id: 'base.file',
          level: 'error',
          message: `Cannot read Base at ${store.path}`,
        },
        ...verified.issues.map((issue) => issueCheck('base.verify', issue)),
      ],
    };
  }

  const base = verified.value;
  const checks: DoctorCheck[] = [
    { id: 'base.file', level: 'ok', message: store.path },
    {
      id: 'base.version',
      level: base.baseVersion === 1 && base.schemaVersion === 1 ? 'ok' : 'error',
      message: `baseVersion=${base.baseVersion}, schemaVersion=${base.schemaVersion}`,
    },
  ];

  for (const warning of verified.warnings) {
    checks.push(warningCheck(warning));
  }

  for (const vault of base.vaults) {
    if (!vault.template) continue;
    const isBuiltin = (BUILTIN_TEMPLATE_IDS as readonly string[]).includes(
      vault.template.id,
    );
    const isRegistered = base.templates.some(
      (template) =>
        template.id === vault.template?.id && template.version === vault.template?.version,
    );
    if (!isBuiltin && !isRegistered) {
      checks.push({
        id: 'base.template-missing',
        level: 'warn',
        message: `Vault "${vault.id}" uses unregistered template ${vault.template.id}@${vault.template.version}`,
      });
    }
  }

  return {
    ok: checks.every((check) => check.level !== 'error'),
    checks,
    base,
  };
}
