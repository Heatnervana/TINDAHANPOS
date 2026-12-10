export interface DemoAccount {
  userId: string;
  displayName: string;
  role: 'owner' | 'manager' | 'cashier';
  secretKind: 'pin' | 'password';
  demoSecret: string;
}

export interface SetupValues {
  businessName: string;
  address: string;
  tin: string;
  registerName: string;
  registerNumber: string;
  displayName: string;
  username: string;
  password: string;
  confirm: string;
}
