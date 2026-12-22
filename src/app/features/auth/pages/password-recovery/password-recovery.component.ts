import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnDestroy, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable, Subject, finalize, takeUntil } from 'rxjs';
import { AuthApiService } from '../../data-access/auth-api.service';

@Component({
  selector: 'app-password-recovery',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './password-recovery.component.html',
  styleUrls: ['../../auth-shared.css', './password-recovery.component.css'],
})
export class PasswordRecoveryComponent implements OnDestroy {
  private readonly destroyed = new Subject<void>();

  protected readonly pending = signal(false);
  protected readonly requested = signal(false);
  protected readonly completed = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = new FormGroup({
    email: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email, Validators.maxLength(60)] }),
  });
  protected readonly confirmation = new FormGroup({
    token: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(128)] }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.minLength(8),
        Validators.pattern(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/),
        control => new TextEncoder().encode(control.value).byteLength > 72 ? { maxBytes: true } : null,
      ],
    }),
  });

  constructor(private readonly authApi: AuthApiService) {}

  protected request(): void {
    if (this.pending() || this.completed()) return;
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.run(this.authApi.requestPasswordReset(this.form.controls.email.value.trim()), () => this.requested.set(true));
  }

  protected confirm(): void {
    if (this.pending() || this.completed()) return;
    this.confirmation.markAllAsTouched();
    const { token, password } = this.confirmation.getRawValue();
    if (this.confirmation.invalid || !token.trim()) return;
    this.run(this.authApi.confirmPasswordReset(token.trim(), password), () => {
      this.confirmation.reset();
      this.completed.set(true);
    }, true);
  }

  private run(operation: Observable<void>, complete: () => void, confirmation = false): void {
    this.pending.set(true);
    this.error.set(null);
    operation.pipe(takeUntil(this.destroyed), finalize(() => this.pending.set(false))).subscribe({
      next: complete,
      error: (error: unknown) => {
        const status = error instanceof HttpErrorResponse ? error.status : 0;
        if (status === 429) this.error.set('Muitas tentativas. Aguarde antes de tentar novamente.');
        else if (confirmation && status === 400) this.error.set('Código inválido, expirado ou já utilizado. Solicite outro código.');
        else if (status === 503) this.error.set('O envio de e-mail está temporariamente indisponível.');
        else this.error.set('Não foi possível confirmar o resultado. Você pode tentar novamente.');
      },
    });
  }

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }
}
