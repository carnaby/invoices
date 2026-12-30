'use client';
import { useMutation } from '@tanstack/react-query';
import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { useId, useState, type FormEvent } from 'react';
import { passkeyNameSchema, type PasskeyProof } from '@invoices/shared';
import {
  createPasskey, defaultPasskeyName, isPromptCancelled, passkeyErrorMessage, signWithPasskey, VERIFICATION_VALID_MS,
  VerificationExpiredError,
} from '@/lib/passkey';
import { trpc } from '@/lib/trpc';
import { Button, Field, Input, KeyIcon, Sheet } from './ui';

export type PasskeyRef = { id: string; name: string };

function ErrorLine({ message }: { message: string | undefined }) {
  if (!message) return null;
  return (
    <p role="alert" data-testid="passkey-error" className="mt-3 text-sm text-danger">
      {message}
    </p>
  );
}

/**
 * Fresh verification before a passkey is added or deleted: the current password or an existing passkey.
 * `onProof` does the verified step; when it fails, its error shows here and the user can verify again.
 */
function VerificationSheet({
  title,
  description,
  proofFor,
  canUsePasskey,
  submitLabel,
  submitVariant,
  initialError,
  onProof,
  onClose,
}: {
  title: string;
  description: string;
  /** What a passkey confirms here; the API accepts it for nothing else. */
  proofFor: { action: 'add' } | { action: 'delete'; id: string };
  canUsePasskey: boolean;
  submitLabel: string;
  submitVariant?: 'primary' | 'danger';
  /** Why the user is back here after a step that followed the verification. */
  initialError?: string;
  onProof: (proof: PasskeyProof) => Promise<void>;
  onClose: () => void;
}) {
  const { client } = trpc.useUtils();
  const formId = useId();
  const [password, setPassword] = useState('');
  const verify = useMutation({
    // The function holds the password, so the mutation must not stay in the cache after the dialog closes.
    gcTime: 0,
    // Offline it fails with a message; the default would wait for a connection with the dialog locked.
    networkMode: 'always',
    mutationFn: async (method: PasskeyProof['type']) => {
      if (method === 'password') return onProof({ type: 'password', password });
      const response = await signWithPasskey(await client.auth.passkeys.proofOptions.mutate(proofFor));
      return onProof({ type: 'passkey', response });
    },
  });
  const error = verify.error ? passkeyErrorMessage(verify.error) : verify.isIdle ? initialError : undefined;

  return (
    <Sheet
      title={title}
      onClose={onClose}
      dismissible={!verify.isPending}
      footer={
        <>
          <Button type="button" variant="secondary" data-testid="cancel" onClick={onClose} disabled={verify.isPending}>
            Zrušiť
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={submitVariant}
            data-testid="confirm"
            disabled={verify.isPending || !password}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <p className="mt-2 text-sm text-muted [overflow-wrap:anywhere]">{description}</p>
      <form
        id={formId}
        className="mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          verify.mutate('password');
        }}
      >
        <Field label="Aktuálne heslo">
          <Input
            data-testid="passkey-proof-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
      </form>
      {canUsePasskey && (
        <Button
          type="button"
          variant="secondary"
          className="mt-3 w-full"
          data-testid="passkey-proof-passkey"
          onClick={() => verify.mutate('passkey')}
          disabled={verify.isPending}
        >
          <KeyIcon size={18} />
          Overiť cez passkey
        </Button>
      )}
      <ErrorLine message={error} />
    </Sheet>
  );
}

/** One name field and one action, for a new passkey and for renaming. */
function NameSheet({
  title,
  description,
  name,
  onNameChange,
  inputTestId,
  submitLabel,
  submitTestId,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  description?: string;
  name: string;
  onNameChange: (name: string) => void;
  inputTestId: string;
  submitLabel: string;
  submitTestId: string;
  pending: boolean;
  error: string | undefined;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const formId = useId();
  // The same rule as the API.
  const nameError = passkeyNameSchema.safeParse(name).error?.issues[0].message;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <Sheet
      title={title}
      onClose={onClose}
      dismissible={!pending}
      footer={
        <>
          <Button type="button" variant="secondary" data-testid="cancel" onClick={onClose} disabled={pending}>
            Zrušiť
          </Button>
          <Button type="submit" form={formId} data-testid={submitTestId} disabled={pending || !!nameError}>
            {submitLabel}
          </Button>
        </>
      }
    >
      {description && <p className="mt-2 text-sm text-muted">{description}</p>}
      <form id={formId} className="mt-4" onSubmit={submit}>
        <Field label="Názov" error={nameError}>
          <Input data-testid={inputTestId} value={name} onChange={(e) => onNameChange(e.target.value)} />
        </Field>
      </form>
      <ErrorLine message={error} />
    </Sheet>
  );
}

