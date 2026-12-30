'use client';
import { useState } from 'react';
import { formatDate, todayIso } from '@/lib/format';
import { usePasskeySupport } from '@/lib/passkey';
import { trpc } from '@/lib/trpc';
import { AddPasskeyDialog, DeletePasskeyDialog, RenamePasskeyDialog, type PasskeyRef } from './passkey-dialogs';
import { Button, Card, CardTitle, EditIcon, PlusIcon, TrashIcon, cn } from './ui';

type OpenDialog = { type: 'add' } | { type: 'rename' | 'delete'; passkey: PasskeyRef };

const iconButton = 'rounded-lg p-2.5 text-subtle transition md:p-1.5';
const day = (date: Date) => formatDate(todayIso(date));

/** The passkeys of the signed-in user: add, rename, delete. */
export function PasskeysCard() {
  const supported = usePasskeySupport();
  const list = trpc.auth.passkeys.list.useQuery();
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const close = () => setDialog(null);
  // The dialogs offer a passkey as the verification only when there is one and the browser can use it.
  const canUsePasskey = supported && (list.data?.length ?? 0) > 0;

  return (
    <Card data-testid="passkeys-card">
      <CardTitle className="mb-2 sm:mb-2">Passkey</CardTitle>
      <p className="text-sm text-muted">
        Prihlásenie odtlačkom, tvárou alebo PINom namiesto hesla. Heslo ostáva ako záloha.
      </p>
      {list.error && (
        <p data-testid="passkeys-error" className="mt-4 text-sm text-danger">
          {list.error.data ? list.error.message : 'Zoznam sa nepodarilo načítať. Obnovte stránku.'}
        </p>
      )}
      {list.data && (
        <>
          {list.data.length === 0 ? (
            <p className="mt-4 text-sm text-ink">Zatiaľ nemáte žiadny passkey.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line text-sm">
              {list.data.map((p) => (
                <li key={p.id} data-testid="passkey-row" className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink [overflow-wrap:anywhere]">{p.name}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      Vytvorený {day(p.createdAt)} ·{' '}
                      {p.lastUsedAt ? `Naposledy použitý ${day(p.lastUsedAt)}` : 'Zatiaľ nepoužitý'}
                    </p>
                  </div>
                  <div className="-mr-1.5 flex shrink-0">
                    <button
                      type="button"
                      data-testid="passkey-rename"
                      aria-label={`Premenovať passkey ${p.name}`}
                      onClick={() => setDialog({ type: 'rename', passkey: p })}
                      className={cn(iconButton, 'hover:bg-canvas hover:text-ink')}
                    >
                      <EditIcon size={18} />
                    </button>
                    <button
                      type="button"
                      data-testid="passkey-delete"
                      aria-label={`Zmazať passkey ${p.name}`}
                      onClick={() => setDialog({ type: 'delete', passkey: p })}
                      className={cn(iconButton, 'hover:bg-danger/10 hover:text-danger')}
                    >
                      <TrashIcon size={18} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {supported ? (
            <div className="mt-4 flex justify-end sm:mt-6">
              <Button type="button" data-testid="passkey-add" onClick={() => setDialog({ type: 'add' })}>
                <PlusIcon size={18} />
                Pridať passkey
              </Button>
            </div>
          ) : (
            <p className="mt-4 text-sm text-muted">Tento prehliadač passkey nepodporuje.</p>
          )}
        </>
      )}
      {dialog?.type === 'add' && <AddPasskeyDialog canUsePasskey={canUsePasskey} onClose={close} />}
      {dialog?.type === 'rename' && <RenamePasskeyDialog passkey={dialog.passkey} onClose={close} />}
      {dialog?.type === 'delete' && (
        <DeletePasskeyDialog passkey={dialog.passkey} canUsePasskey={canUsePasskey} onClose={close} />
      )}
    </Card>
  );
}
