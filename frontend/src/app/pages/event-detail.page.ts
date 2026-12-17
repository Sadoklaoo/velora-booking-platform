import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService, type EventItem, type Seat, type Slot } from '../services/api.service';
import { ToastService } from '../services/toast.service';
import { errMsg, formatCountdown, formatPrice, secondsUntil } from './shared';

interface SeatHold {
  reservationId: string; seatId: string; seatLabel: string;
  expiresAt: string; amountCents: number;
}

@Component({
  selector: 'app-event-detail', standalone: true, imports: [CommonModule, RouterLink],
  template: `
    <section class="container detail-head">
      <a class="back-link" routerLink="/">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M20 12H5m6 6-6-6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        All events
      </a>
      @if (event(); as e) {
        <div style="margin-top:1.6rem"><span class="eyebrow">Choose your seats</span></div>
        <h1 class="page-title">{{ e.title }}</h1>
        <div class="detail-meta">
          <span class="meta-row" style="margin:0">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="10" r="2.6" stroke="currentColor" stroke-width="1.7"/></svg>
            {{ e.venue_name }} · {{ e.venue_city }}
          </span>
          <span class="meta-row" style="margin:0">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
            {{ e.starts_at | date:'EEEE d MMMM yyyy · HH:mm' }}
          </span>
          <span class="meta-row" style="margin:0">
            <span class="live-dot"></span> Live — seats update as others book
          </span>
        </div>
        @if (slots().length > 1) {
          <div class="slot-row">
            @for (s of slots(); track s.id) {
              <button class="slot-pill" [class.active]="s.id === activeSlotId()"
                      (click)="selectSlot(s.id)">
                {{ s.starts_at | date:'EEE d MMM · HH:mm' }}
                <span class="slot-free">· {{ s.available_count }} free</span>
              </button>
            }
          </div>
        }
      }
    </section>

    <section class="container">
      @if (error()) {
        <div class="alert alert-error"><span>{{ error() }}</span></div>
      } @else if (!event() || loadingSeats()) {
        <div class="detail-layout">
          <div class="skeleton" style="min-height:480px"></div>
          <div class="skeleton" style="min-height:340px"></div>
        </div>
      } @else {
        @if (event(); as e) {
        <div class="detail-layout">
          <div class="panel">
            <p class="panel-title">Seat map</p>
            <div class="stage">
              <div class="stage-arc"></div>
              <span>Stage</span>
            </div>
            <div class="seat-scroll">
              <div class="seat-map">
                @for (row of rows(); track row.label) {
                  <div class="seat-row">
                    <span class="row-label">{{ row.label }}</span>
                    @for (seat of row.seats; track seat.id; let i = $index) {
                      <button class="seat"
                              [class.booked]="seat.status === 'booked'"
                              [class.selected]="isSelected(seat)"
                              [class.flash]="flashing().has(seat.id)"
                              [class.aisle]="i === 4 && row.seats.length > 6"
                              [disabled]="seat.status === 'booked' || checkingOut()"
                              [attr.aria-label]="'Seat ' + seat.label + (seat.status === 'booked' ? ' (booked)' : '')"
                              (click)="toggle(seat)">{{ seat.label.slice(1) }}</button>
                    }
                    <span class="row-label">{{ row.label }}</span>
                  </div>
                }
              </div>
            </div>
            <div class="legend">
              <span class="legend-item"><span class="legend-swatch available"></span> Available</span>
              <span class="legend-item"><span class="legend-swatch selected"></span> Your selection</span>
              <span class="legend-item"><span class="legend-swatch booked"></span> Booked / held</span>
              <span class="legend-item"><span class="live-dot"></span> {{ availableCount() }} seats remaining</span>
            </div>
          </div>

          <aside class="panel summary">
            <p class="panel-title">Order summary</p>
            <h2>{{ e.title }}</h2>
            <p class="summary-event">
              {{ e.venue_name }}, {{ e.venue_city }}<br>
              {{ activeSlot()?.starts_at | date:'EEEE d MMMM · HH:mm' }}
            </p>

            @if (selectedSeats().length) {
              <div class="selected-chips">
                @for (seat of selectedSeats(); track seat.id) {
                  <span class="seat-chip">
                    Seat {{ seat.label }}
                    <button (click)="toggle(seat)" [attr.aria-label]="'Remove seat ' + seat.label">×</button>
                  </span>
                }
              </div>
              <div class="summary-line">
                <span>{{ selectedSeats().length }} × ticket</span>
                <span>{{ price(e.price_cents) }} each</span>
              </div>
              <div class="summary-line"><span>Booking fee</span><span>Included</span></div>
            } @else {
              <p class="summary-empty">
                Select one or more seats on the map. Paid seats are held for
                you at checkout while you confirm payment — seats are first
                come, first served.
              </p>
            }

            <div class="summary-total">
              <span>Total</span>
              <span class="amount">{{ price(totalCents()) }}</span>
            </div>

            @if (holds().length) {
              <div class="hold-panel" role="status">
                <p class="hold-title"><span class="live-dot"></span> Held for you — confirm to complete</p>
                @for (hold of holds(); track hold.reservationId) {
                  <div class="hold-row">
                    <span class="hold-seat">Seat {{ hold.seatLabel }} · {{ price(hold.amountCents) }}</span>
                    <span class="hold-countdown" [class.urgent]="secondsLeft(hold) <= 30">{{ countdown(hold) }}</span>
                  </div>
                  <div class="hold-actions">
                    <button class="btn btn-primary" [disabled]="holdBusy() === hold.reservationId"
                            (click)="confirmHold(hold)">
                      @if (holdBusy() === hold.reservationId) { <span class="spinner"></span> Working… }
                      @else { Confirm payment (simulated) }
                    </button>
                    <button class="btn btn-danger-ghost" [disabled]="holdBusy() === hold.reservationId"
                            (click)="releaseHold(hold)">Release hold</button>
                  </div>
                }
                <p class="hold-note">
                  Confirm before the countdown ends or the seat goes back on
                  sale. Each seat is held and confirmed separately.
                </p>
              </div>
            }

            @if (api.user()) {
              <button class="btn btn-primary btn-block"
                      [disabled]="!selectedSeats().length || checkingOut()"
                      (click)="checkout()">
                @if (checkingOut()) { <span class="spinner"></span> Holding seats… }
                @else if (selectedSeats().length && e.price_cents) { Hold seats &amp; continue to payment }
                @else if (selectedSeats().length) { Confirm booking }
                @else { Select seats to continue }
              </button>
            } @else {
              <a class="btn btn-primary btn-block" routerLink="/login">Log in to book</a>
              <p class="summary-note" style="justify-content:center">
                New here? <a routerLink="/register" style="color:var(--accent-bright);font-weight:600">Create an account</a>
              </p>
            }

            <p class="summary-note">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M12 3 5 5.8v5.4c0 4.6 3 7.7 7 9.3 4-1.6 7-4.7 7-9.3V5.8L12 3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m9 11.6 2.2 2.2L15.4 9.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
              <span>Concurrency-safe checkout: if two people grab the same seat,
              exactly one booking succeeds — the other is told instantly.</span>
            </p>
          </aside>
        </div>
        }
      }
    </section>`,
})
export class EventDetailPage implements OnInit, OnDestroy {
  api = inject(ApiService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  event = signal<EventItem | null>(null);
  slots = signal<Slot[]>([]);
  activeSlotId = signal<string | null>(null);
  seats = signal<Seat[]>([]);
  selected = signal<Set<string>>(new Set());
  flashing = signal<Set<string>>(new Set());
  loadingSeats = signal(true);
  checkingOut = signal(false);
  error = signal('');
  /** Simulated seat holds awaiting confirm, each with its own countdown. */
  holds = signal<SeatHold[]>([]);
  holdBusy = signal<string | null>(null);
  nowMs = signal(Date.now());
  private unwatch: (() => void) | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  price = formatPrice;

  activeSlot = computed(() => this.slots().find((s) => s.id === this.activeSlotId()) ?? null);
  availableCount = computed(() => this.seats().filter((s) => s.status === 'available').length);
  selectedSeats = computed(() =>
    this.seats().filter((s) => this.selected().has(s.id) && s.status === 'available'));
  totalCents = computed(() =>
    (this.event()?.price_cents ?? 0) * this.selectedSeats().length);
  rows = computed(() => {
    const byRow = new Map<string, Seat[]>();
    for (const seat of this.seats()) {
      const label = seat.label.replace(/\d+$/, '');
      byRow.set(label, [...(byRow.get(label) ?? []), seat]);
    }
    return [...byRow.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, seats]) => ({ label, seats }));
  });

  async ngOnInit() {
    try {
      const { event, slots } = await this.api.event(this.route.snapshot.paramMap.get('id')!);
      this.event.set(event);
      this.slots.set(slots);
      if (slots.length) await this.selectSlot(slots[0].id);
      else this.loadingSeats.set(false);
    } catch (e) {
      this.error.set(errMsg(e));
      this.loadingSeats.set(false);
    }
  }

  async selectSlot(slotId: string) {
    this.unwatch?.();
    this.activeSlotId.set(slotId);
    this.selected.set(new Set());
    this.loadingSeats.set(true);
    try {
      this.seats.set((await this.api.seats(slotId)).seats);
    } finally {
      this.loadingSeats.set(false);
    }
    this.unwatch = this.api.watchSlot(slotId, (updated) => {
      this.seats.update((list) => list.map((s) => (s.id === updated.id ? updated : s)));
      // Flash the seat so the live update is visible.
      this.flashing.update((set) => new Set(set).add(updated.id));
      setTimeout(() => this.flashing.update((set) => {
        const next = new Set(set); next.delete(updated.id); return next;
      }), 1150);
      const ownHold = this.holds().find((h) => h.seatId === updated.id);
      if (updated.status === 'available' && ownHold && this.holdBusy() !== ownHold.reservationId) {
        this.dropHold(ownHold.reservationId);
        this.toast.error(`Hold on seat ${ownHold.seatLabel} expired — the seat has been released.`);
      }
      if (updated.status === 'booked' && this.selected().has(updated.id) && !this.checkingOut()) {
        this.selected.update((set) => { const n = new Set(set); n.delete(updated.id); return n; });
        this.toast.info(`Seat ${updated.label} was just booked by someone else.`);
      }
    });
  }

  isSelected(seat: Seat) { return this.selected().has(seat.id); }

  toggle(seat: Seat) {
    if (seat.status === 'booked') return;
    this.selected.update((set) => {
      const next = new Set(set);
      if (next.has(seat.id)) next.delete(seat.id); else next.add(seat.id);
      return next;
    });
  }

  async checkout() {
    const seats = this.selectedSeats();
    if (!seats.length || this.checkingOut()) return;
    this.checkingOut.set(true);
    const booked: string[] = [];   // free events: confirmed immediately
    const heldNow: SeatHold[] = []; // paid simulated: hold + countdown
    const lost: string[] = [];
    try {
      // Per-seat booking (unchanged): each seat is claimed atomically on
      // its own, so a multi-seat selection creates one hold per seat, each
      // confirmed/released separately before its own deadline.
      for (const seat of seats) {
        try {
          const res = await this.api.book(seat.id);
          if (res.payment?.checkoutUrl) {
            // Stripe: seat is held pending payment — hand off to Checkout.
            // (Checkout is per-seat; any other selected seats stay available
            // and can be booked after returning from payment.)
            this.toast.info(`Seat ${seat.label} held — redirecting to secure checkout…`);
            window.location.href = res.payment.checkoutUrl;
            return;
          }
          if (res.reservation.status === 'pending_payment' && res.reservation.expires_at) {
            heldNow.push({
              reservationId: res.reservation.id, seatId: seat.id,
              seatLabel: seat.label, expiresAt: res.reservation.expires_at,
              amountCents: res.reservation.amount_cents ?? this.event()?.price_cents ?? 0,
            });
          } else {
            booked.push(seat.label);
          }
        } catch (e: any) {
          if (e?.status === 409) lost.push(seat.label);
          else throw e;
        }
      }
      this.selected.set(new Set());
      if (heldNow.length) {
        this.holds.update((list) => [...list, ...heldNow]);
        this.startTicker();
        const labels = heldNow.map((h) => h.seatLabel).join(', ');
        this.toast.info(
          `Seat${heldNow.length > 1 ? 's' : ''} ${labels} held for ` +
          `${formatCountdown(heldNow[0].expiresAt, Date.now())} — confirm payment to complete your booking.`);
      }
      if (booked.length) {
        this.toast.success(
          `Booked seat${booked.length > 1 ? 's' : ''} ${booked.join(', ')} — see My bookings.`);
      }
      if (lost.length) {
        this.toast.error(
          `Seat${lost.length > 1 ? 's' : ''} ${lost.join(', ')} ${lost.length > 1 ? 'were' : 'was'} just taken by someone else.`);
      }
      await this.refreshSeats();
      if (booked.length && !lost.length && !this.holds().length) {
        await this.router.navigateByUrl('/my-bookings');
      }
    } catch (e) {
      this.toast.error(errMsg(e));
    } finally {
      this.checkingOut.set(false);
    }
  }

  countdown(hold: SeatHold): string { return formatCountdown(hold.expiresAt, this.nowMs()); }
  secondsLeft(hold: SeatHold): number { return secondsUntil(hold.expiresAt, this.nowMs()); }

  private startTicker() {
    if (this.tickTimer) return;
    this.nowMs.set(Date.now());
    this.tickTimer = setInterval(() => {
      this.nowMs.set(Date.now());
      for (const hold of this.holds()) {
        if (this.secondsLeft(hold) <= 0 && this.holdBusy() !== hold.reservationId) {
          this.dropHold(hold.reservationId);
          this.toast.error(`Hold on seat ${hold.seatLabel} expired — the seat has been released.`);
          void this.refreshSeats(); // server lazy-expires + frees the seat
        }
      }
    }, 1000);
  }

  private dropHold(reservationId: string) {
    this.holds.update((list) => list.filter((h) => h.reservationId !== reservationId));
    if (!this.holds().length && this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private async refreshSeats() {
    const slotId = this.activeSlotId();
    if (slotId) this.seats.set((await this.api.seats(slotId)).seats);
  }

  async confirmHold(hold: SeatHold) {
    if (this.holdBusy()) return;
    this.holdBusy.set(hold.reservationId);
    try {
      await this.api.confirmReservation(hold.reservationId);
      this.dropHold(hold.reservationId);
      this.toast.success(`Seat ${hold.seatLabel} confirmed — see My bookings.`);
      await this.refreshSeats();
      if (!this.holds().length) await this.router.navigateByUrl('/my-bookings');
    } catch (e: any) {
      if (e?.status === 410) {
        this.dropHold(hold.reservationId);
        this.toast.error(`Hold on seat ${hold.seatLabel} expired — the seat has been released.`);
        await this.refreshSeats();
      } else {
        this.toast.error(errMsg(e));
      }
    } finally {
      this.holdBusy.set(null);
    }
  }

  async releaseHold(hold: SeatHold) {
    if (this.holdBusy()) return;
    this.holdBusy.set(hold.reservationId);
    try {
      await this.api.cancel(hold.reservationId);
      this.dropHold(hold.reservationId);
      this.toast.info(`Hold on seat ${hold.seatLabel} released — the seat is back on sale.`);
      await this.refreshSeats();
    } catch (e: any) {
      if (e?.status === 404) this.dropHold(hold.reservationId); // already expired/cancelled
      this.toast.error(errMsg(e));
      await this.refreshSeats();
    } finally {
      this.holdBusy.set(null);
    }
  }

  ngOnDestroy() {
    this.unwatch?.();
    if (this.tickTimer) clearInterval(this.tickTimer);
  }
}
