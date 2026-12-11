// The sale every fault run sends (S2/T021): 2 noodles at ₱15.00, ₱50.00 cash, change ₱20.00. Kept
// apart from the harness so the child process bundle has no test tooling in it.
import type { Db } from '@tindahanpos/store-sqlite';

export function salePayload(db: Db) {
  const { shift_id: shiftId } = db
    .prepare('SELECT shift_id FROM shift WHERE closed_utc IS NULL')
    .get() as { shift_id: string };
  const { product_id: productId } = db
    .prepare("SELECT product_id FROM product WHERE name = 'Fault Noodles'")
    .get() as { product_id: string };
  return {
    shiftId,
    lines: [{ productId, unit: 'piece', qtyMilli: 2000, unitPrice: 1500 }],
    payments: [{ kind: 'cash', received: 5000 }],
    confirmed: { net: 3000, change: 2000 },
  };
}
