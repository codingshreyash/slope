import { describe, expect, it } from 'vitest';
import { stripBankPrefix } from '../format';

describe('stripBankPrefix', () => {
  it('strips VISA DDA REF and trailing store number + city', () => {
    expect(stripBankPrefix('VISA DDA REF 443565 CORNER SHOP 021 SPRINGFIELD')).toBe('CORNER SHOP');
  });

  it('strips VISA DDA PUR AP, TST without asterisk, OA + city, and trailing asterisk', () => {
    expect(stripBankPrefix('VISA DDA PUR AP 413746 TST STACKD BURGERS OA SPRINGFIELD *')).toBe(
      'STACKD BURGERS',
    );
  });

  it('strips VISA DDA DB and CR variants', () => {
    expect(stripBankPrefix('VISA DDA DB 123456 GIANT EAGLE 042 SPRINGFIELD PA')).toBe('GIANT EAGLE');
    expect(stripBankPrefix('VISA DDA CR AP 987654 TARGET #1024')).toBe('TARGET');
  });

  it('strips processor prefixes with or without asterisks', () => {
    expect(stripBankPrefix('TST* BLUE BOTTLE COFFEE')).toBe('BLUE BOTTLE COFFEE');
    expect(stripBankPrefix('TST BLUE BOTTLE COFFEE')).toBe('BLUE BOTTLE COFFEE');
    expect(stripBankPrefix('SQ *MILLS COFFEE')).toBe('MILLS COFFEE');
    expect(stripBankPrefix('SQ MILLS COFFEE')).toBe('MILLS COFFEE');
    expect(stripBankPrefix('DD *DOORDASH')).toBe('DOORDASH');
    expect(stripBankPrefix('DD DOORDASH')).toBe('DOORDASH');
    expect(stripBankPrefix('PP *SPOTIFY')).toBe('SPOTIFY');
    expect(stripBankPrefix('PP SPOTIFY')).toBe('SPOTIFY');
  });

  it('does not strip processor prefixes when part of a merchant word', () => {
    expect(stripBankPrefix('SQUARE ENIX')).toBe('SQUARE ENIX');
    expect(stripBankPrefix('PPRINT SHOP')).toBe('PPRINT SHOP');
  });

  it('strips leading AP/REF digits and trailing store # + city + state', () => {
    expect(stripBankPrefix('VISA DDA PUR AP 494300 TRADER JOE S #552 BROOKLYN NY')).toBe(
      'TRADER JOE S',
    );
    expect(stripBankPrefix('REF 882311 WHOLE FOODS #104 SPRINGFIELD, PA')).toBe('WHOLE FOODS');
  });

  it('preserves clean merchant names', () => {
    expect(stripBankPrefix('Whole Foods Market')).toBe('Whole Foods Market');
    expect(stripBankPrefix('THE BAR AT HOTEL')).toBe('THE BAR AT HOTEL');
  });

  it('falls back to trimmed raw string if stripping would empty it', () => {
    expect(stripBankPrefix('  SQ *  ')).toBe('SQ *');
  });
});
