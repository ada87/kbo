import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactElement,
  ReactNode,
} from 'react';

/**
 * Small UI kit: the only shared primitives. Pages compose these instead of
 * repeating Tailwind strings, so Welcome, Base and add-vault stay consistent.
 */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
};

const BUTTON: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-brand text-on-brand hover:opacity-90',
  secondary: 'border border-line bg-card text-ink hover:border-brand',
  ghost: 'text-muted hover:text-ink',
  danger: 'border border-danger text-danger hover:bg-danger/10',
};

export function Button({ variant = 'secondary', className = '', ...rest }: ButtonProps): ReactElement {
  return (
    <button
      className={`rounded-md px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON[variant]} ${className}`}
      {...rest}
    />
  );
}

type FieldProps = {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
};

export function Field({ label, hint, error, children }: FieldProps): ReactElement {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-ink">{label}</span>
      {children}
      {error ? (
        <span className="text-xs text-danger">{error}</span>
      ) : hint ? (
        <span className="text-xs text-muted">{hint}</span>
      ) : null}
    </label>
  );
}

type TextInputProps = InputHTMLAttributes<HTMLInputElement>;

export function TextInput({ className = '', ...rest }: TextInputProps): ReactElement {
  return (
    <input
      className={`rounded-md border border-line bg-card px-3 py-2 text-base text-ink outline-none transition placeholder:text-muted focus:border-brand sm:text-sm ${className}`}
      {...rest}
    />
  );
}

type CardProps = {
  children: ReactNode;
  className?: string;
};

export function Card({ children, className = '' }: CardProps): ReactElement {
  return (
    <section className={`rounded-xl border border-line bg-card p-5 sm:p-6 ${className}`}>
      {children}
    </section>
  );
}

type CalloutProps = {
  tone?: 'info' | 'warning' | 'danger';
  title?: string;
  children: ReactNode;
};

const CALLOUT: Record<NonNullable<CalloutProps['tone']>, string> = {
  info: 'border-line bg-app text-muted',
  warning: 'border-brand/40 bg-brand/5 text-ink',
  danger: 'border-danger/40 bg-danger/5 text-danger',
};

export function Callout({ tone = 'info', title, children }: CalloutProps): ReactElement {
  return (
    <div className={`rounded-lg border p-3 text-sm ${CALLOUT[tone]}`}>
      {title ? <div className="mb-1 font-medium">{title}</div> : null}
      <div className="leading-relaxed">{children}</div>
    </div>
  );
}

type StepsProps = {
  items: string[];
  current: number;
};

export function Steps({ items, current }: StepsProps): ReactElement {
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs">
      {items.map((item, index) => {
        const active = index === current;
        const done = index < current;
        return (
          <li key={item} className="flex items-center gap-2">
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] ${
                active
                  ? 'border-brand bg-brand text-on-brand'
                  : done
                    ? 'border-brand text-brand'
                    : 'border-line text-muted'
              }`}
            >
              {index + 1}
            </span>
            <span className={active ? 'text-ink' : 'text-muted'}>{item}</span>
            {index < items.length - 1 ? <span className="text-muted">→</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
