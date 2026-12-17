/**
 * Payment abstraction.
 *
 * Default: simulated checkout — no keys, no charges, safe for demos/CI.
 * TODO (production): set PAYMENT_PROVIDER=stripe and STRIPE_SECRET_KEY (test mode
 * first: sk_test_...) and implement createPaymentIntent with the Stripe SDK,
 * confirming via webhook before marking a reservation paid. Never commit keys.
 */
export interface PaymentIntent { id: string; status: 'simulated_paid' | 'requires_payment'; amountCents: number; provider: string }

export async function createPaymentIntent(amountCents: number): Promise<PaymentIntent> {
  const provider = process.env.PAYMENT_PROVIDER || 'simulated';
  if (provider === 'stripe') {
    // Intentionally not implemented without keys — fail loudly rather than fake a charge.
    throw new Error('Stripe provider not configured: set STRIPE_SECRET_KEY and implement createPaymentIntent (see payments.ts TODO)');
  }
  return {
    id: `sim_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    status: 'simulated_paid',
    amountCents,
    provider: 'simulated',
  };
}
