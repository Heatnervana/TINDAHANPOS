// T056 / US3: "Ask a manager", inline on the screen where the action was refused. The approver picks
// their name, types their own password and a reason; the service checks them and returns a one-use
// approval for exactly this payload (60 s). The approver is never signed in. Reused by later slices
// (voids, refunds, price overrides, cash adjustments).
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { approvalHash } from '../../lib/approval.ts';
import { errorText, Intent, sendOnce, ROLE_TEXT, type UserSummary } from '../../lib/pos.ts';
import { Button, Message, TextField } from '../../ui/controls.tsx';
import { UserList, useUsers } from '../auth/SignIn.tsx';

export interface AskManagerProps {
  /** What is being approved: the command, its target key and the exact payload to send. */
  operation: string;
  target: string;
  payload: Record<string, unknown>;
  /** What the cashier is asking for, in plain words ("Change the idle lock to 7 minutes"). */
  what: string;
  /** The signed-in user (cannot approve their own request). */
  requesterId: string;
  onApproved: (approvalId: string) => void;
  onCancelled: () => void;
  /** Where focus goes when the prompt closes, if the button that opened it is gone. */
  returnFocus?: () => HTMLElement | null;
}

export function AskManager(props: AskManagerProps) {
  const { state, retry } = useUsers();
  const [approver, setApprover] = useState<UserSummary | null>(null);
  const approvers =
    state.kind === 'loaded'
      ? {
          kind: 'loaded' as const,
          users: state.users.filter((u) => u.role !== 'cashier' && u.userId !== props.requesterId),
        }
      : state;

  // Settled once approved or cancelled. A prompt left any other way (another page, sign-out, the
  // idle lock) is recorded as cancelled too (AC-302). The cancel waits a tick so that React's
  // development double mount does not record one.
  const settled = useRef(false);
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { operation, target } = props;
  useEffect(() => {
    if (leaving.current) clearTimeout(leaving.current);
    return () => {
      leaving.current = setTimeout(() => {
        if (!settled.current) void sendOnce('override.cancel', { operation, target });
      }, 0);
    };
  }, [operation, target]);

  const cancel = () => {
    // Audited (AC-302); nothing runs.
    settled.current = true;
    void sendOnce('override.cancel', { operation, target });
    props.onCancelled();
  };
  const approved = (approvalId: string) => {
    settled.current = true;
    props.onApproved(approvalId);
  };

  // Focus moves into the prompt, so Escape and the keyboard reach it at once. When it closes, focus
  // goes back to the button that opened it (review a11y-4).
  const box = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const returnFocus = useRef(props.returnFocus);
  useEffect(() => {
    box.current?.focus();
    const fallback = returnFocus.current;
    return () => {
      setTimeout(() => {
        const to = opener?.isConnected ? opener : (fallback?.() ?? null);
        to?.focus();
      }, 0);
    };
  }, [opener]);
  // "Someone else" removes the focused form: keep focus in the prompt.
  const picked = useRef(false);
  useEffect(() => {
    if (approver) picked.current = true;
    else if (picked.current) box.current?.focus();
  }, [approver]);

  return (
    <div
      ref={box}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ask-manager-title"
      className="flex flex-col gap-4 rounded-well border border-ink bg-paper-2 p-4 focus:outline-none"
      data-testid="ask-manager"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        } else if (e.key === 'Tab') trapTab(e, box.current);
      }}
    >
      <h2 id="ask-manager-title" className="text-body font-semibold text-ink">
        Ask a manager
      </h2>
      <p>
        {props.what}. Your role cannot do this alone: a manager or the owner approves it here, with
        their own password and a reason. It is done once, and recorded with both names.
      </p>
      {approver ? (
        <ApproveForm
          key={approver.userId}
          {...props}
          onApproved={approved}
          approver={approver}
          onBack={() => setApprover(null)}
          onCancel={cancel}
        />
      ) : (
        <>
          <UserList
            state={approvers}
            retry={retry}
            training={false}
            label="Who approves?"
            onPick={setApprover}
          />
          {approvers.kind === 'loaded' && approvers.users.length === 0 && (
            <Message>There is no manager or owner account on this PC.</Message>
          )}
          <div>
            <Button variant="secondary" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** Keeps Tab and Shift+Tab inside the prompt (DESIGN.md: the override traps focus). */
function trapTab(e: KeyboardEvent, box: HTMLElement | null) {
  if (!box) return;
  const stops = [
    ...box.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((el) => el.offsetParent !== null);
  const first = stops[0];
  const last = stops.at(-1);
  if (!first || !last) {
    e.preventDefault();
    return;
  }
  const at = document.activeElement;
  if (e.shiftKey && (at === first || at === box)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && at === last) {
    e.preventDefault();
    first.focus();
  }
}

function ApproveForm({
  operation,
  target,
  payload,
  approver,
  onApproved,
  onBack,
  onCancel,
}: AskManagerProps & { approver: UserSummary; onBack: () => void; onCancel: () => void }) {
  const [reason, setReason] = useState('');
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<{ reason?: string; secret?: string }>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [intent] = useState(() => new Intent());
  const reasonField = useRef<HTMLInputElement>(null);
  useEffect(() => reasonField.current?.focus(), []);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const e: typeof errors = {};
    if (reason.trim().length < 3) e.reason = 'Give a reason of at least 3 characters.';
    if (secret.length === 0) e.secret = `Enter the password of ${approver.displayName}.`;
    setErrors(e);
    if (Object.keys(e).length > 0 || busy) return;
    setBusy(true);
    setRefused(null);
    const r = await intent.send<{ approvalId: string }>('override.request', {
      operation,
      target,
      requestHash: await approvalHash(operation, payload),
      approver: { userId: approver.userId, secret },
      reason: reason.trim(),
    });
    setBusy(false);
    setSecret('');
    if (r.ok) onApproved(r.result.approvalId);
    else setRefused(errorText(r.error));
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
      <p>
        Approver: <strong>{approver.displayName}</strong> ({ROLE_TEXT[approver.role]})
      </p>
      <TextField
        label="Reason"
        inputRef={reasonField}
        value={reason}
        maxLength={200}
        error={errors.reason}
        onChange={(e) => setReason(e.target.value)}
        data-testid="override-reason"
      />
      <TextField
        label={`Password for ${approver.displayName}`}
        type="password"
        autoComplete="off"
        maxLength={128}
        value={secret}
        error={errors.secret}
        onChange={(e) => setSecret(e.target.value)}
        data-testid="override-secret"
      />
      {refused && <Message>{refused}</Message>}
      <div className="flex gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? 'Checking…' : 'Approve'}
        </Button>
        <Button variant="secondary" onClick={onBack}>
          Someone else
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
