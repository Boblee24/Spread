import { AccountId, Client, PrivateKey } from "@hiero-ledger/sdk";

// Spread's own Hedera account: receives x402 revenue and pays for its HCS messages.
export const accountId = AccountId.fromString(process.env.HEDERA_ACCOUNT_ID || "");
export const privateKey = PrivateKey.fromStringECDSA((process.env.HEDERA_PRIVATE_KEY || "").trim());

export const network = (process.env.HEDERA_NETWORK || "testnet") as "testnet" | "mainnet";

export function hederaClient(): Client {
  const c = network === "mainnet" ? Client.forMainnet() : Client.forTestnet();
  return c.setOperator(accountId, privateKey);
}

export const hashscan = (path: string) => `https://hashscan.io/${network}/${path}`;
