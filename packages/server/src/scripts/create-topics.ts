// One-off: create Spread's four public HCS topics and save their ids to topics.<network>.json.
// Only Spread's key can submit (submitKey), anyone can read them on the mirror node.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { TopicCreateTransaction } from "@hiero-ledger/sdk";
import { hederaClient, network, privateKey } from "../hedera.js";

const FILE = new URL(`../../topics.${network}.json`, import.meta.url);
const NAMES = {
  signals: "Spread signals: hash and payload of every signal sold",
  outcomes: "Spread outcomes: whether each signal's gap closed within its horizon",
  ledger: "Spread ledger: every revenue and cost entry with its Hedera transaction id",
  decisions: "Spread decisions: trader reasoning, guardrail and pre-trade check results",
} as const;

const existing: Record<string, string> = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
const client = hederaClient();

for (const [name, memo] of Object.entries(NAMES)) {
  if (existing[name]) {
    console.log(`${name}: ${existing[name]} (exists)`);
    continue;
  }
  const tx = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(privateKey.publicKey).execute(client);
  const receipt = await tx.getReceipt(client);
  existing[name] = receipt.topicId!.toString();
  writeFileSync(FILE, JSON.stringify(existing, null, 2) + "\n");
  console.log(`${name}: ${existing[name]} https://hashscan.io/${network}/topic/${existing[name]}`);
}
client.close();
