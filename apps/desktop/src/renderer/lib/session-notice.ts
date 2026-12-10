// What the sign-in screen tells the person after their session ended without them signing out
// (AC-205, AC-207). A sign-out or a switch of user needs no notice.
export function sessionNotice(reason: unknown): string | null {
  switch (reason) {
    case 'restart':
      return 'The system restarted. Please sign in again.';
    case 'deactivated':
      return 'Your account was turned off by the owner.';
    case 'secret_reset':
      return 'Your PIN or password was reset. Sign in with the new one.';
    default:
      return null;
  }
}
