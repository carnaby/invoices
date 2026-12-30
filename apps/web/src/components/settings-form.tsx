'use client';
import { useState } from 'react';
import type { SettingsInput, VatRegistration } from '@invoices/shared';
import { changePasswordSchema } from '@invoices/shared';
import { Button, Card, Field, Input, Select, Textarea, CardTitle, LogoutIcon } from '@/components/ui';
import { apiUrl, trpc } from '@/lib/trpc';
import { useLogout } from '@/lib/use-logout';
import { PasskeysCard } from './passkeys-card';

type SettingsData = SettingsInput & { hasSmtpPassword: boolean; hasSignature: boolean };

type FormState = {
  supplierName: string;
  supplierStreet: string;
  supplierZip: string;
  supplierCity: string;
  supplierCountry: string;
  supplierIco: string;
  supplierDic: string;
  supplierIcDph: string;
  supplierVatRegistration: VatRegistration;
  registrationText: string;
  supplierEmail: string;
  supplierPhone: string;
  iban: string;
  swift: string;
  defaultDueDays: string;
  defaultConstantSymbol: string;
  defaultIntroText: string;
  defaultNote: string;
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  smtpSecure: boolean;
  emailFrom: string;
};

type TextField = Exclude<keyof FormState, 'smtpSecure' | 'supplierVatRegistration'>;

function toFormState(s: SettingsData): FormState {
  return {
    supplierName: s.supplierName ?? '',
    supplierStreet: s.supplierStreet ?? '',
    supplierZip: s.supplierZip ?? '',
    supplierCity: s.supplierCity ?? '',
    supplierCountry: s.supplierCountry ?? 'Slovensko',
    supplierIco: s.supplierIco ?? '',
    supplierDic: s.supplierDic ?? '',
    supplierIcDph: s.supplierIcDph ?? '',
    supplierVatRegistration: s.supplierVatRegistration ?? 'identified',
    registrationText: s.registrationText ?? '',
    supplierEmail: s.supplierEmail ?? '',
    supplierPhone: s.supplierPhone ?? '',
    iban: s.iban ?? '',
    swift: s.swift ?? '',
    defaultDueDays: s.defaultDueDays != null ? String(s.defaultDueDays) : '14',
    defaultConstantSymbol: s.defaultConstantSymbol ?? '0308',
    defaultIntroText: s.defaultIntroText ?? '',
    defaultNote: s.defaultNote ?? '',
    smtpHost: s.smtpHost ?? '',
    smtpPort: s.smtpPort != null ? String(s.smtpPort) : '',
    smtpUser: s.smtpUser ?? '',
    smtpSecure: s.smtpSecure ?? true,
    emailFrom: s.emailFrom ?? '',
  };
}

function buildPayload(form: FormState): SettingsInput {
  return {
    supplierName: form.supplierName,
    supplierStreet: form.supplierStreet,
    supplierZip: form.supplierZip,
    supplierCity: form.supplierCity,
    supplierCountry: form.supplierCountry,
    supplierIco: form.supplierIco,
    supplierDic: form.supplierDic,
    supplierIcDph: form.supplierIcDph,
    supplierVatRegistration: form.supplierVatRegistration,
    registrationText: form.registrationText,
    supplierEmail: form.supplierEmail,
    supplierPhone: form.supplierPhone,
    iban: form.iban,
    swift: form.swift,
    defaultDueDays: form.defaultDueDays.trim() === '' ? 14 : Number(form.defaultDueDays),
    defaultConstantSymbol: form.defaultConstantSymbol,
    defaultIntroText: form.defaultIntroText,
    defaultNote: form.defaultNote,
    smtpHost: form.smtpHost,
    smtpPort: form.smtpPort.trim() === '' ? null : Number(form.smtpPort),
    smtpUser: form.smtpUser,
    smtpSecure: form.smtpSecure,
    emailFrom: form.emailFrom,
  };
}

