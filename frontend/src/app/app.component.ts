import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ApiService } from './services/api.service';
import { ToastService } from './services/toast.service';
import { environment } from '../environments/environment';

@Component({
  selector: 'app-root', standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    @if (demoMode) {
      <div class="demo-banner" role="note">
        <span>
          <strong>Demo mode</strong> — simulated data, no real bookings or
          payments. Everything runs in your browser and resets on reload.
          Log in with <code>demo&#64;example.com</code> / <code>Demo123!</code>
          (or any email &amp; password).
        </span>
        <a href="https://github.com/sadoklaoo/velora-booking-platform"
           target="_blank" rel="noopener">View source on GitHub</a>
      </div>
    }
    <header class="site-header">
      <div class="container">
        <a routerLink="/" class="brand" aria-label="Velora home">
          <span class="brand-mark">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 4.5 12 20 20 4.5" stroke="currentColor" stroke-width="2.2"
                    stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </span>
          <span>
            <span class="brand-name">Velora</span>
            <span class="brand-tag">Live seat booking</span>
          </span>
        </a>
        <nav class="nav">
          <a class="nav-link" routerLink="/" routerLinkActive="active"
             [routerLinkActiveOptions]="{ exact: true }">Events</a>
          @if (api.user(); as u) {
            <a class="nav-link" routerLink="/my-bookings" routerLinkActive="active">My bookings</a>
            @if (u.role === 'admin') {
              <a class="nav-link" routerLink="/admin" routerLinkActive="active">Admin</a>
            }
            <span class="nav-user">
              <span class="avatar">{{ initials(u.name) }}</span>
              <span class="nav-user-name">{{ u.name }}</span>
              <button class="btn btn-ghost" (click)="logout()">Log out</button>
            </span>
          } @else {
            <a class="nav-link" routerLink="/login" routerLinkActive="active">Log in</a>
            <a class="btn btn-primary" routerLink="/register">Create account</a>
          }
        </nav>
      </div>
    </header>

    <main><router-outlet /></main>

    <footer class="site-footer">
      <div class="container">
        <div>
          <a routerLink="/" class="brand" aria-label="Velora home">
            <span class="brand-mark">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M4 4.5 12 20 20 4.5" stroke="currentColor" stroke-width="2.2"
                      stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </span>
            <span class="brand-name" style="font-size:1.15rem">Velora</span>
          </a>
          <p class="footer-note">
            Real-time event booking with live seat maps and concurrency-safe
            reservations — a seat can never be sold twice, even under load.
          </p>
        </div>
        <div class="footer-stack">
          <span class="stack-chip">Angular</span>
          <span class="stack-chip">Node.js / TypeScript</span>
          <span class="stack-chip">PostgreSQL</span>
          <span class="stack-chip">Socket.io</span>
          <span class="stack-chip">Docker</span>
        </div>
      </div>
    </footer>

    <div class="toast-stack" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast toast-{{ t.kind }}" (click)="toast.dismiss(t.id)">
          @switch (t.kind) {
            @case ('success') {
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="m8.5 12.2 2.4 2.4 4.6-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
            }
            @case ('error') {
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 8v5M12 16.5v.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            }
            @default {
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5M12 7.5v.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            }
          }
          <span>{{ t.message }}</span>
        </div>
      }
    </div>`,
})
export class AppComponent {
  demoMode = environment.demo;
  api = inject(ApiService);
  toast = inject(ToastService);
  private router = inject(Router);

  initials(name: string): string {
    return name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  }
  async logout() {
    await this.api.logout();
    this.toast.info('You have been logged out.');
    await this.router.navigateByUrl('/');
  }
}
