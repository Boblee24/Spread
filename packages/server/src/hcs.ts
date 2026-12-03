import { readFileSync } from "node:fs";
import { TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import { hederaClient, network } from "./hedera.js";

// Publishes Spread's public trail to its HCS topics. Messages go out one at a time from a
// queue so a slow consensus round never blocks an API response.
export const topics: Record<"signals" | "outcomes" | "ledger" | "decisions", string> = JSON.parse(
  readFileSync(new URL(`../topics.${network}.json`, import.meta.url), "utf8"),
);
export type Topic = keyof typeof topics;

const client = hederaClient();
const queue: Array<{ topic: Topic; body: unknown; resolve: (txId: string | undefined) => void }> = [];
let draining = false;

export function publish(topic: Topic, body: unknown): Promise<string | undefined> {
  return new Promise((resolve) => {
    queue.push({ topic, body, resolve });
    void drain();
  });
}

async function drain() {
  if (draining) return;
  draining = true;
  while (queue.length) {
    const { topic, body, resolve } = queue.shift()!;
    try {
      const message = JSON.stringify({ v: 1, ...(body as object) });
      const tx = await new TopicMessageSubmitTransaction().setTopicId(topics[topic]).setMessage(message).execute(client);
      await tx.getReceipt(client);
      resolve(tx.transactionId.toString());
    } catch (e) {
      console.error(`hcs ${topic} failed:`, (e as Error).message);
      resolve(undefined);
    }
  }
  draining = false;
}
