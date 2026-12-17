import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../services/api.service';
import { ToastService } from '../services/toast.service';
import { errMsg } from './shared';
import { environment } from '../../environments/environment';

@Component({
  selector: 'app-auth', standalone: true, imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <section class="container auth-wrap">
      <div class="auth-card">
        <span class="brand-mark">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 4.5 12 20 20 4.5" stroke="currentColor" stroke-width="2.2"
                  stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </span>
        <h1>{{ mode === 'login' ? 'Welcome back' : 'Join Velora' }}</h1>
        <p class="auth-sub">
          {{ mode === 'login'
            ? 'Log in to book seats and manage your tickets.'
            : 'Create an account to book seats in seconds.' }}
        </p>

        @if (error()) {
          <div class="alert alert-error"><span>{{ error() }}</span></div>
        }

        <form (ngSubmit)="submit()" class="form" #f="ngForm">
          @if (mode === 'register') {
            <div class="field">
              <label for="name">Full name</label>
              <input id="name" [(ngModel)]="name" name="name" required
                     autocomplete="name" placeholder="Your name">
            </div>
          }
          <div class="field">
            <label for="email">Email</label>
            <input id="email" [(ngModel)]="email" name="email" type="email" required
                   autocomplete="email" placeholder="you@example.com">
          </div>
          <div class="field">
            <label for="password">Password</label>
            <input id="password" [(ngModel)]="password" name="password" type="password"
                   required minlength="8"
                   [autocomplete]="mode === 'login' ? 'current-password' : 'new-password'"
                   placeholder="••••••••">
            @if (mode === 'register') {
              <span class="field-hint">At least 8 characters.</span>
            }
          </div>
          <button class="btn btn-primary btn-block" type="submit"
                  [disabled]="submitting() || f.invalid">
            @if (submitting()) { <span class="spinner"></span> Please wait… }
            @else { {{ mode === 'login' ? 'Log in' : 'Create account' }} }
          </button>
        </form>

        <p class="auth-switch">
          @if (mode === 'login') {
            New to Velora? <a routerLink="/register">Create an account</a>
          } @else {
            Already have an account? <a routerLink="/login">Log in</a>
          }
        </p>

        <div class="demo-box">
          <p>Demo accounts</p>
          <div class="demo-actions">
            <button class="btn btn-outline" type="button" (click)="fillDemo(false)">
              Fill demo user
            </button>
            <button class="btn btn-outline" type="button" (click)="fillDemo(true)">
              Fill admin
            </button>
          </div>
          @if (demoMode) {
            <p class="demo-note">
              Demo mode: simulated data only, resets on reload. Use the demo
              accounts above — or log in with any email and password.
            </p>
          }
        </div>
      </div>
    </section>`,
})
export class AuthPage {
  demoMode = environment.demo;
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  mode = this.route.snapshot.data['mode'] as 'login' | 'register';
  name = ''; email = ''; password = '';
  error = signal('');
  submitting = signal(false);

  fillDemo(admin: boolean) {
    this.email = admin ? 'admin@example.com' : 'demo@example.com';
    this.password = admin ? 'Admin123!' : 'Demo123!';
    if (this.mode === 'register' && !this.name) this.name = admin ? 'Demo Admin' : 'Demo User';
    this.error.set('');
  }

  async submit() {
    if (this.submitting()) return;
    this.submitting.set(true);
    this.error.set('');
    try {
      const user = this.mode === 'login'
        ? await this.api.login(this.email, this.password)
        : await this.api.register(this.name, this.email, this.password);
      this.toast.success(`Welcome${this.mode === 'login' ? ' back' : ''}, ${user.name.split(' ')[0]}.`);
      await this.router.navigateByUrl('/');
    } catch (e: any) {
      this.error.set(errMsg(e));
      if (e?.status === 429) this.toast.error(errMsg(e));
    } finally {
      this.submitting.set(false);
    }
  }
}
