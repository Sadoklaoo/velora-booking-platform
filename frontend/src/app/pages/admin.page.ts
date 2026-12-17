import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../services/api.service';
import { ToastService } from '../services/toast.service';
import { errMsg } from './shared';

@Component({
  selector: 'app-admin', standalone: true, imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <section class="container page-head">
      <span class="eyebrow">Admin</span>
      <h1 class="page-title">Create an event</h1>
      <p class="page-sub">Venue, event and seat map in one step — it goes on sale immediately.</p>
    </section>

    <section class="container admin-layout">
      @if (api.user()?.role !== 'admin') {
        <div class="alert alert-error">
          <span>An admin account is required. <a routerLink="/login" style="font-weight:650">Log in</a>
          with the demo admin to try this page.</span>
        </div>
      }
      @if (createdId()) {
        <div class="alert alert-success">
          <span>{{ message() }}
            <a [routerLink]="['/events', createdId()]" style="font-weight:650">View the seat map</a>
          </span>
        </div>
      } @else if (message()) {
        <div class="alert alert-error"><span>{{ message() }}</span></div>
      }

      <div class="panel admin-card">
        <form (ngSubmit)="submit()" class="form" #f="ngForm">
          <p class="form-section">Venue</p>
          <div class="form-grid">
            <div class="field">
              <label for="venueName">Venue name</label>
              <input id="venueName" [(ngModel)]="venueName" name="venueName" required
                     placeholder="Danube Concert Hall">
            </div>
            <div class="field">
              <label for="city">City</label>
              <input id="city" [(ngModel)]="city" name="city" required placeholder="Budapest">
            </div>
          </div>

          <p class="form-section">Event</p>
          <div class="form-grid">
            <div class="field span-2">
              <label for="title">Event title</label>
              <input id="title" [(ngModel)]="title" name="title" required
                     placeholder="Budapest Jazz Evening">
            </div>
            <div class="field span-2">
              <label for="description">Description</label>
              <textarea id="description" [(ngModel)]="description" name="description"
                        placeholder="What should guests expect?"></textarea>
            </div>
            <div class="field">
              <label for="startsAt">Starts at</label>
              <input id="startsAt" [(ngModel)]="startsAt" name="startsAt"
                     type="datetime-local" required>
            </div>
            <div class="field">
              <label for="price">Ticket price (€)</label>
              <input id="price" [(ngModel)]="priceEuros" name="priceEuros"
                     type="number" min="0" step="0.5">
              <span class="field-hint">0 for a free event.</span>
            </div>
          </div>

          <p class="form-section">Seat map</p>
          <div class="form-grid">
            <div class="field">
              <label for="rows">Rows</label>
              <input id="rows" [(ngModel)]="rows" name="rows" type="number" min="1" max="26">
            </div>
            <div class="field">
              <label for="seatsPerRow">Seats per row</label>
              <input id="seatsPerRow" [(ngModel)]="seatsPerRow" name="seatsPerRow"
                     type="number" min="1" max="50">
            </div>
          </div>
          <p class="seat-preview-note" style="margin:0">
            This creates {{ rows * seatsPerRow }} seats (rows A–{{ lastRow() }}),
            bookable the moment you publish.
          </p>

          <button class="btn btn-primary btn-block" type="submit"
                  [disabled]="submitting() || f.invalid || api.user()?.role !== 'admin'">
            @if (submitting()) { <span class="spinner"></span> Publishing… }
            @else { Publish event }
          </button>
        </form>
      </div>
    </section>`,
})
export class AdminPage {
  api = inject(ApiService);
  private toast = inject(ToastService);
  venueName = ''; city = 'Budapest'; title = ''; description = '';
  startsAt = ''; priceEuros = 0; rows = 5; seatsPerRow = 10;
  message = signal('');
  createdId = signal<string | null>(null);
  submitting = signal(false);

  lastRow(): string {
    return String.fromCharCode(64 + Math.min(Math.max(this.rows || 1, 1), 26));
  }

  async submit() {
    if (this.submitting()) return;
    this.submitting.set(true);
    this.message.set('');
    this.createdId.set(null);
    try {
      const venue: any = await this.api.createVenue({ name: this.venueName, city: this.city });
      const startsAt = new Date(this.startsAt).toISOString();
      const { event } = await this.api.createEvent({
        venueId: venue.venue.id, title: this.title, description: this.description,
        startsAt, priceCents: Math.round(this.priceEuros * 100),
      });
      await this.api.createSlot(event.id, { startsAt, rows: this.rows, seatsPerRow: this.seatsPerRow });
      this.createdId.set(event.id);
      this.message.set(`"${event.title}" is live with ${this.rows * this.seatsPerRow} seats.`);
      this.toast.success(`Event "${event.title}" published.`);
    } catch (e) {
      this.message.set(errMsg(e));
    } finally {
      this.submitting.set(false);
    }
  }
}
