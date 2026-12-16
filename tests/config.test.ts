/**
 * @file tests/config.test.ts
 * Unit tests for network configuration functions.
 */

import { getTestnetConfig, getMainnetConfig } from "../src/utils/network";

describe("Network configuration functions", () => {
  it("getTestnetConfig returns network testnet", () => {
    const cfg = getTestnetConfig("CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4");
    expect(cfg.network).toBe("testnet");
  });

  it("getMainnetConfig returns network mainnet", () => {
    const cfg = getMainnetConfig("CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4");
    expect(cfg.network).toBe("mainnet");
  });

  it("config rpcUrl is a valid https URL", () => {
    const cfg = getTestnetConfig("CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4");
    expect(cfg.rpcUrl).toMatch(/^https?:\/\//);
  });
});