import * as React from 'react';
import { SearchBox } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { useApp } from '../AppContext';
import CourseTile from './CourseTile';

export default function CatalogView(): React.ReactElement {
  const { allCourses } = useApp();
  const [category, setCategory] = React.useState<string>('');
  const [search, setSearch] = React.useState('');

  const categories = React.useMemo(
    () => Array.from(new Set(allCourses.map(c => c.category).filter(c => c))).sort((a, b) => a.localeCompare(b, 'de-CH')),
    [allCourses]
  );

  const term = search.trim().toLowerCase();
  const filtered = allCourses.filter(c =>
    (!category || c.category === category) &&
    (!term || c.title.toLowerCase().indexOf(term) >= 0 || c.description.toLowerCase().indexOf(term) >= 0)
  );

  return (
    <div className={styles.stack}>
      <div className={styles.actions} style={{ justifyContent: 'space-between' }}>
        <h1 className={styles.h1}>{strings.CatalogTitle}</h1>
        <SearchBox
          placeholder={strings.SearchPlaceholder}
          ariaLabel={strings.SearchPlaceholder}
          value={search}
          onChange={(_e, v) => setSearch(v ?? '')}
          styles={{ root: { width: 280 } }}
        />
      </div>
      <div className={styles.chips} role="group" aria-label={strings.CatalogTitle}>
        {['', ...categories].map(cat => (
          <button
            key={cat || 'all'}
            type="button"
            className={`${styles.chip} ${category === cat ? styles.chipActive : ''}`}
            aria-pressed={category === cat}
            onClick={() => setCategory(cat)}
          >
            {cat || strings.FilterAll}
          </button>
        ))}
      </div>
      {filtered.length === 0
        ? <p className={styles.subtle}>{strings.NoCoursesFound}</p>
        : <div className={styles.catalog}>{filtered.map(c => <CourseTile key={c.id} course={c} />)}</div>}
    </div>
  );
}
