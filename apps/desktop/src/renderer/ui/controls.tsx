// Shared controls from DESIGN.md: 44px buttons (hit target), 40px fields with a 1px rule, the error
// under the field with an icon and text (never colour alone).
import {
  useEffect,
  useId,
  useRef,
  type ComponentProps,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react';

type ButtonProps = ComponentProps<'button'> & { variant?: 'primary' | 'secondary' };

export function Button({ variant = 'primary', className = '', ...props }: ButtonProps) {
  const look =
    variant === 'primary'
      ? 'bg-ink text-paper hover:bg-ink-2'
      : 'border border-rule bg-paper-2 text-ink hover:bg-paper-3';
  return (
    <button
      type="button"
      className={`inline-flex h-11 items-center justify-center rounded-control px-5 font-semibold disabled:opacity-60 ${look} ${className}`}
      {...props}
    />
  );
}

export function ErrorIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="mt-0.5 h-4 w-4 shrink-0"
      fill="currentColor"
    >
      <path d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Zm-.75 3.5h1.5v5h-1.5v-5Zm0 6.25h1.5v1.5h-1.5v-1.5Z" />
    </svg>
  );
}

export function Message({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p id={id} className="flex gap-1.5 text-label text-danger-soft-ink" role="alert">
      <ErrorIcon />
      <span>{children}</span>
    </p>
  );
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  label: string;
  hint?: string;
  error?: string | undefined;
  inputRef?: Ref<HTMLInputElement>;
};

export function TextField({ label, hint, error, inputRef, className = '', ...input }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <label htmlFor={id} className="text-label text-muted">
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`h-10 rounded-control border bg-paper px-3 text-ink ${error ? 'border-danger' : 'border-field'}`}
        {...input}
      />
      {hint && (
        <p id={hintId} className="text-label text-muted">
          {hint}
        </p>
      )}
      {error && <Message id={errorId}>{error}</Message>}
    </div>
  );
}

/**
 * A polite status region that stays in the page, so a change of its text is announced; a region
 * added together with its text is often missed (review a11y-5). Hidden while it has nothing to say.
 */
export function Status({
  text,
  testId,
  className = '',
}: {
  text: string | null | undefined;
  testId?: string;
  className?: string;
}) {
  return (
    <p
      role="status"
      data-testid={text ? testId : undefined}
      className={text ? className : 'sr-only'}
    >
      {text ?? ''}
    </p>
  );
}

export function Screen({
  title,
  children,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  // A new screen with nothing focused (after sign-out, Back, …) puts focus on its heading, so the
  // keyboard starts here and a screen reader says where it is (review a11y-6). Children that focus a
  // field on mount have done so already: their effects run first.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body) heading.current?.focus();
  }, []);
  return (
    <main className="flex flex-1 justify-center overflow-y-auto px-6 py-10">
      <section
        className={`flex w-full flex-col gap-6 ${wide ? 'max-w-2xl' : 'max-w-lg'}`}
        aria-labelledby="screen-title"
      >
        <h1
          id="screen-title"
          ref={heading}
          tabIndex={-1}
          className="font-display text-heading font-bold text-ink"
        >
          {title}
        </h1>
        {children}
      </section>
    </main>
  );
}
