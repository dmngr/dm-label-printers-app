import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

import { AuthService } from '../services/auth.service';
import { CUSTOMER_API_BASE } from '../services/auth.interceptor';
import { makeOfficeRequest, restoreOfficeRequest, validOfficeSession, officeKeys, signOfficeRequest } from '../shared/office-browser';

@Component({
  selector: 'app-office-browser',
  standalone: true,
  template: `
    <main>
      <h1>Office browser access</h1>
      @if (auth.isOffice() && verified()) {
        <p data-office-status="approved">DM-SOFT is connected to Crats Aristotelous (193624).</p>
        <button type="button" (click)="operate('preview')" [disabled]="busy()">Check KDS 2</button>
        <button type="button" (click)="operate('connect')" [disabled]="busy()">Connect KDS 2</button>
        <button type="button" (click)="operate('test-status')" [disabled]="busy()">Check test receipt</button>
        <button type="button" (click)="operate('test-print')" [disabled]="busy()">Print one OCOM test (55 × 25 mm)</button>
        @if (result()) {
          <output data-office-result>{{ result() }}</output>
        }
      } @else if (auth.isAuthenticated() && !auth.isOffice()) {
        <p role="status">This browser profile already has an account. Open the dedicated office profile to request access.</p>
      } @else if (request()) {
        <p>Approve this DM-SOFT request in DM Panel for Crats Aristotelous (193624) within five minutes.</p>
        <output data-office-request>{{ request() }}</output>
        <output data-office-fingerprint>{{ fingerprint() }}</output>
        <button type="button" (click)="check()" [disabled]="busy()">Check approval</button>
      }
      @if (message()) {
        <p role="status">{{ message() }}</p>
      }
    </main>
  `,
  styles: [
    'main { max-width: 38rem; margin: 3rem auto; padding: 1.5rem; } output { display: block; overflow-wrap: anywhere; margin: 1rem 0; }',
  ],
})
export class OfficeBrowserPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly pendingKey = 'dmLabelPrinterApp.officePending';
  readonly verified = signal(false);
  readonly auth = inject(AuthService);
  readonly request = signal('');
  readonly fingerprint = signal('');
  readonly result = signal('');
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
      const signed = await signOfficeRequest(await officeKeys(), this.pending.publicRequest);
      this.fingerprint.set(signed.fingerprint);
      this.request.set(JSON.stringify(signed.proof));
    } catch {
      this.message.set('Secure browser storage or cryptography is unavailable.');
    }
  }

  async operate(action: 'preview' | 'connect' | 'test-status' | 'test-print') {
    if (!this.auth.isOffice() || !this.verified() || this.busy()) return;
    this.busy.set(true);
    this.result.set('');
    const call = async (op: string, method = 'GET', body?: string) => {
      const response = await fetch(CUSTOMER_API_BASE + '/api/v1/me/office-session/' + op, {
        method,
        headers: { Authorization: 'Bearer ' + this.auth.token(), ...(body && { 'Content-Type': 'application/json' }) },
        body,
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401) {
        this.auth.clearOffice();
        this.verified.set(false);
      }
      const result = await response.json();
      if (!response.ok) throw Error(typeof result.error === 'string' ? result.error : 'Office request failed');
      return result;
    };
    try {
      let result;
      if (action === 'connect') {
        const preview = await call('preview');
        result = preview.status === 'available' ? await call(action, 'POST', JSON.stringify({ generation: preview.generation })) : preview;
      } else if (action === 'test-print') {
        const receipt = await call('test-status');
        result = receipt.status === 'unsent' ? await call(action, 'POST') : receipt;
      } else result = await call(action);
      this.result.set(JSON.stringify(result));
    } catch (e) {
      this.result.set(JSON.stringify({ status: 'unknown', error: e instanceof Error ? e.message : 'Check status' }));
    } finally {
      this.busy.set(false);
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
      const session = { bearer, expires: reply.expires, store: reply.store };
      if (reply.group !== 'crats' || reply.store !== '193624' || !validOfficeSession(session)) throw Error('Invalid approval');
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
