import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { AppComponent } from './app/app.component';
import { AdminPage } from './app/pages/admin.page';
import { AuthPage } from './app/pages/auth.page';
import { EventDetailPage } from './app/pages/event-detail.page';
import { EventsPage } from './app/pages/events.page';
import { MyBookingsPage } from './app/pages/my-bookings.page';

bootstrapApplication(AppComponent, {
  providers: [
    provideHttpClient(),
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
