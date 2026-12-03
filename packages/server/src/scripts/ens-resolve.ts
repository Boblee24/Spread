// Resolves spread.eth the way any client would (viem + the ENS Universal Resolver on Sepolia).
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import { ENS_NAME } from "../ens.js";
const c = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL) });
const name = normalize(process.argv[2] || ENS_NAME);
console.log("address", await c.getEnsAddress({ name }));
for (const key of ["description", "agent-endpoint[web]", "x402-endpoint", "signer", "hedera-account", "price", "hit-rate", "agent-context"])
  console.log(key, "=", await c.getEnsText({ name, key }));
