import React, { createContext, useContext, useMemo } from 'react';
import { VeriTixClient } from '@veritix/contract-sdk';
import type { NetworkConfig } from '@veritix/contract-sdk';

export type VeritixReactProviderConfig = NetworkConfig;

export const VeritixContext = createContext<VeriTixClient | null>(null);

export interface VeritixProviderProps {
  client?: VeriTixClient | null;
  config?: VeritixReactProviderConfig | null;
  children?: React.ReactNode;
}

export function VeritixProvider({
  client,
  config,
  children,
}: VeritixProviderProps): React.ReactElement {
  const resolvedClient = useMemo<VeriTixClient | null>(
    () => (client === undefined && config ? new VeriTixClient(config) : client ?? null),
    [client, config],
  );

  return React.createElement(VeritixContext.Provider, { value: resolvedClient, children });
}

export function useVeriTix(): VeriTixClient | null {
  return useContext(VeritixContext);
}
