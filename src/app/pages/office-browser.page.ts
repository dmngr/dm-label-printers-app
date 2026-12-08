import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { AuthService } from '../services/auth.service';
import { CUSTOMER_API_BASE } from '../services/auth.interceptor';
import { makeOfficeRequest, restoreOfficeRequest, validOfficeSession } from '../shared/office-browser';

@Component({
  selector: 'app-office-browser',
  standalone: true,
  imports: [RouterLink],
  template: `
    <main>
      <h1>Office browser access</h1>
      @if (auth.isOffice() && verified()) {
        <p data-office-status="approved">Temporary read access to crats is active.</p>
        <a routerLink="/devices">View devices</a>
      } @else if (auth.isAuthenticated() && !auth.isOffice()) {
        <p role="status">This browser profile already has an account. Open the dedicated office profile to request access.</p>
      } @else if (request()) {
        <p>Approve this browser through the office CLI within five minutes.</p>
        <output data-office-request>{{ request() }}</output>
        <button type="button" (click)="check()" [disabled]="busy()">Check approval</button>
      }
      @if (message()) {
        <p role="status">{{ message() }}</p>
      }
    </main>
  `,
  styles: ['main { max-width: 38rem; margin: 3rem auto; padding: 1.5rem; } output { display: block; overflow-wrap: anywhere; margin: 1rem 0; }'],
})
export class OfficeBrowserPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly pendingKey = 'dmLabelPrinterApp.officePending';
  readonly verified = signal(false);
  readonly auth = inject(AuthService);
  readonly request = signal('');
  readonly busy = signal(false);
  readonly message = signal('');
  private pending?: Awaited<ReturnType<typeof makeOfficeRequest>>;

  async ngOnInit() {
    if (this.auth.isOffice()) {
      await this.check();
      return;
    }
    if (this.auth.isAuthenticated()) return;
    try {
      this.pending = await restoreOfficeRequest(localStorage.getItem(this.pendingKey));
      if (!this.pending) {
        localStorage.removeItem(this.pendingKey);
        if (this.route.snapshot.queryParamMap.get('action') === 'check') {
          this.message.set('No current request in this browser profile.');
          return;
        }
        this.pending = await makeOfficeRequest();
        localStorage.setItem(this.pendingKey, this.pending.bearer);
      }
      this.request.set(this.pending.publicRequest);
    } catch {
      this.message.set('Secure browser storage or cryptography is unavailable.');
    }
  }

  async check() {
    if (this.busy() || (this.auth.isAuthenticated() && !this.auth.isOffice())) return;
    const bearer = this.pending?.bearer ?? (this.auth.isOffice() ? this.auth.token() : null);
    if (!bearer) return;
    this.busy.set(true);
    try {
      const response = await fetch(CUSTOMER_API_BASE + '/api/v1/me/office-session', {
        headers: { Authorization: 'Bearer ' + bearer },
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        if (response.status === 401 && this.auth.isOffice()) this.auth.clearOffice();
        this.message.set(response.status === 401 ? 'Approval is pending or expired.' : 'The service could not verify approval.');
        return;
      }
      const reply = await response.json();
      const session = { bearer, expires: reply.expires };
      if (reply.group !== 'crats' || !validOfficeSession(session)) throw Error('Invalid approval');
      this.auth.setOfficeSession(session);
      localStorage.removeItem(this.pendingKey);
      this.verified.set(true);
      this.pending = undefined;
      this.request.set('');
      this.message.set('');
    } catch {
      this.message.set('Cannot verify office access. Check the service and try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
