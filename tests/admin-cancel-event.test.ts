import { Keypair } from '@stellar/stellar-sdk';
import { AdminModule } from '../src/modules/admin';
import type { AdminClient } from '../src/modules/admin';
import { VeriTixError, VeriTixErrorCode } from '../src/utils/errors';

describe('AdminModule.cancelEvent() (#1102)', () => {
  it('throws ADMIN_UNAUTHORIZED when getPublicKey returns null (read-only client)', async () => {
    const admin = new AdminModule({
      simulate: jest.fn(),
      invoke: jest.fn(),
      getPublicKey: () => null,
    });
    await expect(admin.cancelEvent([1n])).rejects.toMatchObject({
      code: VeriTixErrorCode.AdminUnauthorized,
    });
  });

  it('maps ReadOnlyClient errors from invoke to ADMIN_UNAUTHORIZED', async () => {
    const admin = new AdminModule({
      simulate: jest.fn(),
      invoke: jest
        .fn()
        .mockRejectedValue(new VeriTixError(VeriTixErrorCode.ReadOnlyClient, 'read-only')),
    });
    await expect(admin.cancelEvent([1n])).rejects.toMatchObject({
      code: VeriTixErrorCode.AdminUnauthorized,
    });
  });

  it('throws when escrowIds is empty', async () => {
    const admin = new AdminModule({
      simulate: jest.fn(),
      invoke: jest.fn(),
      getPublicKey: () => Keypair.random().publicKey(),
    });
    await expect(admin.cancelEvent([])).rejects.toThrow('must not be empty');
  });

  it('submits cancel_event in chunks of 50 and aggregates settled count and txHashes', async () => {
    const invoke = jest
      .fn()
      .mockResolvedValueOnce({ hash: 'tx-chunk-1', ledger: 10, successful: true })
      .mockResolvedValueOnce({ hash: 'tx-chunk-2', ledger: 11, successful: true });
    const adminClient: AdminClient = {
      simulate: jest.fn(),
      invoke,
      getPublicKey: () => Keypair.random().publicKey(),
    };
    const admin = new AdminModule(adminClient);
    const ids = Array.from({ length: 55 }, (_, i) => BigInt(i + 1));

    const result = await admin.cancelEvent(ids);

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenNthCalledWith(1, 'cancel_event', [ids.slice(0, 50)]);
    expect(invoke).toHaveBeenNthCalledWith(2, 'cancel_event', [ids.slice(50)]);
    expect(result).toEqual({
      settled: 55,
      failed: [],
      txHashes: ['tx-chunk-1', 'tx-chunk-2'],
    });
  });

  it('collects failed chunk IDs without aborting remaining chunks', async () => {
    const invoke = jest
      .fn()
      .mockRejectedValueOnce(new Error('contract simulation error'))
      .mockResolvedValueOnce({ hash: 'tx-chunk-2', ledger: 12, successful: true });
    const admin = new AdminModule({
      simulate: jest.fn(),
      invoke,
      getPublicKey: () => Keypair.random().publicKey(),
    });
    const ids = Array.from({ length: 52 }, (_, i) => BigInt(i + 1));

    const result = await admin.cancelEvent(ids);

    expect(result.settled).toBe(2);
    expect(result.failed).toEqual(ids.slice(0, 50));
    expect(result.txHashes).toEqual(['tx-chunk-2']);
  });
});
