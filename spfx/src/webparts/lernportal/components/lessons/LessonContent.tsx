import * as React from 'react';
import { Link } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { safeUrl, type ILessonProps } from './lessonTypes';
import LpLesson from './LpLesson';
import ScormLesson from './ScormLesson';
import QuizLesson from './QuizLesson';

/** Zeigt den Inhalt einer Lektion je nach Typ. */
export default function LessonContent(props: ILessonProps): React.ReactElement {
  const { lesson } = props;
  const url = safeUrl(lesson.url);

  switch (lesson.type) {
    case 'LP-Playlist':
      return <LpLesson {...props} />;
    case 'SCORM':
      return <ScormLesson {...props} />;
    case 'Quiz':
      return <QuizLesson {...props} />;
    case 'Video':
      return (
        <>
          {url && (
            <iframe
              className={styles.frame}
              src={url}
              title={lesson.title}
              allow="autoplay; fullscreen; picture-in-picture"
              allowFullScreen
            />
          )}
          {lesson.html && <RichText html={lesson.html} />}
        </>
      );
    case 'Seite':
    case 'Datei':
      return (
        <>
          {url && (
            <>
              <div className={styles.frameBar}>
                <span className={styles.grow}>{lesson.title}</span>
                <Link href={url} target="_blank" rel="noopener noreferrer">{strings.OpenInNewTab}</Link>
              </div>
              <iframe className={styles.frameTall} src={url} title={lesson.title} />
            </>
          )}
          {lesson.html && <RichText html={lesson.html} />}
        </>
      );
    default:
      return <RichText html={lesson.html} />;
  }
}

/**
 * Rich-Text aus dem SharePoint-Feld «LmsInhalt». SharePoint bereinigt erweiterte Textfelder
 * beim Speichern; zusätzlich werden hier Skripte und Event-Attribute entfernt.
 */
function RichText(props: { html: string }): React.ReactElement {
  const clean = React.useMemo(() => {
    const doc = new DOMParser().parseFromString(props.html, 'text/html');
    doc.querySelectorAll('script, style, iframe, object, embed').forEach(n => n.remove());
    doc.querySelectorAll('*').forEach(el => {
      Array.from(el.attributes).forEach(a => {
        if (a.name.toLowerCase().startsWith('on') || /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name);
      });
    });
    return doc.body.innerHTML;
  }, [props.html]);
  return <div className={styles.richText} dangerouslySetInnerHTML={{ __html: clean }} />;
}
