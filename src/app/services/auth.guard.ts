import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.isOffice()) return router.parseUrl('/office-browser');
  if (auth.isAuthenticated()) return true;
  router.navigate(['/login']);
  return false;
};
