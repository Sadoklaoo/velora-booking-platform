import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService, type Reservation } from '../services/api.service';
import { ToastService } from '../services/toast.service';
import { errMsg, formatCountdown, secondsUntil } from './shared';

@Component({
  selector: 'app-my-bookings', standalone: true, imports: [CommonModule, RouterLink],
  template: `
    <section class="container page-head">
      <span class="eyebrow">Your tickets</span>
      <h1 class="page-title">My bookings</h1>
      <p class="page-sub">Every confirmed seat, in one place. Cancel any time before the show.</p>
    </section>

    <section class="container">
      @if (error()) {
        <div class="alert alert-error"><span>{{ error() }}</span></div>
      }
      @if (loading()) {
        <div class="ticket-list">
          @for (i of [1, 2]; track i) { <div class="skeleton" style="min-height:170px"></div> }
        </div>
      } @else {
        <div class="ticket-list">
          @for (b of bookings(); track b.id) {
            <article class="ticket">
              <div class="ticket-main">
                <div class="ticket-badges">
                  <span class="badge" [class.badge-confirmed]="b.status === 'confirmed'"
                        [class.badge-pending]="b.status === 'pending_payment'"
                        [class.badge-cancelled]="b.status === 'cancelled'">{{ statusLabel(b) }}</span>
                  <span class="badge badge-payment">Payment · {{ paymentLabel(b.payment_status) }}</span>
                </div>
                <h3>{{ b.event_title }}</h3>
                <div class="meta-row">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="10" r="2.6" stroke="currentColor" stroke-width="1.7"/></svg>
                  {{ b.venue_name }}
                </div>
                <div class="meta-row">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
                  {{ b.starts_at | date:'EEEE d MMMM yyyy · HH:mm' }}
                </div>
                @if (b.status === 'pending_payment' && b.payment_status === 'simulated_pending') {
                  <div class="meta-row hold-line">
                    <span>Seat held for you — confirm payment before the countdown ends
                    or the seat goes back on sale.</span>
                    @if (b.expires_at) {
                      <span class="hold-countdown" [class.urgent]="secondsLeft(b) <= 30">{{ countdown(b) }}</span>
                    }
                  </div>
                } @else if (b.status === 'pending_payment') {
                  <div class="meta-row hold-line">
                    <span>Seat held — complete checkout to confirm. Unpaid holds are
                    released automatically when the checkout session expires.</span>
                    @if (b.expires_at) {
                      <span class="hold-countdown" [class.urgent]="secondsLeft(b) <= 30">{{ countdown(b) }}</span>
                    }
                  </div>
                }
                @if (b.amount_cents) {
                  <div class="meta-row">{{ amountLabel(b) }}</div>
                }
                @if (b.status === 'confirmed' || b.status === 'pending_payment') {
                  <div class="ticket-actions">
                    @if (b.status === 'pending_payment' && b.payment_status === 'simulated_pending') {
                      <button class="btn btn-primary" [disabled]="busy() === b.id"
                              (click)="confirmHold(b)">
                        @if (busy() === b.id) { <span class="spinner"></span> Confirming… }
                        @else { Confirm payment (simulated) }
                      </button>
                    }
                    <button class="btn btn-danger-ghost" [disabled]="busy() === b.id"
                            (click)="cancel(b)">
                      @if (busy() === b.id) { <span class="spinner"></span> Working… }
                      @else if (b.status === 'pending_payment') { Release hold }
                      @else { Cancel booking }
                    </button>
                  </div>
                }
              </div>
              <div class="ticket-stub">
                <span class="stub-label">Seat</span>
                <span class="stub-seat">{{ b.seat_label }}</span>
                <span class="stub-label">Velora</span>
              </div>
            </article>
          } @empty {
            @if (!error()) {
              <div class="empty-state">
                <h3>No bookings yet</h3>
                <p>Your confirmed seats will appear here as tickets.</p>
                <a class="btn btn-primary" routerLink="/">Browse events</a>
              </div>
            }
          }
        </div>
      }
    </section>`,
})
export class MyBookingsPage implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  bookings = signal<Reservation[]>([]);
  error = signal('');
  loading = signal(true);
  busy = signal<string | null>(null);
  nowMs = signal(Date.now());
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private expiryNotified = new Set<string>();

  statusLabel(b: Reservation): string {
    if (b.status === 'pending_payment') {
      return b.payment_status === 'simulated_pending' ? 'Held · pending payment' : 'Pending payment';
    }
    return this.paymentLabel(b.status);
  }

  countdown(b: Reservation): string {
    return b.expires_at ? formatCountdown(b.expires_at, this.nowMs()) : '';
  }
  secondsLeft(b: Reservation): number {
    return b.expires_at ? secondsUntil(b.expires_at, this.nowMs()) : 0;
  }

  paymentLabel(status: string): string {
    const labels: Record<string, string> = {
      paid: 'Paid',
      requires_payment: 'Awaiting payment',
      simulated_pending: 'Awaiting simulated payment',
      simulated_paid: 'Simulated (paid)',
      cancelled: 'Cancelled',
      free: 'Free',
      expired: 'Expired',
      failed: 'Failed',
    };
    return labels[status]
      ?? status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  amountLabel(b: Reservation): string {
    const currency = (b.currency || 'eur').toUpperCase();
    return `${currency} ${((b.amount_cents ?? 0) / 100).toFixed(2)}`;
  }

  async ngOnInit() {
    // Return from Stripe Checkout: ?payment=success | ?payment=cancelled.
    // Confirmation itself comes from the webhook, so a just-paid booking may
    // still show "Pending payment" for a few seconds — say so honestly.
    const payment = this.route.snapshot.queryParamMap.get('payment');
    if (payment === 'success') {
      this.toast.success('Payment received — your booking confirms as soon as Stripe notifies us (usually seconds). Refresh if it still shows pending.');
    } else if (payment === 'cancelled') {
      this.toast.info('Checkout cancelled — the seat hold will be released when the session expires, or cancel it below.');
    }
    await this.load();
    this.tickTimer = setInterval(() => {
      const pending = this.bookings().filter(
        (b) => b.status === 'pending_payment' && b.expires_at);
      if (!pending.length) return;
      this.nowMs.set(Date.now());
      for (const b of pending) {
        if (this.secondsLeft(b) <= 0 && !this.expiryNotified.has(b.id)) {
          this.expiryNotified.add(b.id);
          this.toast.error(`Hold on seat ${b.seat_label} expired — the seat has been released.`);
          void this.load(); // server lazy-expires; row flips to cancelled/expired
        }
      }
    }, 1000);
  }

  ngOnDestroy() {
    if (this.tickTimer) clearInterval(this.tickTimer);
  }

  async load() {
    try {
      this.bookings.set((await this.api.myBookings()).reservations);
    } catch (e) {
      this.error.set(errMsg(e));
    } finally {
      this.loading.set(false);
    }
  }

  async confirmHold(b: Reservation) {
    this.busy.set(b.id);
    try {
      await this.api.confirmReservation(b.id);
      this.toast.success(`Seat ${b.seat_label} confirmed — enjoy the show.`);
      await this.load();
    } catch (e: any) {
      if (e?.status === 410) {
        this.toast.error(`Hold on seat ${b.seat_label} expired — the seat has been released.`);
        await this.load();
      } else {
        this.toast.error(errMsg(e));
      }
    } finally {
      this.busy.set(null);
    }
  }

  async cancel(b: Reservation) {
    this.busy.set(b.id);
    try {
      await this.api.cancel(b.id);
      this.toast.success(b.status === 'pending_payment'
        ? `Hold on seat ${b.seat_label} released — the seat is back on sale.`
        : `Booking for seat ${b.seat_label} cancelled — the seat is back on sale.`);
      await this.load();
    } catch (e) {
      this.toast.error(errMsg(e));
      await this.load();
    } finally {
      this.busy.set(null);
    }
  }
}
