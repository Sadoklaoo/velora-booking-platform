import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService, type EventItem, type EventQuery, type Pagination } from '../services/api.service';
import { environment } from '../../environments/environment';
import { dayOfMonth, errMsg, formatPrice, monthShort, timeShort, weekdayShort } from './shared';

interface EventCard extends EventItem {
  available: number | null;
  total: number | null;
}

@Component({
  selector: 'app-events', standalone: true, imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <section class="hero container">
      <span class="eyebrow">Budapest · Live now</span>
      <h1>An evening worth <em>dressing up</em> for.</h1>
      <p>
        Concerts, talks and late-night sessions — with seat maps that update
        in real time. When a seat goes, it goes for everyone, instantly.
      </p>
      <div class="hero-stats">
        <div class="hero-stat"><b>{{ pagination()?.total ?? '—' }}</b><span>Upcoming events</span></div>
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

      <div class="events-toolbar">
        <label class="toolbar-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.8"/><path d="m20 20-3.8-3.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          <input type="search" [(ngModel)]="query" name="q" (ngModelChange)="onSearch()"
                 placeholder="Search events, venues, cities…" aria-label="Search events">
        </label>
        <select [(ngModel)]="city" name="city" (ngModelChange)="onFilterChange()"
                aria-label="Filter by city">
          <option value="">All cities</option>
          @for (c of cities(); track c) { <option [value]="c">{{ c }}</option> }
        </select>
        <select [(ngModel)]="sort" name="sort" (ngModelChange)="onFilterChange()"
                aria-label="Sort events">
          <option value="starts_at_asc">Soonest first</option>
          <option value="starts_at_desc">Latest first</option>
          <option value="price_asc">Price: low to high</option>
          <option value="price_desc">Price: high to low</option>
        </select>
      </div>

      @if (error()) {
        <div class="alert alert-error">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 8v5M12 16.5v.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          <span>{{ error() }}</span>
        </div>
      }

      @if (waking()) {
        <div class="alert alert-info" role="status">
          <span>Waking up the server… the free-tier API sleeps when idle,
          so the first load can take up to a minute. Hang tight.</span>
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
                @if (query || city) {
                  <h3>No events match your search</h3>
                  <p>Try a different search term or city.</p>
                  <button class="btn btn-outline" type="button" (click)="clearFilters()">Clear filters</button>
                } @else {
                  <h3>Nothing on the calendar yet</h3>
                  <p>Seed the API or sign in as admin to create the first event.</p>
                  <a class="btn btn-outline" routerLink="/login">Sign in as admin</a>
                }
              </div>
            }
          }
        </div>

        @if (pagination(); as pg) {
          @if (pg.totalPages > 1) {
            <nav class="pagination" aria-label="Events pages">
              <button class="btn btn-outline" type="button" [disabled]="!pg.hasPrev || loading()"
                      (click)="goToPage(pg.page - 1)">← Previous</button>
              <span class="pagination-info">Page {{ pg.page }} of {{ pg.totalPages }} · {{ pg.total }} events</span>
              <button class="btn btn-outline" type="button" [disabled]="!pg.hasNext || loading()"
                      (click)="goToPage(pg.page + 1)">Next →</button>
            </nav>
          }
        }
      }
    </section>`,
})
export class EventsPage implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  events = signal<EventCard[]>([]);
  pagination = signal<Pagination | null>(null);
  cities = signal<string[]>([]);
  error = signal('');
  loading = signal(true);
  /** True when a load runs long — Render free tier cold start (~1 min). */
  waking = signal(false);
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;

  query = '';
  city = '';
  sort: NonNullable<EventQuery['sort']> = 'starts_at_asc';
  private page = 1;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private requestSeq = 0;

  totalAvailable = computed(() => {
    const known = this.events().filter((e) => e.available !== null);
    return known.length ? known.reduce((sum, e) => sum + (e.available ?? 0), 0) : null;
  });

  day = dayOfMonth; month = monthShort; weekday = weekdayShort;
  time = timeShort; price = formatPrice;

  async ngOnInit() {
    const params = this.route.snapshot.queryParamMap;
    this.query = params.get('q') ?? '';
    this.city = params.get('city') ?? '';
    const sort = params.get('sort');
    if (sort === 'starts_at_desc' || sort === 'price_asc' || sort === 'price_desc') {
      this.sort = sort;
    }
    this.page = Math.max(1, Number(params.get('page')) || 1);
    // City options come from venues so filtering never shrinks the list.
    this.api.venues()
      .then(({ venues }) => this.cities.set(
        [...new Set(venues.map((v) => v.city))].sort((a, b) => a.localeCompare(b))))
      .catch(() => undefined);
    await this.load();
  }

  ngOnDestroy() {
    if (this.debounce) clearTimeout(this.debounce);
    if (this.wakeTimer) clearTimeout(this.wakeTimer);
  }

  onSearch() {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => { this.page = 1; void this.load(); }, 300);
  }
  onFilterChange() {
    this.page = 1;
    void this.load();
  }
  clearFilters() {
    this.query = ''; this.city = ''; this.page = 1;
    void this.load();
  }
  goToPage(page: number) {
    this.page = page;
    void this.load();
  }

  private syncUrl() {
    void this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: {
        q: this.query || null, city: this.city || null,
        sort: this.sort === 'starts_at_asc' ? null : this.sort,
        page: this.page > 1 ? this.page : null,
      },
    });
  }

  private async load() {
    const seq = ++this.requestSeq;
    this.loading.set(true);
    this.error.set('');
    // Cold-start hint: only against the deployed API, never demo/local.
    if (this.wakeTimer) clearTimeout(this.wakeTimer);
    this.waking.set(false);
    if (!environment.demo && !environment.apiBase.includes('localhost')) {
      this.wakeTimer = setTimeout(() => {
        if (seq === this.requestSeq && this.loading()) this.waking.set(true);
      }, 4000);
    }
    this.syncUrl();
    try {
      const { events, pagination } = await this.api.events({
        q: this.query.trim() || undefined,
        city: this.city || undefined,
        page: this.page, limit: 12, sort: this.sort,
      });
      if (seq !== this.requestSeq) return; // a newer search superseded this one
      this.pagination.set(pagination);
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
      if (seq !== this.requestSeq) return;
      this.events.set(cards);
    } catch (e) {
      if (seq !== this.requestSeq) return;
      this.error.set(`Could not load events (${errMsg(e)}). The API may still be waking up — try again in a moment.`);
      this.events.set([]);
    } finally {
      if (seq === this.requestSeq) {
        this.loading.set(false);
        this.waking.set(false);
        if (this.wakeTimer) clearTimeout(this.wakeTimer);
      }
    }
  }
}
