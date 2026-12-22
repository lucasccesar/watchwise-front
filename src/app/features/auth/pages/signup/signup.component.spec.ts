import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SignupComponent } from './signup.component';

describe('SignupComponent', () => {
  function createSignup() {
    const authApi = { register: vi.fn(() => of(undefined)) };
    const router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
    const session = { resetSignedOut: vi.fn() };
    const SignupWithDependencies = SignupComponent as unknown as new (
      authApi: unknown,
      router: unknown,
      session: unknown,
    ) => SignupComponent;
    const component = new SignupWithDependencies(authApi, router, session);
    return component as unknown as {
      authApi: typeof authApi;
      router: typeof router;
      session: typeof session;
      form: {
        controls: {
          name: {
            setValue(value: string): void;
            markAsTouched(): void;
          };
          username: {
            setValue(value: string): void;
            markAsTouched(): void;
          };
          email: { setValue(value: string): void };
          password: {
            setValue(value: string): void;
            markAsTouched(): void;
          };
          terms: { setValue(value: boolean): void };
          ageConfirmation: { setValue(value: boolean): void };
        };
        valid: boolean;
        setValue(value: {
          name: string;
          username: string;
          email: string;
          password: string;
          terms: boolean;
          ageConfirmation: boolean;
        }): void;
      };
      usernameError(): string | null;
      nameError(): string | null;
      passwordError(): string | null;
      serverError(): string | null;
      registrationEmail(): string | null;
      submit(): void;
    };
  }

  it('serializes reenvio and ignores a late confirmation after leaving the page', () => {
    const resend = new Subject<void>();
    const confirmation = new Subject<void>();
    const api = {
      register: vi.fn(() => of(undefined)),
      resendRegistration: vi.fn(() => resend),
      confirmRegistration: vi.fn(() => confirmation),
    };
    const router = { navigateByUrl: vi.fn() };
    const component = new SignupComponent(api as never, router as never, { resetSignedOut: vi.fn() } as never);
    const state = component as unknown as {
      registrationEmail: { set(value: string): void };
      registrationCode: { setValue(value: string): void };
      resendRegistration(): void;
      confirmRegistration(): void;
    };
    state.registrationEmail.set('synthetic@example.invalid');
    state.registrationCode.setValue('synthetic-code');
    state.resendRegistration();
    state.resendRegistration();
    state.confirmRegistration();
    expect(api.resendRegistration).toHaveBeenCalledTimes(1);
    expect(api.confirmRegistration).not.toHaveBeenCalled();

    resend.next();
    resend.complete();
    state.confirmRegistration();
    expect(api.confirmRegistration).toHaveBeenCalledWith('synthetic-code');
    component.ngOnDestroy();
    confirmation.next();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('requires all profile fields, a valid password and terms acceptance', () => {
    const signup = createSignup();

    expect(signup.form.valid).toBe(false);

    signup.form.controls.name.setValue('Maria Silva');
    signup.form.controls.username.setValue('maria.silva');
    signup.form.controls.email.setValue('maria@example.com');
    signup.form.controls.password.setValue('Watchwise1');
    expect(signup.form.valid).toBe(false);

    signup.form.controls.terms.setValue(true);
    expect(signup.form.valid).toBe(false);

    signup.form.controls.ageConfirmation.setValue(true);
    expect(signup.form.valid).toBe(true);
  });

  it('rejects a name containing only whitespace', () => {
    const signup = createSignup();
    signup.form.controls.name.setValue('   ');
    signup.form.controls.name.markAsTouched();

    expect(signup.form.valid).toBe(false);
    expect(signup.nameError()).toBe('Informe seu nome.');
  });

  it('explains invalid usernames and passwords in Portuguese', () => {
    const signup = createSignup();

    signup.form.controls.username.setValue('a?');
    signup.form.controls.password.setValue('short');
    signup.form.controls.username.markAsTouched();
    signup.form.controls.password.markAsTouched();

    expect(signup.usernameError()).toBe(
      'Use apenas letras, números, pontos e sublinhados no usuário.',
    );
    expect(signup.passwordError()).toBe('Use pelo menos 8 caracteres.');
  });

  it('enforces the API password complexity and UTF-8 byte limit', () => {
    const signup = createSignup();
    const password = signup.form.controls.password;

    password.setValue('weakpass');
    password.markAsTouched();
    expect(signup.passwordError()).toBe(
      'Inclua uma letra maiúscula, uma minúscula e um número.',
    );

    password.setValue(`Aa1${'😀'.repeat(18)}`);
    expect(signup.passwordError()).toBe(
      'A senha não pode ultrapassar 72 bytes.',
    );
  });

  it('sends the API payload and confirms that email verification was requested', () => {
    const signup = createSignup();
    signup.form.setValue({
      name: ' Maria Silva ',
      username: 'maria.silva',
      email: 'maria@example.com',
      password: 'SecurePass1',
      terms: true,
      ageConfirmation: true,
    });

    signup.submit();

    expect(signup.authApi.register).toHaveBeenCalledWith({
      username: 'maria.silva',
      name: 'Maria Silva',
      email: 'maria@example.com',
      password: 'SecurePass1',
    });
    expect(signup.registrationEmail()).toBe('maria@example.com');
    expect(signup.router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('maps duplicate account and rate-limit responses to Portuguese', () => {
    const signup = createSignup();
    signup.form.setValue({
      name: 'Maria Silva',
      username: 'maria.silva',
      email: 'maria@example.com',
      password: 'SecurePass1',
      terms: true,
      ageConfirmation: true,
    });
    signup.authApi.register.mockImplementationOnce(() =>
      throwError(() => new HttpErrorResponse({ status: 409 })),
    );
    signup.submit();
    expect(signup.serverError()).toBe(
      'Este email ou nome de usuário já está em uso.',
    );

    signup.authApi.register.mockImplementationOnce(() =>
      throwError(() => new HttpErrorResponse({ status: 429 })),
    );
    signup.submit();
    expect(signup.serverError()).toBe(
      'Muitas tentativas de cadastro. Aguarde um pouco e tente novamente.',
    );
  });

  it('returns an already authenticated user to home', () => {
    const signup = createSignup();
    signup.form.setValue({
      name: 'Maria Silva',
      username: 'maria.silva',
      email: 'maria@example.com',
      password: 'SecurePass1',
      terms: true,
      ageConfirmation: true,
    });
    signup.authApi.register.mockImplementationOnce(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { message: 'Already authenticated' },
          }),
      ),
    );

    signup.submit();

    expect(signup.session.resetSignedOut).toHaveBeenCalledBefore(signup.router.navigateByUrl);
    expect(signup.router.navigateByUrl).toHaveBeenCalledWith('/home');
  });

  it('allows restoration after a successful email confirmation', () => {
    const api = { confirmRegistration: () => of(undefined) };
    const router = { navigateByUrl: vi.fn() };
    const session = { resetSignedOut: vi.fn() };
    const component = new SignupComponent(api as never, router as never, session as never);
    component['registrationEmail'].set('new@example.test');
    component['registrationCode'].setValue('123456');
    component['confirmRegistration']();

    expect(session.resetSignedOut).toHaveBeenCalledBefore(router.navigateByUrl);
    expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith('/home');
  });
});
