import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../../shared/i18n/messages';
import { LoginComponent } from './login.component';

describe('LoginComponent API errors', () => {
  it('shows a localized rate-limit message after too many attempts', () => {
    const component = new LoginComponent({} as never);
    const readMessage = (component as unknown as {
      messageFor(error: unknown): string;
    }).messageFor.bind(component);

    expect(readMessage(new HttpErrorResponse({ status: 429 }))).toBe(
      'Muitas tentativas. Aguarde um pouco e tente novamente.',
    );
  });

  it('navigates to home after password authentication succeeds', () => {
    const router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
    const LoginWithRouter = LoginComponent as unknown as new (
      authApi: unknown,
      router: unknown,
      googleIdentity: unknown,
      session: unknown,
    ) => LoginComponent;
    const component = new LoginWithRouter(
      { login: () => of({ id: 'user-1', username: 'watchwise', email: 'user@example.com' }) },
      router,
      {},
      { setUser: vi.fn() },
    );
    const login = component as unknown as {
      form: {
        setValue(value: {
          identifier: string;
          password: string;
          rememberMe: boolean;
        }): void;
      };
      submit(): void;
    };

    login.form.setValue({
      identifier: 'user@example.com',
      password: 'valid-password',
      rememberMe: false,
    });
    login.submit();

    expect(router.navigateByUrl).toHaveBeenCalledWith('/home');
  });

  it('ignores a successful response after leaving login', () => {
    const response = new Subject<{ id: string; username: string; email: string }>();
    const router = { navigateByUrl: vi.fn() };
    const session = { setUser: vi.fn() };
    const component = new LoginComponent({ login: () => response } as never, router as never, {} as never, session as never);
    const login = component as unknown as {
      form: { setValue(value: { identifier: string; password: string; rememberMe: boolean }): void };
      submit(): void;
    };
    login.form.setValue({ identifier: 'persona', password: 'synthetic', rememberMe: false });
    login.submit();

    component.ngOnDestroy();
    response.next({ id: 'synthetic-id', username: 'persona', email: 'synthetic@example.invalid' });

    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(session.setUser).not.toHaveBeenCalled();
  });

  it('defaults rememberMe to true and honors the submitted checkbox value', () => {
    const authApi = {
      login: vi.fn().mockReturnValue(
        of({ id: 'user-1', username: 'watchwise', email: 'user@example.com' }),
      ),
    };
    const router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
    const LoginWithDependencies = LoginComponent as unknown as new (
      authApi: unknown,
      router: unknown,
      googleIdentity: unknown,
      session: unknown,
    ) => LoginComponent;
    const component = new LoginWithDependencies(authApi, router, {}, { setUser: vi.fn() });
    const login = component as unknown as {
      form: {
        contains(name: string): boolean;
        get(name: string): { value: boolean } | null;
        setValue(value: {
          identifier: string;
          password: string;
          rememberMe: boolean;
        }): void;
      };
      submit(): void;
    };

    expect(login.form.contains('rememberMe')).toBe(true);
    expect(login.form.get('rememberMe')?.value).toBe(true);
    login.form.setValue({
      identifier: 'lucas',
      password: 'valid-password',
      rememberMe: false,
    });
    login.submit();

    expect(authApi.login).toHaveBeenCalledWith({
      identifier: 'lucas',
      password: 'valid-password',
      rememberMe: false,
    });
  });

  it('uses the prototype copy for the 30-day checkbox without extra helper text', () => {
    const loginCopy = messageCatalog['pt-BR'].auth.login;

    expect(loginCopy.rememberLabel).toBe('Manter minha sessão por 30 dias');
    expect('rememberNote' in loginCopy).toBe(false);
  });

  it.each([['Already authenticated', true], ['Another conflict', false]])(
    'restores navigation only for the known authenticated conflict (%s)',
    (message, alreadyAuthenticated) => {
      const authApi = { login: () => throwError(() => new HttpErrorResponse({ status: 409, error: { message } })) };
      const session = { resetSignedOut: vi.fn() };
      const router = { navigateByUrl: vi.fn() };
      const login = new LoginComponent(authApi as never, router as never, {} as never, session as never);
      login['form'].setValue({ identifier: 'lucas', password: 'valid-password', rememberMe: true });
      login['submit']();
      if (alreadyAuthenticated) {
        expect(session.resetSignedOut).toHaveBeenCalledBefore(router.navigateByUrl);
        expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith('/home');
      } else {
        expect(session.resetSignedOut).not.toHaveBeenCalled();
        expect(router.navigateByUrl).not.toHaveBeenCalled();
        expect(login['serverError']()).toBeTruthy();
      }
    },
  );
});
