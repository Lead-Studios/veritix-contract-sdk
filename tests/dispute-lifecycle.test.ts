/**
 * Unit tests for DisputeModule.expireDispute and appealDispute
 */

import { Keypair } from '@stellar/stellar-sdk';
import { DisputeModule } from '../src/modules/dispute';
import { VeriTixErrorCode } from '../src/utils/errors';

const CALLER = Keypair.random().publicKey();

function makeModule(status: string, currentLedger = 20_000) {
  const invoker = {
    simulateRead: jest.fn().mockResolvedValue({
      id: 1n,
      escrow_id: 1n,
      claimant: CALLER,
      resolver: Keypair.random().publicKey(),
      status,
      opened_at: 1,
    }),
    getCurrentLedger: jest.fn().mockResolvedValue(currentLedger),
    invoke: jest.fn().mockResolvedValue(undefined),
  };
  return { disputeModule: new DisputeModule(invoker, invoker), invoker };
}

describe('DisputeModule Lifecycle Tests', () => {
  describe('expireDispute', () => {
    it('should expire a dispute after timeout', async () => {
      const { disputeModule, invoker } = makeModule('open');
      await disputeModule.expireDispute(CALLER, 1n);
      expect(invoker.invoke).toHaveBeenCalledWith('expire_dispute', [CALLER, 1n]);
    });

    it('should throw error for invalid dispute ID', async () => {
      const { disputeModule } = makeModule('open');
      await expect(disputeModule.expireDispute(CALLER, -1n)).rejects.toMatchObject({
        code: VeriTixErrorCode.InvalidInput,
      });
    });

    it('should not expire a dispute that is already expired', async () => {
      const { disputeModule } = makeModule('expired');
      await expect(disputeModule.expireDispute(CALLER, 1n)).rejects.toMatchObject({
        code: VeriTixErrorCode.DisputeInvalidState,
      });
    });
  });

  describe('appealDispute', () => {
    it('should allow appeal of a resolved dispute', async () => {
      const { disputeModule, invoker } = makeModule('resolved', 100);
      await disputeModule.appealDispute(CALLER, 1n);
      expect(invoker.invoke).toHaveBeenCalledWith('appeal_dispute', [CALLER, 1n]);
    });

    it('should require a caller address', async () => {
      const { disputeModule } = makeModule('resolved', 100);
      await expect(disputeModule.appealDispute('', 1n)).rejects.toMatchObject({
        code: VeriTixErrorCode.InvalidInput,
      });
    });

    it('should reject an appeal of an open dispute', async () => {
      const { disputeModule } = makeModule('open', 100);
      await expect(disputeModule.appealDispute(CALLER, 1n)).rejects.toMatchObject({
        code: VeriTixErrorCode.DisputeInvalidState,
      });
    });
  });
});
