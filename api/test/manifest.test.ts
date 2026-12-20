import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { inspectPackage } from '../src/scorm/manifest.js';

const scorm12 = `<?xml version="1.0"?>
<manifest identifier="kurs" xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion></metadata>
  <organizations default="org1">
    <organization identifier="org1">
      <title>Personendaten richtig behandeln</title>
      <item identifier="i1" identifierref="r1"><title>Training</title><adlcp:masteryscore>80</adlcp:masteryscore></item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="r1" type="webcontent" adlcp:scormtype="sco" href="index_lms.html"/>
  </resources>
</manifest>`;

const scorm2004 = `<?xml version="1.0"?>
<manifest identifier="k2" xmlns="http://www.imsglobal.org/xsd/imscp_v1p1" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_v1p3" xmlns:imsss="http://www.imsglobal.org/xsd/imsss">
  <metadata><schema>ADL SCORM</schema><schemaversion>2004 4th Edition</schemaversion></metadata>
  <organizations default="o"><organization identifier="o"><title>Kurs 2004</title>
    <item identifier="i" identifierref="r"><title>A</title>
      <imsss:sequencing><imsss:objectives><imsss:primaryObjective objectiveID="p" satisfiedByMeasure="true"><imsss:minNormalizedMeasure>0.75</imsss:minNormalizedMeasure></imsss:primaryObjective></imsss:objectives></imsss:sequencing>
    </item></organization></organizations>
  <resources><resource identifier="r" type="webcontent" adlcp:scormType="sco" href="start.html"/></resources>
</manifest>`;

test('SCORM 1.2 wird erkannt', () => {
  const zip = zipSync({ 'imsmanifest.xml': strToU8(scorm12), 'index_lms.html': strToU8('<html></html>') });
  const info = inspectPackage(zip);
  assert.equal(info.standard, 'SCORM 1.2');
  assert.equal(info.title, 'Personendaten richtig behandeln');
  assert.equal(info.launchFile, 'index_lms.html');
  assert.equal(info.masteryScore, 80);
  assert.equal(info.warnings.length, 0);
});

test('SCORM 2004 mit Sequencing erzeugt Warnungen', () => {
  const zip = zipSync({ 'imsmanifest.xml': strToU8(scorm2004) });
  const info = inspectPackage(zip);
  assert.equal(info.standard, 'SCORM 2004');
  assert.equal(info.launchFile, 'start.html');
  assert.equal(info.masteryScore, 75);
  assert.ok(info.hasSequencing);
  assert.equal(info.warnings.length, 2);
});

test('Paket ohne Manifest wird abgelehnt', () => {
  const zip = zipSync({ 'index.html': strToU8('<html></html>') });
  assert.throws(() => inspectPackage(zip), /imsmanifest\.xml/);
});