/**
 * Verification, then the name and the system prompt. Two steps, because Safari allows the prompt only straight
 * after a tap, not after the request that checks the verification.
 */
export function AddPasskeyDialog({ canUsePasskey, onClose }: { canUsePasskey: boolean; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [verified, setVerified] = useState<{ options: PublicKeyCredentialCreationOptionsJSON; at: number } | null>(null);
  const [name, setName] = useState(() => defaultPasskeyName(navigator.userAgent));
  const create = useMutation({
    networkMode: 'always',
    mutationFn: async ({ options, at }: NonNullable<typeof verified>) => {
      if (Date.now() - at > VERIFICATION_VALID_MS) throw new VerificationExpiredError();
      const response = await createPasskey(options);
      await utils.client.auth.passkeys.add.mutate({ name, response });
    },
    onSuccess: onClose,
    // Also after an error: the passkey may be stored although the answer got lost.
    onSettled: () => utils.auth.passkeys.list.invalidate(),
    // The challenge may be used up, so any other failure than a cancelled prompt needs a new verification.
    onError: (e) => {
      if (!isPromptCancelled(e)) setVerified(null);
    },
  });
  const error = create.error ? passkeyErrorMessage(create.error) : undefined;

  if (!verified) {
    return (
      <VerificationSheet
        title="Pridať passkey"
        description="Najprv potvrďte, že ste to vy."
        proofFor={{ action: 'add' }}
        canUsePasskey={canUsePasskey}
        submitLabel="Pokračovať"
        initialError={error}
        onProof={async (proof) => {
          const options = await utils.client.auth.passkeys.addOptions.mutate({ proof });
          utils.auth.passkeys.list.invalidate(); // a passkey used as the proof has a new date of last use
          create.reset();
          setVerified({ options, at: Date.now() });
        }}
        onClose={onClose}
      />
    );
  }
  return (
    <NameSheet
      title="Pridať passkey"
      description="Pomenujte ho podľa zariadenia, aby ste ho neskôr spoznali."
      name={name}
      onNameChange={setName}
      inputTestId="passkey-name"
      submitLabel="Vytvoriť passkey"
      submitTestId="passkey-create"
      pending={create.isPending}
      error={error}
      onSubmit={() => create.mutate(verified)}
      onClose={onClose}
    />
  );
}

export function RenamePasskeyDialog({ passkey, onClose }: { passkey: PasskeyRef; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [name, setName] = useState(passkey.name);
  const rename = trpc.auth.passkeys.rename.useMutation({
    networkMode: 'always',
    onSuccess: onClose,
    // Also after an error: another tab may have deleted the passkey meanwhile.
    onSettled: () => utils.auth.passkeys.list.invalidate(),
  });
  return (
    <NameSheet
      title="Premenovať passkey"
      name={name}
      onNameChange={setName}
      inputTestId="passkey-rename-name"
      submitLabel="Uložiť"
      submitTestId="confirm"
      pending={rename.isPending}
      error={rename.error ? passkeyErrorMessage(rename.error) : undefined}
      onSubmit={() => rename.mutate({ id: passkey.id, name })}
      onClose={onClose}
    />
  );
}

export function DeletePasskeyDialog({
  passkey,
  canUsePasskey,
  onClose,
}: {
  passkey: PasskeyRef;
  canUsePasskey: boolean;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  return (
    <VerificationSheet
      title="Zmazať passkey?"
      description={`Passkey „${passkey.name}“ sa už nebude dať použiť na prihlásenie. Zo zariadenia ho odstráňte v jeho správcovi hesiel. Ak ste zariadenie stratili, zmeňte aj heslo: odhlási to všetky ostatné zariadenia.`}
      proofFor={{ action: 'delete', id: passkey.id }}
      canUsePasskey={canUsePasskey}
      submitLabel="Zmazať"
      submitVariant="danger"
      onProof={async (proof) => {
        try {
          await utils.client.auth.passkeys.delete.mutate({ id: passkey.id, proof });
          onClose();
        } finally {
          // Also after an error: another tab may have deleted the passkey meanwhile.
          utils.auth.passkeys.list.invalidate();
        }
      }}
      onClose={onClose}
    />
  );
}
