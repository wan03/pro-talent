// Test money and real money never meet. The server checks this on start and refuses to run if they would.

export type Environment = 'production' | 'preview' | 'development';
export interface MoneyConfig {
  environment: Environment;
  provider: 'fake' | 'stripe';
  /** Stripe secret or restricted key, when provider is stripe. */
  secretKey?: string;
  webhookSecret?: string;
}

export class UnsafeConfig extends Error {}

/** Returns whether money is real (livemode). Throws when the setup mixes test and live. */
export function checkMoneyConfig(c: MoneyConfig): { livemode: boolean } {
  const live = c.environment === 'production';
  if (c.provider === 'fake') {
    if (live) throw new UnsafeConfig('The fake processor cannot run in production.');
    if (c.secretKey) throw new UnsafeConfig('The fake processor was given a processor key; remove it.');
    return { livemode: false };
  }
  const k = c.secretKey ?? '';
  const m = /^(sk|rk)_(live|test)_[A-Za-z0-9]+$/.exec(k);
  if (!m) throw new UnsafeConfig('A Stripe secret or restricted key is required.');
  if (!c.webhookSecret?.startsWith('whsec_')) throw new UnsafeConfig('A Stripe webhook signing secret is required.');
  const keyLive = m[2] === 'live';
  if (live && !keyLive) throw new UnsafeConfig('Production has a test key: real payments would not be taken.');
  if (!live && keyLive) throw new UnsafeConfig(`A live key is set in ${c.environment}: only production may hold one.`);
  return { livemode: keyLive };
}
