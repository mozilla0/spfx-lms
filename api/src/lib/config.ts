// Zentrale Konfiguration aus App Settings / local.settings.json.
// Secrets gehören in Key Vault und werden per Key-Vault-Referenz als App Setting eingebunden.

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`App Setting ${name} fehlt.`);
  return v;
}

function optional(name: string, fallback = ''): string {
  return process.env[name] ?? fallback;
}

export const config = {
  get tenantId(): string { return required('LMS_TENANT_ID'); },
  /** Erlaubte Audiences, kommagetrennt (App-ID-URI und/oder Client-ID der API). */
  get audiences(): string[] { return required('LMS_API_AUDIENCE').split(',').map(s => s.trim()).filter(Boolean); },
  get adminRole(): string { return optional('LMS_ADMIN_ROLE', 'LMS.Admin'); },
  get tablesConnection(): string { return required('LMS_TABLES_CONNECTION'); },
  /** Graph-Site-ID der Lernportal-Website: «host,siteGuid,webGuid» */
  get siteId(): string { return required('LMS_SITE_ID'); },
  get pseudonymSecret(): string { return required('LMS_PSEUDONYM_SECRET'); },
  get reminderSender(): string { return optional('LMS_REMINDER_SENDER'); },
  get portalUrl(): string { return optional('LMS_PORTAL_URL'); },
  get webhookSecret(): string { return required('SCORM_WEBHOOK_SECRET'); },
  scormCloud: {
    get appId(): string { return required('SCORMCLOUD_APP_ID'); },
    get secretKey(): string { return required('SCORMCLOUD_SECRET_KEY'); },
    get baseUrl(): string { return optional('SCORMCLOUD_BASE_URL', 'https://cloud.scorm.com/api/v2').replace(/\/$/, ''); }
  },
  openScorm: {
    get baseUrl(): string { return optional('OPENSCORM_BASE_URL').replace(/\/$/, ''); },
    get apiKey(): string { return optional('OPENSCORM_API_KEY'); }
  }
};
