import Stripe from 'stripe';

/**
 * Payment layer.
 *
 * Default: simulated checkout — no keys, no charges, safe for demos/CI.
 *
 * Stripe (test mode only): set PAYMENT_PROVIDER=stripe plus
 * STRIPE_SECRET_KEY=sk_test_... and STRIPE_WEBHOOK_SECRET=whsec_...
 * Booking then holds the seat as `pending_payment`, redirects the user to a
 * Stripe Checkout Session, and only the signed webhook
 * (POST /api/payments/stripe/webhook) confirms or releases the reservation.
 * Live keys (sk_live_...) are refused on purpose — this feature is test-mode
 * only. Never commit keys; they belong in a local .env / shell environment.
 */

export type PaymentProvider = 'simulated' | 'stripe';

/** Minimal structural type so tests can inject a fake Stripe client
 *  (no network, no real keys) while production uses the real SDK. */
export interface StripeLike {
  checkout: {
    sessions: {
      create(params: Record<string, unknown>): Promise<{ id: string; url: string | null }>;
    };
  };
  webhooks: {
    constructEvent(payload: string | Buffer, signature: string, secret: string): StripeEvent;
  };
}

export interface StripeEvent {
  id: string;
  type: string;
  data: { object: any };
}

export interface PaymentConfig {
  provider: PaymentProvider;
  stripeSecretKey?: string;
  stripeWebhookSecret?: string;
  appBaseUrl: string;
  currency: string;
  /** Injected client (tests). When absent, built lazily from the secret key. */
  stripeClient?: StripeLike;
}

export type PaymentConfigOverrides = Partial<PaymentConfig>;

/**
 * Resolve + validate payment config from the environment (overrides win,
 * which is how tests inject a fake client). Throws with a clear message when
 * Stripe is selected but misconfigured — failing at startup beats holding
 * seats for a checkout that can never complete.
 */
export function resolvePaymentConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: PaymentConfigOverrides = {},
): PaymentConfig {
  const provider = (overrides.provider ?? env.PAYMENT_PROVIDER ?? 'simulated') as PaymentProvider;
  if (provider !== 'simulated' && provider !== 'stripe') {
    throw new Error(`PAYMENT_PROVIDER must be "simulated" or "stripe", got "${provider}"`);
  }
  const config: PaymentConfig = {
    provider,
    stripeSecretKey: overrides.stripeSecretKey ?? env.STRIPE_SECRET_KEY,
    stripeWebhookSecret: overrides.stripeWebhookSecret ?? env.STRIPE_WEBHOOK_SECRET,
    appBaseUrl: (overrides.appBaseUrl ?? env.APP_BASE_URL ?? 'http://localhost:4200').replace(/\/+$/, ''),
    currency: (overrides.currency ?? env.STRIPE_CURRENCY ?? 'eur').toLowerCase(),
    stripeClient: overrides.stripeClient,
  };
  if (provider === 'stripe') {
    if (!config.stripeClient) {
      if (!config.stripeSecretKey) {
        throw new Error(
          'PAYMENT_PROVIDER=stripe but STRIPE_SECRET_KEY is not set. ' +
          'Set a test-mode key (sk_test_...) from the Stripe dashboard, or use PAYMENT_PROVIDER=simulated.');
      }
      if (!config.stripeSecretKey.startsWith('sk_test_')) {
        throw new Error(
          'STRIPE_SECRET_KEY must be a test-mode key (sk_test_...). ' +
          'Live keys are refused: Stripe support here is test-mode only.');
      }
    }
    if (!config.stripeWebhookSecret) {
      console.warn(
        '[payments] PAYMENT_PROVIDER=stripe but STRIPE_WEBHOOK_SECRET is not set — ' +
        'checkout sessions can be created, but webhook confirmation will fail until it is set ' +
        '(run: stripe listen --forward-to localhost:3000/api/payments/stripe/webhook).');
    }
  }
  return config;
}

