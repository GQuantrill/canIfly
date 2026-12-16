import { useState } from 'react';

/** A destructive button that needs a second click (no browser dialog). */
export function ConfirmButton({ label, confirmLabel, onConfirm }: { label: string; confirmLabel: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return armed ? (
    <button className="btn btn-danger" onClick={() => { setArmed(false); onConfirm(); }} onBlur={() => setArmed(false)} autoFocus>
      {confirmLabel}
    </button>
  ) : (
    <button className="btn" onClick={() => setArmed(true)}>{label}</button>
  );
}
