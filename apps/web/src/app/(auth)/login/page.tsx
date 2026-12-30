'use client';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AppMark, Button, KeyIcon } from '@/components/ui';
import { passkeyErrorMessage, signWithPasskey, usePasskeySupport } from '@/lib/passkey';
import { trpc } from '@/lib/trpc';

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { client } = trpc.useUtils();
  const passkeySupported = usePasskeySupport();
  const login = trpc.auth.login.useMutation({ onSuccess: () => router.push('/dashboard') });
  const passkeyLogin = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      const response = await signWithPasskey(await client.auth.passkeys.loginOptions.mutate());
      return client.auth.passkeys.login.mutate({ response });
    },
    onSuccess: () => router.push('/dashboard'),
  });
  // Success counts too: the dashboard is still loading and a second tap would open another prompt.
  const pending = login.isPending || login.isSuccess || passkeyLogin.isPending || passkeyLogin.isSuccess;
  const error = login.error?.message ?? (passkeyLogin.error && passkeyErrorMessage(passkeyLogin.error));
  const registration = trpc.auth.registrationEnabled.useQuery();

  return (
    <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-sm rounded-2xl bg-surface p-6 shadow-card sm:p-8">
        <AppMark size={48} className="mb-5" />
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">Faktúry</h1>
        <p className="mb-6 text-sm text-muted">Prihláste sa do svojho účtu</p>
        <form
          className="space-y-4"
          onSubmit={(e) => { e.preventDefault(); passkeyLogin.reset(); login.mutate({ username, password }); }}
        >
          <input
            data-testid="username" value={username} onChange={(e) => setUsername(e.target.value)}
            placeholder="Prihlasovacie meno" autoComplete="username"
            className="w-full rounded-xl border border-line bg-surface px-4 py-2.5 text-base outline-none sm:text-sm focus:border-accent focus:ring-2 focus:ring-accent/20"
          />
          <input
            data-testid="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder="Heslo" autoComplete="current-password"
            className="w-full rounded-xl border border-line bg-surface px-4 py-2.5 text-base outline-none sm:text-sm focus:border-accent focus:ring-2 focus:ring-accent/20"
          />
          {error && (
            <p data-testid="form-error" className="text-sm text-danger">{error}</p>
          )}
          <button
            data-testid="submit" type="submit" disabled={pending}
            className="min-h-11 w-full rounded-xl bg-accent py-2.5 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50"
          >
            Prihlásiť sa
          </button>
        </form>
        {passkeySupported && (
          <>
            <div className="my-4 flex items-center gap-3 text-xs text-muted">
              <span className="h-px flex-1 bg-line" />
              alebo
              <span className="h-px flex-1 bg-line" />
            </div>
            <Button
              data-testid="passkey-login" type="button" variant="secondary" disabled={pending}
              className="w-full sm:min-h-11"
              onClick={() => { login.reset(); passkeyLogin.mutate(); }}
            >
              <KeyIcon size={18} />
              Prihlásiť sa cez passkey
            </Button>
          </>
        )}
        {registration.data === true && (
          <p className="mt-6 text-center text-sm text-muted">
            Nemáte účet?{' '}
            <Link data-testid="register-link" className="text-accent hover:underline" href="/register">
              Zaregistrujte sa
            </Link>
          </p>
        )}
      </div>
    </main>
  );
}
