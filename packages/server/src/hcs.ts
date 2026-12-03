import { createHash } from "node:crypto";
import { TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";
import { TESTNET_TOPICS } from "./topics.js";
import { hederaClient, network } from "./hedera.js";

// Spread's public trail on HCS. Works on serverless: each publish is awaited inside the
// request, and reads go through the public mirror node, so nothing lives in memory or on disk.
export const topics: Record<"signals" | "outcomes" | "ledger" | "decisions", string> = process.env.HCS_TOPICS
  ? JSON.parse(process.env.HCS_TOPICS)
  : TESTNET_TOPICS;
export type Topic = keyof typeof topics;

const MIRROR = network === "mainnet" ? "https://mainnet.mirrornode.hedera.com" : "https://testnet.mirrornode.hedera.com";

let client: ReturnType<typeof hederaClient> | undefined;

// Submits and returns once a node accepts the transaction (consensus follows in ~3 s).
export async function publish(topic: Topic, body: object): Promise<string | undefined> {
  try {
    client ??= hederaClient();
    const message = JSON.stringify({ v: 1, ...body });
    const tx = await new TopicMessageSubmitTransaction().setTopicId(topics[topic]).setMessage(message).execute(client);
    return tx.transactionId.toString();
  } catch (e) {
    console.error(`hcs ${topic} failed:`, (e as Error).message);
    return undefined;
  }
}

export type TopicMessage = { seq: number; at: string; body: Record<string, unknown> };

export async function readTopic(topic: Topic, limit = 100): Promise<TopicMessage[]> {
  const res = await fetch(`${MIRROR}/api/v1/topics/${topics[topic]}/messages?limit=${limit}&order=desc`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`mirror node ${res.status}`);
  const { messages = [] } = (await res.json()) as { messages?: Array<{ sequence_number: number; consensus_timestamp: string; message: string }> };
  return messages.flatMap((m) => {
    try {
      const at = new Date(Number(m.consensus_timestamp.split(".")[0]) * 1000).toISOString();
      return [{ seq: m.sequence_number, at, body: JSON.parse(Buffer.from(m.message, "base64").toString()) }];
    } catch {
      return [];
    }
  });
}

export const hashCode = (code: string) => createHash("sha256").update(`spread-trial:${code}`).digest("hex").slice(0, 16);
