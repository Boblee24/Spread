import { privateKeyToAccount } from "viem/accounts";

// Spread signs every signal with its Hedera account's ECDSA (secp256k1) key, EIP-191 style.
// The signer address is the account's EVM address, so a buyer can check it against
// the account on the Hedera mirror node (and later the ENS name and ERC-8004 entry).
const raw = (process.env.HEDERA_PRIVATE_KEY || "").trim();
if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) throw new Error("HEDERA_PRIVATE_KEY must be a hex ECDSA key");
export const account = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as `0x${string}`);

export const signerAddress = account.address;

export async function signId(id: `0x${string}`): Promise<`0x${string}`> {
  return account.signMessage({ message: { raw: id } });
}
