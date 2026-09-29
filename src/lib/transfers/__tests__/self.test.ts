import { describe, expect, it } from 'vitest';
import { isPaymentApp, isPaymentToSelf } from '../self';

const me = ['Alex Morgan'];

describe('a person-to-person payment to yourself', () => {
  it('recognises your own name after the payment app', () => {
    expect(isPaymentToSelf('Zelle payment to Alex Morgan JPM99b3kx2', null, me)).toBe(true);
    expect(isPaymentToSelf('ZELLE TO MORGAN ALEX ON 09/12 REF # PP0KJ4', null, me)).toBe(true);
    expect(isPaymentToSelf('Zelle Transfer Conf# 1b8f; Morgan, Alex', 'Zelle', me)).toBe(true);
  });

  it('works for money coming back in, too', () => {
    expect(isPaymentToSelf('Zelle payment from ALEX MORGAN WFCT0Q9', null, me)).toBe(true);
  });

  it('is not a transfer when it goes to someone else', () => {
    expect(isPaymentToSelf('Zelle payment to Jamie Chen JPM99c', null, me)).toBe(false);
    // Sharing a first name is not being the same person.
    expect(isPaymentToSelf('Zelle payment to Alex Rivera JPM99d', null, me)).toBe(false);
  });

  it('needs a payment app, not just your name', () => {
    // A paycheck or a merchant with your name in it is not a transfer.
    expect(isPaymentToSelf('ALEX MORGAN DESIGN STUDIO', null, me)).toBe(false);
  });

  it('matches whole words, not fragments', () => {
    expect(isPaymentToSelf('Zelle payment to Alexandra Morganstern', null, me)).toBe(false);
  });

  it('knows nothing without a name', () => {
    expect(isPaymentToSelf('Zelle payment to Alex Morgan', null, [])).toBe(false);
    expect(isPaymentToSelf('Zelle payment to Alex Morgan', null, ['  '])).toBe(false);
  });

  it('never matches on a first name alone', () => {
    expect(isPaymentToSelf('Zelle payment to Alex Rivera JPM99d', null, ['Alex'])).toBe(false);
  });

  it('accepts any of several names', () => {
    expect(isPaymentToSelf('VENMO PAYMENT TO A MORGAN', null, ['Alex Morgan', 'A Morgan'])).toBe(true);
  });
});

describe('cashing out a payment-app balance', () => {
  it('is always your own money, named or not', () => {
    expect(isPaymentToSelf('VENMO CASHOUT 1043227', 'Venmo', [])).toBe(true);
    expect(isPaymentToSelf('Cash App*Cash Out', null, [])).toBe(true);
    expect(isPaymentToSelf('PAYPAL CASH OUT', null, [])).toBe(true);
  });

  it('does not mistake paying someone for a cash-out', () => {
    expect(isPaymentToSelf('VENMO PAYMENT 1043227', 'Venmo', [])).toBe(false);
  });
});

describe('what counts as a payment app', () => {
  it('is not a merchant PayPal only processed', () => {
    expect(isPaymentApp('PAYPAL *STEAMGAMES 4029357733', null)).toBe(false);
    expect(isPaymentApp('PAYPAL INST XFER JAMIE CHEN', null)).toBe(true);
    expect(isPaymentApp('Zelle payment to Jamie Chen', null)).toBe(true);
  });
});
