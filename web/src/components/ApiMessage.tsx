import { useTranslation } from 'react-i18next';

// Server error codes that have their own text; anything else is generic.
const KNOWN = new Set([
  'scope_missing', 'relogin_needed', 'esi_busy', 'esi_unavailable', 'sde_missing',
  'empty', 'too_large', 'no_header', 'unknown_ship', 'not_a_ship', 'unknown_lines',
  'name_taken', 'too_many_doctrines', 'too_many_fits', 'not_manager', 'not_found',
  'below_required', 'recommended_below_min', 'unknown_skill', 'network', 'already_running',
]);

export function ApiMessage({ code }: { code: string | null }) {
  const { t } = useTranslation();
  if (!code) return null;
  return <p className="error" role="alert">{t(`apiErrors.${KNOWN.has(code) ? code : 'generic'}`)}</p>;
}
