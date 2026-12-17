/**
 * HTTP interceptor that routes the app's API calls to the in-browser mock
 * store. Registered only in the demo build (see main.ts + environment.demo);
 * the real build never installs it and talks to the API on :3000 as before.
 * The mock store is loaded lazily so its seed data stays out of the main
 * bundle (and is never fetched at all in the real build).
 */
import {
  HttpErrorResponse, HttpResponse, type HttpInterceptorFn,
} from '@angular/common/http';
import { delay, from, of, switchMap, throwError } from 'rxjs';

export const demoInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.includes('/api/')) return next(req);
  return from(import('./mock-store')).pipe(
    switchMap(({ demoStore, DemoHttpError }) => {
      try {
        const { status, body } = demoStore.handle(
          req.method, req.url, req.body, req.headers.get('Authorization'));
        // A touch of latency so loading states behave like the real thing.
        return of(new HttpResponse({ status, body })).pipe(delay(160));
      } catch (e) {
        if (e instanceof DemoHttpError) {
          return throwError(() => new HttpErrorResponse({
            status: e.status, error: e.body, url: req.url,
          }));
        }
        return throwError(() => e);
      }
    }),
  );
};
