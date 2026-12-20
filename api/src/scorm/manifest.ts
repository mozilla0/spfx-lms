import { unzipSync, strFromU8 } from 'fflate';
import { XMLParser } from 'fast-xml-parser';

export interface IManifestInfo {
  title: string;
  standard: 'SCORM 1.2' | 'SCORM 2004' | 'xAPI' | 'cmi5' | 'Unbekannt';
  launchFile: string;
  scoCount: number;
  masteryScore?: number;
  hasSequencing: boolean;
  warnings: string[];
}

type Node = Record<string, unknown>;

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

function text(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (v && typeof v === 'object' && '#text' in (v as Node)) return text((v as Node)['#text']);
  return '';
}

/** Max. entpackte Grösse, damit eine «ZIP-Bombe» die Function nicht lahmlegt. */
const MAX_UNPACKED = 1024 * 1024 * 1024;

/**
 * Liest imsmanifest.xml (SCORM) bzw. tincan.xml / cmi5.xml aus einem Paket.
 * Wirft einen Fehler mit verständlicher Meldung, wenn das Paket ungültig ist.
 */
export function inspectPackage(zip: Uint8Array): IManifestInfo {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, {
      filter: f => {
        total += f.originalSize;
        if (total > MAX_UNPACKED) throw new Error('Das Paket ist entpackt grösser als 1 GB.');
        // Nur die Manifeste entpacken, Inhalte braucht es für die Prüfung nicht
        return /^(imsmanifest\.xml|tincan\.xml|cmi5\.xml)$/i.test(f.name);
      }
    });
  } catch (e) {
    throw new Error(`Die Datei ist kein gültiges ZIP-Archiv. ${(e as Error).message}`);
  }

  const find = (name: string): string | undefined => {
    const key = Object.keys(files).find(k => k.toLowerCase() === name);
    return key ? strFromU8(files[key]) : undefined;
  };

  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true });

  const cmi5 = find('cmi5.xml');
  if (cmi5) {
    const doc = parser.parse(cmi5) as Node;
    const course = ((doc.courseStructure as Node | undefined)?.course ?? {}) as Node;
    const au = asArray((doc.courseStructure as Node | undefined)?.au as Node | Node[]);
    return {
      title: text((course.title as Node | undefined)?.langstring) || 'cmi5-Kurs',
      standard: 'cmi5',
      launchFile: text(au[0]?.url),
      scoCount: au.length,
      hasSequencing: false,
      warnings: ['cmi5 wird nur von SCORM Cloud unterstützt.']
    };
  }

  const manifestXml = find('imsmanifest.xml');
  if (!manifestXml) {
    if (find('tincan.xml')) {
      const doc = parser.parse(find('tincan.xml') ?? '') as Node;
      const activity = asArray(((doc.tincan as Node | undefined)?.activities as Node | undefined)?.activity as Node | Node[])[0] ?? {};
      return {
        title: text(activity.name) || 'xAPI-Kurs',
        standard: 'xAPI',
        launchFile: text(activity.launch),
        scoCount: 1,
        hasSequencing: false,
        warnings: []
      };
    }
    throw new Error('Im Paket fehlt imsmanifest.xml im Hauptverzeichnis.');
  }

  const doc = parser.parse(manifestXml) as Node;
  const manifest = (doc.manifest ?? {}) as Node;
  const schemaVersion = text((manifest.metadata as Node | undefined)?.schemaversion);
  const resources = asArray((manifest.resources as Node | undefined)?.resource as Node | Node[]);
  const scoResources = resources.filter(r => {
    const t = text(r['@scormtype'] ?? r['@scormType']).toLowerCase();
    return t === 'sco';
  });

  const is2004 = /2004|CAM 1\.3/i.test(schemaVersion) || resources.some(r => r['@scormType'] !== undefined);
  const orgs = asArray((manifest.organizations as Node | undefined)?.organization as Node | Node[]);
  const defaultOrgId = text((manifest.organizations as Node | undefined)?.['@default']);
  const org = orgs.find(o => text(o['@identifier']) === defaultOrgId) ?? orgs[0] ?? {};

  // Erstes Item mit Ressource suchen (rekursiv)
  const findFirstItem = (node: Node): Node | undefined => {
    for (const item of asArray(node.item as Node | Node[])) {
      if (item['@identifierref']) return item;
      const nested = findFirstItem(item);
      if (nested) return nested;
    }
    return undefined;
  };
  const firstItem = findFirstItem(org);
  const launchRes = firstItem ? resources.find(r => text(r['@identifier']) === text(firstItem['@identifierref'])) : scoResources[0];

  let masteryScore: number | undefined;
  if (firstItem) {
    const ms = Number(text(firstItem.masteryscore));
    if (Number.isFinite(ms) && ms > 0) masteryScore = ms;
    const seq = firstItem.sequencing as Node | undefined;
    const min = Number(text(((seq?.objectives as Node | undefined)?.primaryObjective as Node | undefined)?.minNormalizedMeasure));
    if (Number.isFinite(min) && min > 0) masteryScore = Math.round(min * 100);
  }

  const hasSequencing = /<(\w+:)?sequencing[\s>]/.test(manifestXml);
  const warnings: string[] = [];
  if (is2004) warnings.push('SCORM 2004 läuft nicht auf OpenSCORM. Bitte SCORM Cloud wählen oder beim Anbieter einen Export als SCORM 1.2 anfragen.');
  if (hasSequencing) warnings.push('Das Paket nutzt Sequencing-Regeln. Diese werden nur von SCORM Cloud vollständig unterstützt.');
  if (scoResources.length > 1) warnings.push(`Das Paket enthält ${scoResources.length} Lerneinheiten (SCO). Der Fortschritt wird für das ganze Paket gezählt.`);

  return {
    title: text((org.title as unknown)) || text(manifest['@identifier']) || 'SCORM-Paket',
    standard: is2004 ? 'SCORM 2004' : 'SCORM 1.2',
    launchFile: text(launchRes?.['@href']),
    scoCount: Math.max(1, scoResources.length),
    masteryScore,
    hasSequencing,
    warnings
  };
}
