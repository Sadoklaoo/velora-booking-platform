import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { environment } from './environments/environment';
import { demoInterceptor } from './app/demo/demo.interceptor';
import { AppComponent } from './app/app.component';
import { AdminPage } from './app/pages/admin.page';
import { AuthPage } from './app/pages/auth.page';
import { EventDetailPage } from './app/pages/event-detail.page';
import { EventsPage } from './app/pages/events.page';
import { MyBookingsPage } from './app/pages/my-bookings.page';

bootstrapApplication(AppComponent, {
  providers: [
    // Demo build only: route API calls to the in-browser mock store.
    // Real build: no interceptor, calls go to the API on :3000 as before.
    provideHttpClient(...(environment.demo ? [withInterceptors([demoInterceptor])] : [])),
    provideRouter([
      { path: '', component: EventsPage },
      { path: 'events/:id', component: EventDetailPage },
      { path: 'login', component: AuthPage, data: { mode: 'login' } },
      { path: 'register', component: AuthPage, data: { mode: 'register' } },
      { path: 'my-bookings', component: MyBookingsPage },
      { path: 'admin', component: AdminPage },
      { path: '**', redirectTo: '' },
    ]),
  ],
}).catch((err) => console.error(err));
