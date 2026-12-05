import { toHex } from "viem";

// Spread's ENS identity on Sepolia (ENSv2). Addresses from docs.ens.domains/learn/deployments
// (ensdomains/contracts-v2, Sepolia). setup: scripts/ens-setup.ts; results: ens.sepolia.json.
export const ENS_NAME = "spread.eth";
export const ENS_RESOLVER = "0xf65151E57c93712AbB6623d7083c90AE89944F21"; // spread.eth's Permissioned Resolver (ens.sepolia.json)
export const ENSV2_SEPOLIA = {
  ethRegistrar: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3",
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  permissionedResolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c",
  verifiableFactory: "0xda70306c98e97ece36f997a21368e53298572991",
  mockUsdc: "0x240b0316df57887dbbe58b586508b19e633a14aa",
  userRegistryImpl: "0x9bd8a88719068d09ecee662f36c0e3856708366a",
} as const;

// RegistryRolesLib roles (for the subname registry under spread.eth).
export const REGISTRY_ROLE = {
  REGISTRAR: 1n << 0n,
  SET_PARENT: 1n << 8n,
  UNREGISTER: 1n << 12n,
  RENEW: 1n << 16n,
  SET_SUBREGISTRY: 1n << 20n,
  SET_RESOLVER: 1n << 24n,
  SET_URI: 1n << 36n,
};

// Text records the agent key may update itself (granted per key in scripts/ens-records.ts).
export const LIVE_KEYS = ["price", "hit-rate", "signals-scored", "sales", "updated-at"];
// Added 5 Dec (scripts/ens-trust.ts grants these): share of outside signal sales refunded, and the median
// $1k net edge across recent signals.
export const TRUST_KEYS = ["refund-rate", "net-edge-median"];

// PermissionedResolverLib roles. Admin bits (<< 128) let the holder grant that role to others.
export const ROLE = {
  SET_ADDRESS: 1n << 0n,
  SET_TEXT: 1n << 4n,
  SET_CONTENTHASH: 1n << 8n,
  SET_ABI: 1n << 12n,
  SET_INTERFACE: 1n << 16n,
  SET_NAME: 1n << 20n,
  SET_DATA: 1n << 24n,
  LINK: 1n << 28n,
  UPGRADE: 1n << 124n,
};
const base = Object.values(ROLE).reduce((a, b) => a | b, 0n);
export const OWNER_ROLES = base | (base << 128n);

// ENSv2 resolvers take the DNS wire-format name, not the namehash.
export function dnsEncode(name: string): `0x${string}` {
  const parts = name.split(".").flatMap((l) => {
    const b = new TextEncoder().encode(l);
    return [b.length, ...b];
  });
  return toHex(new Uint8Array([...parts, 0]));
}

// ERC-7930 interoperable address for an EVM chain: version 1, chain type 0 (eip155), chain ref, address.
export function erc7930(chainId: number, address: string): `0x${string}` {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = `0${ref}`;
  const addr = address.toLowerCase().replace(/^0x/, "");
  const len = (n: number) => n.toString(16).padStart(2, "0");
  return `0x00010000${len(ref.length / 2)}${ref}${len(addr.length / 2)}${addr}`;
}

// ENSIP-11 coin type for an EVM chain.
export const evmCoinType = (chainId: number) => BigInt((0x80000000 | chainId) >>> 0);
