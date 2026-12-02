
import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthApiService } from '../../data-access/auth-api.service';
import { PasswordRecoveryComponent } from './password-recovery.component';

describe('Password recovery through the public interface', () => {
  function create() {
    const api = {
      requestPasswordReset: vi.fn(),
      confirmPasswordReset: vi.fn(),
    };
    const component = new PasswordRecoveryComponent(api as unknown as AuthApiService);
    const state = component as unknown as {
      form: { controls: { email: {setValue(value: string): void} } };
      confirmation: {setValue(value: {token: string; password: string}): void};
      requested(): boolean;
      completed(): boolean;
      pending(): boolean;
      error(): string | null;
      confirm(): void;
      request(): void;
    };
    return { api, component, state };
  }

  it('does not send invalid requests, and finishes only after both accepted operations', () => {
    const { api, state } = create();
    api.requestPasswordReset.mockReturnValue(of(undefined));
    api.confirmPasswordReset.mockReturnValue(of(undefined));
    state.request();
    expect(api.requestPasswordReset).not.toHaveBeenCalled();
    state.form.controls.email.setValue('local@example.invalid');
    state.request();
    expect(state.requested()).toBe(true);
    state.confirmation.setValue({token: 'code', password: 'TooWeak'});
    state.confirm();
    expect(api.confirmPasswordReset).not.toHaveBeenCalled();
    state.confirmation.setValue({token: 'code', password: 'SyntheticPass1'});
    state.confirm();
    expect(state.completed()).toBe(true);
  });

  it('prevents duplicate and out-of-order operations and drops the response after leaving', () => {
    const { api, component, state } = create();
    const response = new Subject<void>();
    api.requestPasswordReset.mockReturnValue(response);
    state.form.controls.email.setValue('local@example.invalid');
    state.request();
    state.request();
    state.confirm();
    expect(api.requestPasswordReset).toHaveBeenCalledTimes(1);
    expect(api.confirmPasswordReset).not.toHaveBeenCalled();
    expect(state.pending()).toBe(true);
    component.ngOnDestroy();
    response.next();
    expect(state.requested()).toBe(false);
    expect(state.pending()).toBe(false);
  });

  it('handles a limit response and a manual retry without exposing account existence', () => {
    const { api, state } = create();
    api.requestPasswordReset.mockReturnValueOnce(throwError(() => new HttpErrorResponse({status: 429})));
    api.requestPasswordReset.mockReturnValueOnce(of(undefined));
    state.form.controls.email.setValue('local@example.invalid');
    state.request();
    expect(state.requested()).toBe(false);
    expect(state.error()).toContain('Muitas tentativas');
    state.request();
    expect(state.requested()).toBe(true);
    expect(state.error()).toBeNull();
  });
});

