import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/client';
import type { UnknownLine } from '../api/types';
import { errorCode } from '../lib/useApi';
import { ApiMessage } from './ApiMessage';
import { LabelInput } from './LabelInput';

/** Lines the SDE doesn't know (fit and optional items), and "save anyway". */
export function UnknownLines({ unknown, optionalUnknown = [], busy = false, onSaveAnyway }: {
  unknown: UnknownLine[];
  optionalUnknown?: UnknownLine[];
  busy?: boolean;
  onSaveAnyway: () => void;
}) {
  const { t } = useTranslation();
  const list = (lines: UnknownLine[], prefix: string) => (
    <ul>{lines.map((u) => <li key={`${prefix}${u.lineNo}:${u.text}`}>{t('fit.line', { n: u.lineNo })}: {u.text}</li>)}</ul>
  );
  return (
    <div className="warn-box">
      <p>{t('fit.unknownTitle')}</p>
      {unknown.length > 0 && list(unknown, '')}
      {optionalUnknown.length > 0 && <><p>{t('fit.optional.title')}</p>{list(optionalUnknown, 'o')}</>}
      <p className="muted small">{t('fit.unknownHint')}</p>
      <button type="button" className="btn" disabled={busy} onClick={onSaveAnyway}>{t('fit.saveAnyway')}</button>
    </div>
  );
}

/** The optional items box: item lines a fit may carry, whose skills don't count. */
export function OptionalBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="muted small">{t('fit.optional.hint')}</p>
      <textarea className="input eft" rows={4} spellCheck={false} maxLength={5000} aria-label={t('fit.optional.title')}
        value={value} onChange={(e) => onChange(e.target.value)} />
    </>
  );
}

/** Paste EFT (and optional items); shows unrecognised lines and lets the manager save anyway. */
export function EftForm({ submitLabel, onSubmit, withName = false, roleSuggestions, initialOptional = '' }: {
  submitLabel: string;
  /** The optional items box starts with this (replacing a fit keeps its optional items). */
  initialOptional?: string;
  /** Also ask for a name and a role (adding a fit; not when replacing one). */
  withName?: boolean;
  roleSuggestions?: string[];
  onSubmit: (body: { eft: string; optional: string; name?: string; role?: string; acceptUnknown?: boolean }) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [eft, setEft] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<UnknownLine[] | null>(null);
  const [optional, setOptional] = useState(initialOptional);
  const [optionalUnknown, setOptionalUnknown] = useState<UnknownLine[]>([]);

  const send = (acceptUnknown: boolean) => {
    setBusy(true);
    setError(null);
    onSubmit({
      eft,
      optional,
      ...(withName && name.trim() ? { name: name.trim() } : {}),
      ...(withName && role.trim() ? { role: role.trim() } : {}),
      ...(acceptUnknown ? { acceptUnknown } : {}),
    })
      .then(() => { setEft(''); setName(''); setRole(''); setOptional(''); setUnknown(null); setOptionalUnknown([]); setBusy(false); })
      .catch((err) => {
        setBusy(false);
        if (err instanceof ApiError && err.code === 'unknown_lines') {
          const body = err.body as { unknown?: UnknownLine[]; optionalUnknown?: UnknownLine[] };
          setUnknown(body.unknown ?? []);
          setOptionalUnknown(body.optionalUnknown ?? []);
          return;
        }
        setError(errorCode(err));
      });
  };

  return (
    <form className="eft-form" onSubmit={(e) => { e.preventDefault(); send(false); }}>
      <p className="muted small">{t('fit.pasteHint')}</p>
      <textarea className="input eft" rows={12} spellCheck={false} aria-label={t('fit.eft')}
        value={eft} onChange={(e) => { setEft(e.target.value); setUnknown(null); }} />
      <OptionalBox value={optional} onChange={(v) => { setOptional(v); setUnknown(null); }} />
      {withName && (
        <input className="input" maxLength={100} placeholder={t('fit.nameOptional')} aria-label={t('fit.nameOptional')}
          value={name} onChange={(e) => setName(e.target.value)} />
      )}
      {withName && <LabelInput kind="role" value={role} onChange={setRole} suggestions={roleSuggestions ?? []} />}
      <ApiMessage code={error} />
      {unknown && <UnknownLines unknown={unknown} optionalUnknown={optionalUnknown} busy={busy} onSaveAnyway={() => send(true)} />}
      <div className="row">
        <button className="btn" disabled={busy || !eft.trim()}>{submitLabel}</button>
      </div>
    </form>
  );
}
