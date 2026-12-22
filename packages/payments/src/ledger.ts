// The ledger: our own record of every dollar, whichever processor moved it.
// Append-only double entry in integer cents: each entry's lines sum to zero (debits positive, credits negative).

export type Cents = number;

/**
 * Accounts. Assets and expenses carry debit (positive) balances; payables and revenue carry credit (negative) ones.
 * - processor:balance      money sitting at the processor in our name (Stripe balance)
 * - payable:talent:{id}    owed to a talent, held until the job is done and the window passes
 * - payable:trip           owed to the travel partner for flights and hotels
 * - receivable:talent:{id} a talent owes us (refund after payout they couldn't cover)
 * - dispute:held           taken by the card network while a chargeback is open
 * - revenue:{service_fee|subscriptions|featured}
 * - expense:{processor_fees|payout_fees|dispute_fees|dispute_losses}
 */
export type Account = string;

export interface Line { account: Account; amountCents: Cents }
export interface Entry {
  id: string; at: string; memo: string;
  /** What this entry is about: a payment, a payout, a dispute. */
  ref: { kind: 'payment' | 'payout' | 'dispute'; id: string };
  provider: string; providerRef: string | null; livemode: boolean;
  lines: Line[];
}

export class LedgerError extends Error {}

export function checkEntry(lines: Line[]): void {
  if (!lines.length) throw new LedgerError('an entry needs lines');
  let sum = 0;
  for (const l of lines) {
    if (!Number.isSafeInteger(l.amountCents)) throw new LedgerError(`${l.account}: amounts are whole cents, got ${l.amountCents}`);
    sum += l.amountCents;
  }
  if (sum !== 0) throw new LedgerError(`entry does not balance: off by ${sum} cents`);
}

export class Ledger {
  readonly entries: Entry[] = [];
  constructor(private readonly livemode: boolean) {}

  post(e: Omit<Entry, 'lines' | 'livemode'> & { lines: Line[] }): Entry {
    const lines = e.lines.filter((l) => l.amountCents !== 0);
    checkEntry(lines);
    const entry: Entry = { ...e, lines, livemode: this.livemode };
    this.entries.push(entry);
    return entry;
  }

  balance(account: Account): Cents {
    let b = 0;
    for (const e of this.entries) for (const l of e.lines) if (l.account === account) b += l.amountCents;
    return b;
  }

  /** Every account with its balance; accounts that start with `prefix` when given. */
  balances(prefix = ''): Record<Account, Cents> {
    const out: Record<string, Cents> = {};
    for (const e of this.entries) for (const l of e.lines) if (l.account.startsWith(prefix)) out[l.account] = (out[l.account] ?? 0) + l.amountCents;
    return out;
  }

  /** The whole ledger sums to zero, always. */
  total(): Cents { return this.entries.reduce((a, e) => a + e.lines.reduce((b, l) => b + l.amountCents, 0), 0); }
}
