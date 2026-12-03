import { appendFileSync, existsSync, readFileSync, mkdirSync } from "node:fs";

// Local append-only sales log. The HCS ledger topic replaces this as the public record.
const DIR = new URL("../data/", import.meta.url);
const FILE = new URL("sales.jsonl", DIR);

export type Sale = { at: string; payer?: string; tx: string; network: string; amount: string };

export function recordSale(s: Omit<Sale, "at">) {
  mkdirSync(DIR, { recursive: true });
  const sale = { at: new Date().toISOString(), ...s };
  appendFileSync(FILE, JSON.stringify(sale) + "\n");
  console.log(`sale: ${s.amount} tinybar from ${s.payer} tx ${s.tx}`);
}

export function sales(): Sale[] {
  if (!existsSync(FILE)) return [];
  return readFileSync(FILE, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
