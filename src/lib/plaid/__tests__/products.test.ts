import { describe, expect, it } from 'vitest';
import {
  PLAID_OPTIONAL_PRODUCTS,
  PLAID_PRODUCTS,
  PLAID_REQUIRED_PRODUCTS,
} from '../client';

/**
 * What Slope asks Plaid for.
 *
 * Two independent things are being protected here: that Slope stays read-only,
 * and that it can actually connect ordinary banks.
 */
describe('Plaid products', () => {
  it('requires only transactions', () => {
    // Plaid Link hides every institution that does not support all REQUIRED
    // products. Requiring `investments` made Capital One — which supports
    // transactions but not investments — impossible to connect, surfacing as
    // "Plaid doesn't support connections between Capital One and Slope".
    expect([...PLAID_REQUIRED_PRODUCTS]).toEqual(['transactions']);
  });

  it('takes investments only where the institution offers them', () => {
    expect([...PLAID_OPTIONAL_PRODUCTS]).toEqual(['investments']);
    expect([...PLAID_REQUIRED_PRODUCTS]).not.toContain('investments');
  });

  it('never requests a product that can move money or expose account numbers', () => {
    // docs/engineering-principles.md invariant #8. Slope must not be *capable* of moving money, and
    // the cheapest guarantee is never holding the permission.
    const forbidden = [
      'auth',
      'transfer',
      'payment_initiation',
      'identity',
      'assets',
      'signal',
      'income',
      'income_verification',
      'standing_orders',
      'liabilities',
    ];
    for (const product of PLAID_PRODUCTS) {
      expect(forbidden).not.toContain(product);
    }
  });

  it('asks for nothing beyond transactions and investments', () => {
    expect([...PLAID_PRODUCTS].sort()).toEqual(['investments', 'transactions']);
  });
});
