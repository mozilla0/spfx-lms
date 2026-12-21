import * as React from 'react';
import { ChoiceGroup, Dropdown, MessageBar, MessageBarType, Pivot, PivotItem, PrimaryButton, DefaultButton } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { format, useApp } from '../AppContext';
import { ErrorBox } from '../shared/Shared';
import type { IModule, IScormInspectResult, ScormProviderId } from '../../models';
import LearnerAdmin from './LearnerAdmin';

/** SCORM-Import für LMS-Admins: Paket prüfen, Dienst wählen, als Lektion anlegen. */
export default function AdminView(): React.ReactElement {
  const { dashboard, allCourses, courses, api } = useApp();
  const [provider, setProvider] = React.useState<ScormProviderId>('openscorm');
  const [file, setFile] = React.useState<File | undefined>(undefined);
  const [inspect, setInspect] = React.useState<IScormInspectResult | undefined>(undefined);
  const [courseId, setCourseId] = React.useState<number | undefined>(undefined);
  const [modules, setModules] = React.useState<IModule[]>([]);
  const [moduleId, setModuleId] = React.useState<number | undefined>(undefined);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(undefined);
  const [done, setDone] = React.useState<string | undefined>(undefined);

  React.useEffect(() => {
    setModules([]);
    setModuleId(undefined);
    if (courseId === undefined) return;
    courses.getStructure(courseId)
      .then(s => setModules(s.modules))
      .catch((e: unknown) => setError(e));
  }, [courseId, courses]);

  const [tab, setTab] = React.useState<string>('learners');
  const fileInput = React.useRef<HTMLInputElement>(null);

  if (!dashboard.isAdmin) {
    return <MessageBar messageBarType={MessageBarType.blocked}>{strings.AdminNoAccess}</MessageBar>;
  }

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0];
    setFile(f);
    setInspect(undefined);
    setDone(undefined);
    if (f) {
      run(async () => setInspect(await api.inspectScorm(f))).catch(() => undefined);
    }
  };

  const doImport = (): void => {
    if (!file || courseId === undefined || moduleId === undefined) return;
    run(async () => {
      const res = await api.importScorm(file, provider, courseId, moduleId);
      courses.clearCache();
      setDone(format(strings.AdminImported, res.title));
    }).catch(() => undefined);
  };

  return (
    <div className={styles.stack} style={{ maxWidth: 960 }}>
      <div>
        <h1 className={styles.h1}>{strings.AdminHeading}</h1>
        <p className={styles.subtle} style={{ margin: 0 }}>{strings.AdminHeadingIntro}</p>
      </div>

      <Pivot selectedKey={tab} onLinkClick={item => item?.props.itemKey && setTab(item.props.itemKey)} headersOnly>
        <PivotItem itemKey="learners" headerText={strings.AdminTabLearners} itemIcon="People" />
        <PivotItem itemKey="content" headerText={strings.AdminTabContent} itemIcon="Upload" />
        <PivotItem itemKey="certificate" headerText={strings.AdminTabCertificate} itemIcon="Ribbon" />
      </Pivot>

      {tab === 'learners' && <LearnerAdmin />}

      {tab === 'content' && (
        <>
          <div>
            <h2 className={styles.h2}>{strings.AdminTitle}</h2>
            <p className={styles.subtle} style={{ margin: 0 }}>{strings.AdminIntro}</p>
          </div>

      <section className={styles.card}>
        <h2 className={styles.h2}>1 · {strings.AdminProvider}</h2>
        <ChoiceGroup
          selectedKey={provider}
          onChange={(_e, o) => o && setProvider(o.key as ScormProviderId)}
          options={[
            { key: 'openscorm', text: `${strings.AdminProviderOpenScorm} – ${strings.AdminProviderOpenScormDesc}` },
            { key: 'scormcloud', text: `${strings.AdminProviderScormCloud} – ${strings.AdminProviderScormCloudDesc}` }
          ]}
        />
      </section>

      <section className={styles.card}>
        <h2 className={styles.h2}>2 · {strings.AdminUpload}</h2>
        <div className={styles.actions}>
          <input
            ref={fileInput}
            type="file"
            accept=".zip,application/zip"
            onChange={onFile}
            disabled={busy}
            aria-label={strings.AdminUpload}
            style={{ display: 'none' }}
          />
          <DefaultButton iconProps={{ iconName: 'Upload' }} text={strings.AdminChooseFile} disabled={busy} onClick={() => fileInput.current?.click()} />
          <span className={styles.subtle}>{file ? file.name : strings.AdminNoFile}</span>
        </div>
      </section>

      {inspect && (
        <section className={styles.card}>
          <h2 className={styles.h2}>3 · {strings.AdminDetected}</h2>
          <dl className={styles.dl}>
            <dt>Titel</dt><dd>{inspect.title}</dd>
            <dt>{strings.AdminStandard}</dt><dd>{inspect.standard} · {inspect.scoCount} SCO</dd>
            <dt>{strings.AdminLaunchFile}</dt><dd>{inspect.launchFile}</dd>
            {inspect.masteryScore !== undefined && <><dt>{strings.PassMark}</dt><dd>{inspect.masteryScore} %</dd></>}
          </dl>
          {inspect.warnings.map(w => (
            <MessageBar key={w} messageBarType={MessageBarType.warning} style={{ marginTop: 12 }}>{w}</MessageBar>
          ))}
        </section>
      )}

      {inspect && (
        <section className={styles.card}>
          <h2 className={styles.h2}>4 · {strings.AdminImport}</h2>
          <div className={styles.row} style={{ gap: 16 }}>
            <Dropdown
              label={strings.AdminTargetCourse}
              styles={{ root: { flex: '1 1 260px' } }}
              selectedKey={courseId}
              options={allCourses.map(c => ({ key: c.id, text: c.title }))}
              onChange={(_e, o) => o && setCourseId(Number(o.key))}
            />
            <Dropdown
              label={strings.AdminTargetModule}
              styles={{ root: { flex: '1 1 260px' } }}
              selectedKey={moduleId}
              disabled={modules.length === 0}
              options={modules.map(m => ({ key: m.id, text: m.title }))}
              onChange={(_e, o) => o && setModuleId(Number(o.key))}
            />
          </div>
          <div className={styles.actions} style={{ marginTop: 16 }}>
            <PrimaryButton
              text={strings.AdminImport}
              disabled={busy || courseId === undefined || moduleId === undefined}
              onClick={doImport}
            />
            <DefaultButton text={strings.Back} onClick={() => { setFile(undefined); setInspect(undefined); }} />
          </div>
        </section>
      )}

      {error !== undefined && <ErrorBox error={error} />}
      {done && <MessageBar messageBarType={MessageBarType.success}>{done}</MessageBar>}
        </>
      )}

      {tab === 'certificate' && (
        <>

      <section className={styles.card}>
        <h2 className={styles.h2}>{strings.AdminCertTitle}</h2>
        <p className={styles.subtle} style={{ margin: 0 }}>{strings.AdminCertIntro}</p>
        <div className={styles.actions}>
          <DefaultButton
            iconProps={{ iconName: 'PDF' }}
            text={strings.AdminCertPreview}
            disabled={busy}
            onClick={() => { run(() => api.previewCertificate()).catch(() => undefined); }}
          />
        </div>
      </section>
          {error !== undefined && <ErrorBox error={error} />}
        </>
      )}
    </div>
  );
}
