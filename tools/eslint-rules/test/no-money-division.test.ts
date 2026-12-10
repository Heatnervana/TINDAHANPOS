import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { afterAll, describe, it } from 'vitest';
import rule from '../no-money-division.js';

// Hook RuleTester into Vitest (its static hooks are not in the type definitions).
Object.assign(RuleTester, { afterAll, describe, it });

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: 2024, sourceType: 'module' },
});

tester.run('no-money-division', rule, {
  valid: [
    'const half = itemCount / 2;',
    'const ratio = width / height;',
    'const total = priceCentavos * qtyMilli;',
    'const pages = rows.length % 10;',
  ],
  invalid: [
    { code: 'const share = totalCentavos / 3;', errors: [{ messageId: 'noDivision' }] },
    { code: 'const each = line.amountCentavos / line.qty;', errors: [{ messageId: 'noDivision' }] },
    { code: 'const units = 2500 / qtyMilli;', errors: [{ messageId: 'noDivision' }] },
    { code: 'let c = 0; c /= priceCentavos;', errors: [{ messageId: 'noDivision' }] },
    { code: 'const rem = balanceCentavos % 100;', errors: [{ messageId: 'noDivision' }] },
  ],
});
