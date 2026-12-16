/** Error codes EVE SSO sign-in can come back with (?error= / ?add_error=); others read as sso_failed. */
const SSO_ERRORS = new Set(['not_permitted', 'blocked', 'esi_unavailable', 'sso_failed', 'too_many_characters']);

/** The i18n key for an SSO error code from the address. */
export const ssoErrorKey = (code: string) => `errors.${SSO_ERRORS.has(code) ? code : 'sso_failed'}`;