function SavedIndicator({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span data-testid="saved-indicator" className="text-sm font-medium text-success">
      Uložené
    </span>
  );
}

function AccountCard() {
  const me = trpc.auth.me.useQuery();
  const passkeys = trpc.auth.passkeys.list.useQuery();
  const logout = useLogout();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [changed, setChanged] = useState(false);

  const changePassword = trpc.auth.changePassword.useMutation({
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setChanged(true);
    },
  });

  function handleSubmit() {
    setChanged(false);
    const result = changePasswordSchema.safeParse({ currentPassword, newPassword });
    if (!result.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        const key = String(issue.path[0] ?? '');
        if (key && !fieldErrors[key]) fieldErrors[key] = issue.message;
      }
      setErrors(fieldErrors);
      return;
    }
    setErrors({});
    changePassword.mutate(result.data);
  }

  return (
    <Card>
      <CardTitle>Účet</CardTitle>
      {/* Phones have no sidebar: the account and logout live here. */}
      {me.data && (
        <div className="-mt-2 mb-5 flex items-center justify-between gap-3 border-b border-line pb-4 lg:hidden">
          <span className="min-w-0 truncate text-sm text-muted">
            Prihlásený ako <span className="font-medium text-ink">{me.data.username}</span>
          </span>
          <Button
            variant="secondary"
            data-testid="account-logout"
            className="shrink-0 whitespace-nowrap text-danger"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            <LogoutIcon size={18} />
            Odhlásiť sa
          </Button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Aktuálne heslo" error={errors.currentPassword}>
          <Input
            data-testid="currentPassword"
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </Field>
        <Field label="Nové heslo" error={errors.newPassword}>
          <Input
            data-testid="newPassword"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3 sm:mt-6">
        {changed && (
          <span data-testid="password-changed" className="text-sm font-medium text-success">
            Heslo bolo zmenené
            {!!passkeys.data?.length && '. Passkey ostávajú platné, skontrolujte ich zoznam.'}
          </span>
        )}
        {changePassword.isError && (
          <span data-testid="password-error" className="text-sm text-danger">
            {changePassword.error.message}
          </span>
        )}
        <Button data-testid="save-password" disabled={changePassword.isPending} onClick={handleSubmit}>
          Zmeniť heslo
        </Button>
      </div>
    </Card>
  );
}

export function SettingsForm({ initial }: { initial: SettingsData }) {
  const utils = trpc.useUtils();
  const live = trpc.settings.get.useQuery().data ?? initial;

  const [form, setForm] = useState<FormState>(() => toFormState(initial));
  const [password, setPassword] = useState('');
  const [savedCard, setSavedCard] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState(0);

  const set = (key: TextField) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  function markSaved(key: string) {
    setSavedCard(key);
    setTimeout(() => setSavedCard((c) => (c === key ? null : c)), 2000);
  }

  const update = trpc.settings.update.useMutation({
    onSuccess: (data) => {
      utils.settings.get.setData(undefined, () => data);
    },
  });
  const setSmtpPasswordMutation = trpc.settings.setSmtpPassword.useMutation({
    onSuccess: () => {
      utils.settings.get.setData(undefined, (old) => (old ? { ...old, hasSmtpPassword: true } : old));
      setPassword('');
      markSaved('smtp-password');
    },
  });
  const uploadSignature = trpc.settings.uploadSignature.useMutation({
    onSuccess: () => {
      utils.settings.get.setData(undefined, (old) => (old ? { ...old, hasSignature: true } : old));
      setCacheBust(Date.now());
    },
  });
  const deleteSignature = trpc.settings.deleteSignature.useMutation({
    onSuccess: () => {
      utils.settings.get.setData(undefined, (old) => (old ? { ...old, hasSignature: false } : old));
      setCacheBust(Date.now());
    },
  });
  const testSmtp = trpc.settings.testSmtp.useMutation();

  function saveGeneral(key: string) {
    update.mutate(buildPayload(form), { onSuccess: () => markSaved(key) });
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') return;
      const base64 = result.slice(result.indexOf(',') + 1);
      uploadSignature.mutate({
        dataBase64: base64,
        mimeType: file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
      });
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="max-w-3xl space-y-4 sm:space-y-6">
      <AccountCard />
      <PasskeysCard />

      <Card>
        <CardTitle>Dodávateľ</CardTitle>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Názov firmy">
              <Input data-testid="supplierName" value={form.supplierName} onChange={set('supplierName')} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Ulica a číslo">
              <Input value={form.supplierStreet} onChange={set('supplierStreet')} />
            </Field>
          </div>
          <Field label="PSČ">
            <Input value={form.supplierZip} onChange={set('supplierZip')} />
          </Field>
          <Field label="Mesto">
            <Input value={form.supplierCity} onChange={set('supplierCity')} />
          </Field>
          <Field label="Krajina">
            <Input value={form.supplierCountry} onChange={set('supplierCountry')} />
          </Field>
          <Field label="IČO">
            <Input value={form.supplierIco} onChange={set('supplierIco')} />
          </Field>
          <Field label="DIČ">
            <Input value={form.supplierDic} onChange={set('supplierDic')} />
          </Field>
          <Field label="IČ DPH">
            <Input data-testid="supplierIcDph" value={form.supplierIcDph} onChange={set('supplierIcDph')} />
          </Field>
          <Field label="IČ DPH pridelené podľa">
            <Select
              data-testid="supplierVatRegistration"
              value={form.supplierVatRegistration}
              onChange={(e) =>
                setForm((f) => ({ ...f, supplierVatRegistration: e.target.value as VatRegistration }))
              }
            >
              <option value="identified">§ 7 / § 7a, nie som platiteľ: len pri odberateľovi mimo SR</option>
              <option value="payer">§ 4, platiteľ DPH: na každej faktúre</option>
            </Select>
          </Field>
          <Field label="E-mail">
            <Input type="email" value={form.supplierEmail} onChange={set('supplierEmail')} />
          </Field>
          <Field label="Telefón">
            <Input value={form.supplierPhone} onChange={set('supplierPhone')} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Text o registrácii (napr. živnostenský register)">
              <Textarea value={form.registrationText} onChange={set('registrationText')} />
            </Field>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3 sm:mt-6">
          <SavedIndicator show={savedCard === 'supplier'} />
          <Button data-testid="save-supplier" disabled={update.isPending} onClick={() => saveGeneral('supplier')}>
            Uložiť
          </Button>
        </div>
      </Card>

      <Card>
        <CardTitle>Banka</CardTitle>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="IBAN">
            <Input data-testid="iban" value={form.iban} onChange={set('iban')} />
          </Field>
          <Field label="SWIFT/BIC">
            <Input value={form.swift} onChange={set('swift')} />
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3 sm:mt-6">
          <SavedIndicator show={savedCard === 'bank'} />
          <Button data-testid="save-bank" disabled={update.isPending} onClick={() => saveGeneral('bank')}>
            Uložiť
          </Button>
        </div>
      </Card>

      <Card>
        <CardTitle>Fakturačné predvoľby</CardTitle>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Predvolená splatnosť (dni)">
            <Input
              data-testid="defaultDueDays"
              type="number"
              min={0}
              max={365}
              value={form.defaultDueDays}
              onChange={set('defaultDueDays')}
            />
          </Field>
          <Field label="Predvolený konštantný symbol">
            <Input value={form.defaultConstantSymbol} onChange={set('defaultConstantSymbol')} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Predvolený úvodný text faktúry">
              <Textarea value={form.defaultIntroText} onChange={set('defaultIntroText')} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Predvolená poznámka">
              <Textarea value={form.defaultNote} onChange={set('defaultNote')} />
            </Field>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3 sm:mt-6">
          <SavedIndicator show={savedCard === 'defaults'} />
          <Button data-testid="save-defaults" disabled={update.isPending} onClick={() => saveGeneral('defaults')}>
            Uložiť
          </Button>
        </div>
      </Card>

      <Card>
        <CardTitle>SMTP</CardTitle>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="SMTP server">
            <Input data-testid="smtpHost" value={form.smtpHost} onChange={set('smtpHost')} />
          </Field>
          <Field label="Port">
            <Input data-testid="smtpPort" type="number" value={form.smtpPort} onChange={set('smtpPort')} />
          </Field>
          <Field label="Používateľ">
            <Input data-testid="smtpUser" value={form.smtpUser} onChange={set('smtpUser')} />
          </Field>
          <Field label="Odosielateľ (e-mail)">
            <Input data-testid="emailFrom" type="email" value={form.emailFrom} onChange={set('emailFrom')} />
          </Field>
          <label className="flex items-center gap-2 text-sm font-medium text-ink sm:col-span-2">
            <input
              type="checkbox"
              data-testid="smtpSecure"
              checked={form.smtpSecure}
              onChange={(e) => setForm((f) => ({ ...f, smtpSecure: e.target.checked }))}
              className="h-4 w-4 rounded border-line text-accent focus:ring-2 focus:ring-accent/20"
            />
            Zabezpečené pripojenie (TLS)
          </label>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3 sm:mt-6">
          <SavedIndicator show={savedCard === 'smtp'} />
          <Button data-testid="save-smtp" disabled={update.isPending} onClick={() => saveGeneral('smtp')}>
            Uložiť
          </Button>
        </div>

        <div className="mt-6 border-t border-line pt-6">
          <Field label="Heslo k SMTP účtu">
            <Input
              data-testid="smtpPassword"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={live.hasSmtpPassword ? '••••••••' : ''}
            />
          </Field>
          <div className="mt-3 flex items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              data-testid="save-smtp-password"
              disabled={!password.trim() || setSmtpPasswordMutation.isPending}
              onClick={() => setSmtpPasswordMutation.mutate({ password })}
            >
              Uložiť heslo
            </Button>
            {live.hasSmtpPassword && <span className="text-sm text-success">Heslo je uložené</span>}
          </div>
        </div>

        <div className="mt-6 flex items-center gap-3 border-t border-line pt-6">
          <Button
            type="button"
            variant="secondary"
            data-testid="test-smtp"
            disabled={testSmtp.isPending}
            onClick={() => testSmtp.mutate()}
          >
            Test SMTP
          </Button>
          {testSmtp.isSuccess && (
            <span data-testid="smtp-test-result" className="text-sm text-success">
              Test prebehol úspešne.
            </span>
          )}
          {testSmtp.isError && (
            <span data-testid="smtp-test-result" className="text-sm text-danger">
              {testSmtp.error.message}
            </span>
          )}
        </div>
      </Card>

      <Card>
        <CardTitle>Podpis</CardTitle>
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <input
              type="file"
              accept="image/png,image/jpeg"
              data-testid="signature-file"
              onChange={handleFile}
              className="block text-sm text-ink file:mr-4 file:rounded-xl file:border-0 file:bg-accent file:px-4 file:py-2.5 file:text-sm file:font-medium file:text-white file:transition hover:file:bg-accent-hover"
            />
            {uploadSignature.isError && (
              <p data-testid="signature-error" className="mt-2 text-sm text-danger">
                {uploadSignature.error.message || 'Nahranie podpisu zlyhalo'}
              </p>
            )}
            {live.hasSignature && (
              <Button
                type="button"
                variant="danger"
                data-testid="delete-signature"
                className="mt-4"
                disabled={deleteSignature.isPending}
                onClick={() => deleteSignature.mutate()}
              >
                Odstrániť podpis
              </Button>
            )}
          </div>
          {live.hasSignature && (
            <img
              data-testid="signature-preview"
              src={`${apiUrl}/files/signature?${cacheBust}`}
              alt="Podpis"
              className="h-24 rounded-xl border border-line bg-surface p-2"
            />
          )}
        </div>
      </Card>
    </div>
  );
}
