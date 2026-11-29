/**
 * Recognising a payment to yourself.
 *
 * Zelle, Venmo and the like move money between people, and Plaid cannot tell
 * whether the other person is you. Sending money to your own account at a bank
 * Slope does not see is a transfer; sending it to a friend is not. Pairing
 * catches the first only when both accounts are connected. The description
 * catches the rest: payment apps print the other party's name, and when that
 * name is yours, the money stayed yours.
 *
 * Deliberately strict. Every word of one of the owner's names must appear as a
 * whole word, in any order ("TO MORGAN ALEX" is common), after a payment-app
 * marker. Sharing a first name with a friend must not hide a real payment.
 */

const PAYMENT_APP = /\b(zelle|venmo|cash ?app|square cash|apple cash|paypal)\b/i;

/**
 * Moving a Venmo, Cash App or PayPal balance to the bank. The balance was the
 * owner's, so the money is only changing accounts — no name needed.
 */
const CASH_OUT = /\bcash ?out\b/i;

function words(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

export function isPaymentToSelf(
  description: string,
  merchantName: string | null,
  ownerNames: readonly string[],
): boolean {
  const text = `${merchantName ?? ''} ${description}`;
  if (!PAYMENT_APP.test(text)) return false;
  if (CASH_OUT.test(text)) return true;

  const present = new Set(words(text));
  return ownerNames.some((name) => {
    const parts = words(name);
    // Two words at least: a first name alone is shared with friends, and
    // matching it would hide real payments to them.
    return parts.length >= 2 && parts.every((part) => present.has(part));
  });
}

/**
 * A Zelle, Venmo, Cash App or similar person-to-person payment.
 *
 * "PAYPAL *STEAMGAMES" is not one: PayPal is only the processor there, and the
 * merchant follows the asterisk.
 */
export function isPaymentApp(description: string, merchantName: string | null): boolean {
  const text = `${merchantName ?? ''} ${description}`;
  if (/\bpaypal\s*\*\s*\w/i.test(text) && !/\b(zelle|venmo|cash ?app|apple cash)\b/i.test(text)) return false;
  return PAYMENT_APP.test(text);
}
