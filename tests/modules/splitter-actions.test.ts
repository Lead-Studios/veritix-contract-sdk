import { describe, it, expect } from '@jest/globals';
import { Keypair } from '@stellar/stellar-sdk';
import { validateRecipients } from '../../src/modules/splitter-actions';

describe('validateRecipients (splitter actions)', () => {
  it('accepts a valid 50/50 split', () => {
    const recipients = [
      { address: Keypair.random().publicKey(), shareBps: 5000 },
      { address: Keypair.random().publicKey(), shareBps: 5000 },
    ];

    expect(() => validateRecipients(recipients)).not.toThrow();
  });
});
