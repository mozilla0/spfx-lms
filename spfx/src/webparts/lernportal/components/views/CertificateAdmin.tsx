import * as React from 'react';
import { ChoiceGroup, DefaultButton, MessageBar, MessageBarType, PrimaryButton, TextField } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { useApp } from '../AppContext';
import { ErrorBox, Loading } from '../shared/Shared';
import type { IBrandingState, ICertificateSettings } from '../../services/BrandingService';

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Zertifikat gestalten: Logo, Hintergrund, Farben, Aussteller, Rahmen – mit Vorschau über die API. */
export default function CertificateAdmin(): React.ReactElement {
  const { api, branding } = useApp();
  const [state, setState] = React.useState<IBrandingState | undefined>(undefined);
  const [form, setForm] = React.useState<ICertificateSettings>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(undefined);
  const [done, setDone] = React.useState<string | undefined>(undefined);
  const logoInput = React.useRef<HTMLInputElement>(null);
  const bgInput = React.useRef<HTMLInputElement>(null);

  const reload = async (): Promise<void> => {
    const s = await branding.load();
    setState(s);
    setForm({ accent: '#3D5F82', text: '#14181D', border: 'auto', ...s.settings });
  };

  React.useEffect(() => {
    reload().catch(e => setError(e));
  }, []);

  const run = async (fn: () => Promise<void>, message: string): Promise<void> => {
    setBusy(true);
    setError(undefined);
    setDone(undefined);
    try {
      await fn();
      await reload();
      setDone(message);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const pick = (base: 'logo' | 'hintergrund'): ((e: React.ChangeEvent<HTMLInputElement>) => void) => (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) run(() => branding.uploadImage(base, file), strings.CertSaved).catch(() => undefined);
  };

  if (!state && error === undefined) return <Loading />;

  const colorField = (key: 'accent' | 'text', label: string): React.ReactElement => (
    <div className={styles.certColor}>
      <TextField
        label={label}
        value={form[key] ?? ''}
        onChange={(_e, v) => setForm({ ...form, [key]: v ?? '' })}
        errorMessage={form[key] && !HEX.test(form[key] as string) ? strings.CertColorInvalid : undefined}
        styles={{ root: { flex: 1 } }}
      />
      <input
        type="color"
        aria-label={label}
        value={HEX.test(form[key] ?? '') ? form[key] : '#000000'}
        onChange={e => setForm({ ...form, [key]: e.target.value.toUpperCase() })}
        className={styles.certSwatch}
      />
    </div>
  );

  const imageBlock = (base: 'logo' | 'hintergrund', title: string, hint: string, url: string | undefined,
    input: React.RefObject<HTMLInputElement>): React.ReactElement => (
    <div className={styles.certImage}>
      <strong>{title}</strong>
      <span className={styles.subtle} style={{ fontSize: 13 }}>{hint}</span>
      <div className={styles.certThumb}>
        {url ? <img src={url} alt={title} /> : <span className={styles.subtle}>{strings.CertNone}</span>}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg" style={{ display: 'none' }} onChange={pick(base)} />
      <div className={styles.actions}>
        <DefaultButton iconProps={{ iconName: 'Upload' }} text={url ? strings.CertReplace : strings.CertUpload} disabled={busy} onClick={() => input.current?.click()} />
        {url && (
          <DefaultButton iconProps={{ iconName: 'Delete' }} text={strings.CertRemove} disabled={busy}
            onClick={() => { run(() => branding.remove(base), strings.CertSaved).catch(() => undefined); }} />
        )}
      </div>
    </div>
  );

  const valid = (!form.accent || HEX.test(form.accent)) && (!form.text || HEX.test(form.text));

  return (
    <div className={styles.stack}>
      <section className={`${styles.card} ${styles.learnerCard}`}>
        <div>
          <h2 className={styles.h2} style={{ marginBottom: 6 }}>{strings.AdminCertTitle}</h2>
          <p className={styles.subtle} style={{ margin: 0, lineHeight: 1.5 }}>{strings.CertIntro}</p>
        </div>
        {state?.libraryMissing && <MessageBar>{strings.CertLibraryMissing}</MessageBar>}

        <div className={styles.certImages}>
          {imageBlock('logo', strings.CertLogo, strings.CertLogoHint, state?.logoUrl, logoInput)}
          {imageBlock('hintergrund', strings.CertBackground, strings.CertBackgroundHint, state?.backgroundUrl, bgInput)}
        </div>
      </section>

      <section className={`${styles.card} ${styles.learnerCard}`}>
        <h2 className={styles.h2} style={{ margin: 0 }}>{strings.CertTextAndColors}</h2>
        <div className={styles.certImages}>
          {colorField('accent', strings.CertAccent)}
          {colorField('text', strings.CertTextColor)}
        </div>
        <TextField
          label={strings.CertIssuer}
          description={strings.CertIssuerHint}
          value={form.issuer ?? ''}
          onChange={(_e, v) => setForm({ ...form, issuer: v ?? '' })}
          maxLength={80}
        />
        <ChoiceGroup
          label={strings.CertBorder}
          selectedKey={form.border ?? 'auto'}
          onChange={(_e, o) => o && setForm({ ...form, border: o.key as ICertificateSettings['border'] })}
          options={[
            { key: 'auto', text: strings.CertBorderAuto },
            { key: 'true', text: strings.CertBorderOn },
            { key: 'false', text: strings.CertBorderOff }
          ]}
          styles={{ flexContainer: { display: 'flex', gap: 24, flexWrap: 'wrap' } }}
        />
        <div className={styles.actions}>
          <PrimaryButton
            text={strings.CertSave}
            disabled={busy || !valid}
            onClick={() => { run(() => branding.saveSettings(form), strings.CertSaved).catch(() => undefined); }}
          />
          <DefaultButton
            iconProps={{ iconName: 'PDF' }}
            text={strings.AdminCertPreview}
            disabled={busy}
            onClick={() => {
              setError(undefined);
              api.previewCertificate().catch(e => setError(e));
            }}
          />
        </div>
        <span className={styles.subtle} style={{ fontSize: 13 }}>{strings.CertPreviewHint}</span>
      </section>

      {error !== undefined && <ErrorBox error={error} />}
      {done && <MessageBar messageBarType={MessageBarType.success}>{done}</MessageBar>}
    </div>
  );
}
