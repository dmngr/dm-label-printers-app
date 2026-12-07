import { ChangeDetectionStrategy, Component, DestroyRef, Input, OnChanges, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, timeout } from 'rxjs';
import { CustomerApiService, GroupHierarchy, PendingInstallation } from '../services/customer-api.service';

@Component({
  selector: 'app-pending-installations',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error()) { <p role="alert">{{ error() }} <button type="button" (click)="reload()">Ανανέωση</button></p> }
    @if (visibleItems().length) {
      <section aria-label="Νέες εγκαταστάσεις">
        <h3>Νέες εγκαταστάσεις</h3>
        @for (pc of visibleItems(); track pc.installationId) {
          <article>
            <div><strong>{{ pc.hostname }}</strong><small>Κατάστημα {{ pc.storeCode }} · {{ pc.serverId }}</small></div>
            @if (pc.status === 'requested') {
              <span role="status">Καταχωρίστηκε · αναμονή συγχρονισμού</span>
            } @else {
              <button type="button" (click)="connect(pc)" [disabled]="!!busy() || loading() || !!error()">
                {{ busy() === pc.installationId ? 'Αποστολή…' : 'Σύνδεση' }}
              </button>
            }
          </article>
        }
      </section>
    }`,
  styles: [`
    article { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; padding:12px 0; border-top:1px solid #e2e8f0 }
    small { display:block; margin-top:4px; color:#475569; overflow-wrap:anywhere }
    button { padding:8px 14px; cursor:pointer }
  `],
})
export class PendingInstallationsComponent implements OnChanges {
  @Input({ required: true }) group!: GroupHierarchy;
  private readonly api = inject(CustomerApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly items = signal<PendingInstallation[]>([]);
  private readonly synced = signal(new Set<string>());
  private read?: Subscription;
  readonly visibleItems = computed(() => this.items().filter(pc => !this.synced().has(pc.storeCode + '/' + pc.installationId)));
  readonly busy = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  ngOnChanges(): void {
    this.synced.set(new Set(this.group.stores.flatMap(s => s.installations.map(d => s.storeCode + '/' + d.installationId))));
    this.reload();
  }
  reload(): void {
    this.read?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.read = this.api.pendingInstallations(this.group.groupId).pipe(timeout(20_000), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: result => { this.items.set(result.items); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('Δεν φορτώθηκαν οι νέες εγκαταστάσεις.'); },
    });
  }
  connect(pc: PendingInstallation): void {
    if (this.busy() || this.loading() || this.error() || pc.status !== 'available') return;
    this.busy.set(pc.installationId);
    this.api.connectInstallation(this.group.groupId, pc).pipe(timeout(20_000), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.read?.unsubscribe();
        this.loading.set(false);
        this.items.update(items => items.map(item => item.installationId === pc.installationId && item.generation === pc.generation
          ? { ...item, status: 'requested' } : item));
        this.busy.set(null);
      },
      error: () => { this.busy.set(null); this.error.set('Ελέγξτε την κατάσταση της εγκατάστασης με ανανέωση.'); },
    });
  }
}