let cachedClient: StripeLike | null = null;
let cachedKey: string | undefined;

export function getStripeClient(config: PaymentConfig): StripeLike {
  if (config.stripeClient) return config.stripeClient;
  if (!config.stripeSecretKey) throw new Error('STRIPE_SECRET_KEY is not set');
  if (!cachedClient || cachedKey !== config.stripeSecretKey) {
    cachedClient = new Stripe(config.stripeSecretKey) as unknown as StripeLike;
    cachedKey = config.stripeSecretKey;
  }
  return cachedClient;
}

export interface PaymentIntent {
  id: string;
  status: 'simulated_paid' | 'requires_payment';
  amountCents: number;
  provider: string;
}

/** Simulated intent (demo/CI). Real Stripe payment goes through Checkout
 *  Sessions created during booking — see createCheckoutSession. */
export async function createPaymentIntent(
  amountCents: number,
  config: PaymentConfig = resolvePaymentConfig(),
): Promise<PaymentIntent> {
  if (config.provider === 'stripe') {
    throw new Error(
      'Stripe payments are created as Checkout Sessions during booking ' +
      '(POST /api/reservations returns payment.checkoutUrl); there is no standalone intent endpoint.');
  }
  return {
    id: `sim_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    status: 'simulated_paid',
    amountCents,
    provider: 'simulated',
  };
}

/** Checkout Session lifetime: 30 minutes (Stripe's minimum). The seat
 *  hold's expires_at is aligned to this so lazy expiry/sweeping and the
 *  checkout.session.expired webhook agree on the deadline. */
export const STRIPE_CHECKOUT_TTL_SECONDS = 30 * 60;

export interface CheckoutSessionResult {
  id: string;
  checkoutUrl: string;
  /** Session expiry (ISO) — store as the reservation's expires_at. */
  expiresAt: string;
}

/**
 * Create a Stripe Checkout Session for one held reservation. The seat is
 * already held (`pending_payment`) by the caller; if this throws, the caller
 * must release the seat so no hold is left without a checkout.
 * Sessions expire after 30 minutes (Stripe minimum); the
 * checkout.session.expired webhook then frees the seat.
 */
export async function createCheckoutSession(
  config: PaymentConfig,
  args: {
    reservationId: string;
    userId: string;
    seatId: string;
    eventTitle: string;
    amountCents: number;
  },
): Promise<CheckoutSessionResult> {
  const metadata = {
    reservation_id: args.reservationId,
    user_id: args.userId,
    seat_id: args.seatId,
  };
  const expiresAtSeconds = Math.floor(Date.now() / 1000) + STRIPE_CHECKOUT_TTL_SECONDS;
  const session = await getStripeClient(config).checkout.sessions.create({
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: {
        currency: config.currency,
        unit_amount: args.amountCents,
        product_data: { name: args.eventTitle },
      },
    }],
    metadata,
    payment_intent_data: { metadata },
    success_url: `${config.appBaseUrl}/my-bookings?payment=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${config.appBaseUrl}/my-bookings?payment=cancelled`,
    expires_at: expiresAtSeconds,
  });
  if (!session.url) throw new Error('Stripe Checkout Session was created without a URL');
  return {
    id: session.id, checkoutUrl: session.url,
    expiresAt: new Date(expiresAtSeconds * 1000).toISOString(),
  };
}

/** Verify a webhook signature against the RAW request body. Throws on any
 *  mismatch — callers turn that into a 400 with no state change. */
export function verifyStripeWebhook(
  config: PaymentConfig,
  rawBody: Buffer,
  signature: string,
): StripeEvent {
  if (!config.stripeWebhookSecret) {
    throw new Error('STRIPE_WEBHOOK_SECRET is not set; cannot verify Stripe webhooks');
  }
  return getStripeClient(config).webhooks.constructEvent(
    rawBody, signature, config.stripeWebhookSecret);
}
