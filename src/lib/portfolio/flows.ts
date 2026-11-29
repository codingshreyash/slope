/**
 * Classifying investment transactions.
 *
 * The distinction that matters for every return figure: which movements are
 * the OWNER'S money entering or leaving, and which are the account doing its
 * job.
 *
 *   contribution — money the owner put in. Never a gain.
 *   withdrawal   — money the owner took out. Never a loss.
 *   internal     — buys, sells, dividends, fees. Value moving around inside,
 *                  or return the holdings produced.
 *
 * Where Plaid is ambiguous, the classification is chosen so that any error
 * UNDERSTATES return (spec §7):
 *
 *   an ambiguous inflow  → contribution, which subtracts from measured return
 *   an ambiguous outflow → internal, because calling it a withdrawal would add
 *                          it back and inflate the return
 */

export type FlowType = 'contribution' | 'withdrawal' | 'internal';

export interface ProviderInvestmentTransaction {
  type: string;
  subtype: string;
  /** Plaid convention: positive means money moved out of the account. */
  amount: number;
}

/** Subtypes that are unambiguously the owner adding money. */
const CONTRIBUTION_SUBTYPES = new Set(['contribution', 'deposit']);

/** Subtypes that are unambiguously the owner taking money out. */
const WITHDRAWAL_SUBTYPES = new Set(['withdrawal']);

/**
 * Types that never cross the account boundary.
 *
 * `fee` is internal deliberately: a management fee reduces what the
 * investments returned, and treating it as a withdrawal would add it back and
 * flatter the performance.
 */
const INTERNAL_TYPES = new Set(['buy', 'sell', 'fee', 'cancel']);

export function classifyInvestmentFlow(txn: ProviderInvestmentTransaction): FlowType {
  const type = txn.type.toLowerCase();
  const subtype = txn.subtype.toLowerCase();

  if (INTERNAL_TYPES.has(type)) return 'internal';

  if (CONTRIBUTION_SUBTYPES.has(subtype)) return 'contribution';
  if (WITHDRAWAL_SUBTYPES.has(subtype)) return 'withdrawal';

  // Dividends, interest and capital-gain distributions are return the holdings
  // generated, not money the owner added.
  if (type === 'cash') return 'internal';

  /*
   * `transfer` and anything unrecognised. Plaid does not say whether a
   * transfer came from the owner's bank or moved between their own accounts,
   * so the safe reading applies: an inflow counts against measured return,
   * an outflow is not added back.
   */
  const movedOut = txn.amount > 0;
  return movedOut ? 'internal' : 'contribution';
}

/**
 * Slope's sign: positive into the account. Plaid's is the reverse.
 *
 * Zero is returned as `0`, not `-0`. They format identically but are not
 * `Object.is`-equal, and a negative zero drifting into a comparison somewhere
 * downstream is a bug nobody would enjoy finding.
 */
export function toSlopeSign(plaidAmount: number): number {
  return plaidAmount === 0 ? 0 : -plaidAmount;
}
