import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService, type EventItem } from '../services/api.service';
import { dayOfMonth, errMsg, formatPrice, monthShort, timeShort, weekdayShort } from './shared';

interface EventCard extends EventItem {
  available: number | null;
  total: number | null;
}

@Component({
  selector: 'app-events', standalone: true, imports: [CommonModule, RouterLink],
  template: `
    <section class="hero container">
      <span class="eyebrow">Budapest · Live now</span>
      <h1>An evening worth <em>dressing up</em> for.</h1>
      <p>
        Concerts, talks and late-night sessions — with seat maps that update
        in real time. When a seat goes, it goes for everyone, instantly.
      </p>
      <div class="hero-stats">
        <div class="hero-stat"><b>{{ events().length || '—' }}</b><span>Upcoming events</span></div>
        <div class="hero-stat"><b>{{ totalAvailable() ?? '—' }}</b><span>Seats available</span></div>
        <div class="hero-stat">
          <b><span class="live-dot"></span>Live</b><span>Real-time availability</span>
        </div>
      </div>
    </section>

    <section class="container">
      <div class="section-head">
        <h2>Upcoming events</h2>
        <span class="muted">Prices include booking fee</span>
      </div>

      @if (error()) {
        <div class="alert alert-error">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 8v5M12 16.5v.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          <span>{{ error() }}</span>
        </div>
      }

      @if (loading()) {
        <div class="event-grid">
          @for (i of [1, 2, 3]; track i) { <div class="skeleton"></div> }
        </div>
      } @else {
        <div class="event-grid">
          @for (e of events(); track e.id) {
            <a class="event-card" [routerLink]="['/events', e.id]">
              <div class="event-card-top">
                <div class="date-block">
                  <span class="day">{{ day(e.starts_at) }}</span>
                  <span class="month">{{ month(e.starts_at) }} · {{ weekday(e.starts_at) }}</span>
                </div>
                <span class="price-chip" [class.free]="!e.price_cents">{{ price(e.price_cents) }}</span>
              </div>
              <h3>{{ e.title }}</h3>
              <p class="desc">{{ e.description }}</p>
              <div class="meta-row">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="10" r="2.6" stroke="currentColor" stroke-width="1.7"/></svg>
                {{ e.venue_name }} · {{ e.venue_city }}
              </div>
              <div class="meta-row">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7"/><path d="M12 7v5l3.2 2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
                Doors {{ time(e.starts_at) }}
              </div>
              @if (e.available !== null && e.total) {
                <div class="availability">
                  <div class="availability-label">
                    <span><span class="live-dot"></span>Live availability</span>
                    <b>{{ e.available }} of {{ e.total }} seats left</b>
                  </div>
                  <div class="availability-bar">
                    <i [style.width.%]="(e.available / e.total) * 100"></i>
                  </div>
                </div>
              }
              <div class="event-card-cta">
                <span>Choose your seats</span>
                <span class="arrow">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M4 12h15m-6-6 6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </span>
              </div>
            </a>
          } @empty {
            @if (!error()) {
              <div class="empty-state">
                <h3>Nothing on the calendar yet</h3>
                <p>Seed the API or sign in as admin to create the first event.</p>
                <a class="btn btn-outline" routerLink="/login">Sign in as admin</a>
              </div>
            }
          }
        </div>
      }
    </section>`,
})
export class EventsPage implements OnInit {
  private api = inject(ApiService);
  events = signal<EventCard[]>([]);
  error = signal('');
  loading = signal(true);

  totalAvailable = computed(() => {
    const known = this.events().filter((e) => e.available !== null);
    return known.length ? known.reduce((sum, e) => sum + (e.available ?? 0), 0) : null;
  });

  day = dayOfMonth; month = monthShort; weekday = weekdayShort;
  time = timeShort; price = formatPrice;

  async ngOnInit() {
    try {
      const { events } = await this.api.events();
      // Availability lives on slots — fetch per event, degrade gracefully.
      const cards = await Promise.all(events.map(async (e): Promise<EventCard> => {
        try {
          const { slots } = await this.api.event(e.id);
          return {
            ...e,
            available: slots.reduce((s, x) => s + x.available_count, 0),
            total: slots.reduce((s, x) => s + x.seat_count, 0),
          };
        } catch {
          return { ...e, available: null, total: null };
        }
      }));
      this.events.set(cards);
    } catch (e) {
      this.error.set(`Could not load events (${errMsg(e)}). Is the API running on :3000?`);
    } finally {
      this.loading.set(false);
    }
  }
}
