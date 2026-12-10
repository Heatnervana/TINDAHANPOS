// Training-store demo accounts (AC-104). These are synthetic and public by design: the training
// sign-in screen shows them. They exist only inside a training store, never in a real one.
export interface DemoAccount {
  username: string;
  displayName: string;
  role: 'owner' | 'manager' | 'cashier';
  demoSecret: string;
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = Object.freeze([
  {
    username: 'demo-owner',
    displayName: 'Demo Owner',
    role: 'owner',
    demoSecret: 'training-owner',
  },
  {
    username: 'demo-manager',
    displayName: 'Demo Manager',
    role: 'manager',
    demoSecret: 'training-manager',
  },
  { username: 'demo-cashier', displayName: 'Demo Cashier', role: 'cashier', demoSecret: '1234' },
]);
