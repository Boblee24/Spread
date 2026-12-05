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

export const MIRROR = network === "mainnet" ? "https://mainnet.mirrornode.hedera.com" : "https://testnet.mirrornode.hedera.com";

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

export type TopicMessage = { seq: number; at: string; body: Record<string, unknown>; seqs?: number[] }; // seqs: every chunk, if chunked

export async function readTopic(topic: Topic, limit = 100, beforeSeq?: number): Promise<TopicMessage[]> {
  const before = beforeSeq ? `&sequencenumber=lt:${beforeSeq}` : "";
  const res = await fetch(`${MIRROR}/api/v1/topics/${topics[topic]}/messages?limit=${limit}&order=desc${before}`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`mirror node ${res.status}`);
  type Raw = {
    sequence_number: number;
    consensus_timestamp: string;
    message: string;
    chunk_info?: { initial_transaction_id?: unknown; number: number; total: number } | null;
  };
  const { messages = [] } = (await res.json()) as { messages?: Raw[] };
  // Messages over 1 KB arrive in chunks (signals with execution quotes do). Rejoin them; a message whose
  // chunks straddle the page edge is skipped, like any other unreadable one.
  const parts = new Map<string, Raw[]>();
  for (const m of messages) {
    if (!m.chunk_info || m.chunk_info.total <= 1) continue;
    const key = JSON.stringify(m.chunk_info.initial_transaction_id);
    parts.set(key, [...(parts.get(key) ?? []), m]);
  }
  return messages.flatMap((m) => {
    try {
      let text: string;
      let seqs: number[] | undefined;
      if (m.chunk_info && m.chunk_info.total > 1) {
        const all = parts.get(JSON.stringify(m.chunk_info.initial_transaction_id)) ?? [];
        // Emit once, at the last chunk (the newest, so desc order holds).
        if (m.chunk_info.number !== m.chunk_info.total || all.length !== m.chunk_info.total) return [];
        seqs = all.map((x) => x.sequence_number).sort((x, y) => x - y);
        text = all
          .sort((x, y) => x.chunk_info!.number - y.chunk_info!.number)
          .map((x) => Buffer.from(x.message, "base64").toString("binary"))
          .join("");
        text = Buffer.from(text, "binary").toString("utf8");
      } else {
        text = Buffer.from(m.message, "base64").toString();
      }
      const at = new Date(Number(m.consensus_timestamp.split(".")[0]) * 1000).toISOString();
      return [{ seq: m.sequence_number, at, body: JSON.parse(text), ...(seqs ? { seqs } : {}) }];
    } catch {
      return [];
    }
  });
}

// Walks back through a topic, newest first, until `pred` matches or `pages` pages (100 each) are read.
export async function findInTopic(topic: Topic, pred: (m: TopicMessage) => boolean, pages = 5): Promise<TopicMessage | undefined> {
  let before: number | undefined;
  for (let i = 0; i < pages; i++) {
    const page = await readTopic(topic, 100, before);
    const hit = page.find(pred);
    if (hit) return hit;
    if (page.length === 0) return undefined;
    before = Math.min(...page.flatMap((m) => m.seqs ?? [m.seq]));
  }
  return undefined;
}

export const hashCode = (code: string) => createHash("sha256").update(`spread-trial:${code}`).digest("hex").slice(0, 16);
