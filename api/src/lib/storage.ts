import { TableClient, type TableEntity, odata } from '@azure/data-tables';
import { config } from './config.js';

/**
 * Azure Table Storage für alles, was Lernende schreiben (Fortschritt, Versuche, Zuweisungen).
 * PartitionKey ist immer die Entra-Objekt-ID (oid), damit Abfragen pro Person günstig sind.
 */

export interface IProgressEntity {
  partitionKey: string; // oid
  rowKey: string; // lessonId
  courseId: number;
  status: 'in_progress' | 'completed';
  score?: number;
  timeSeconds?: number;
  doneSteps?: string; // JSON-Array mit Asset-IDs
  completedAt?: string;
  updatedAt: string;
}

export interface ICourseStatusEntity {
  partitionKey: string; // oid
  rowKey: string; // courseId
  status: 'in_progress' | 'completed';
  percent: number;
  lastLessonId?: number;
  completedAt?: string;
  validUntil?: string;
  userName?: string;
  upn?: string;
  updatedAt: string;
}

export interface IAssignmentEntity {
  partitionKey: string; // oid
  rowKey: string; // courseId
  assignedAt: string;
  dueDate?: string;
  groupId?: string;
  userName?: string;
  upn?: string;
  lastReminderAt?: string;
}

export interface IQuizAttemptEntity {
  partitionKey: string; // oid
  rowKey: string; // `${lessonId}_${Zeitstempel}`
  lessonId: number;
  percent: number;
  passed: boolean;
  createdAt: string;
}

export interface IScormRegistrationEntity {
  partitionKey: string; // registrationId
  rowKey: 'r';
  oid: string;
  courseId: number;
  lessonId: number;
  provider: string;
  createdAt: string;
}

export type TableName = 'progress' | 'courseStatus' | 'assignments' | 'quizAttempts' | 'scormRegistrations';

const clients = new Map<TableName, Promise<TableClient>>();

export function table(name: TableName): Promise<TableClient> {
  let p = clients.get(name);
  if (!p) {
    p = (async () => {
      const client = TableClient.fromConnectionString(config.tablesConnection, name);
      try {
        await client.createTable();
      } catch {
        // existiert bereits
      }
      return client;
    })();
    clients.set(name, p);
  }
  return p;
}

export async function getEntity<T extends object>(name: TableName, pk: string, rk: string): Promise<T | undefined> {
  const client = await table(name);
  try {
    return (await client.getEntity<T>(pk, rk)) as unknown as T;
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode === 404) return undefined;
    throw e;
  }
}

export async function upsert<T extends object>(name: TableName, entity: T & { partitionKey: string; rowKey: string }): Promise<void> {
  const client = await table(name);
  await client.upsertEntity(entity as TableEntity<T>, 'Replace');
}

export async function listPartition<T extends object>(name: TableName, pk: string): Promise<T[]> {
  const client = await table(name);
  const result: T[] = [];
  for await (const e of client.listEntities<T>({ queryOptions: { filter: odata`PartitionKey eq ${pk}` } })) {
    result.push(e as unknown as T);
  }
  return result;
}

export async function listAll<T extends object>(name: TableName): Promise<T[]> {
  const client = await table(name);
  const result: T[] = [];
  for await (const e of client.listEntities<T>()) result.push(e as unknown as T);
  return result;
}

export async function deleteEntity(name: TableName, pk: string, rk: string): Promise<void> {
  const client = await table(name);
  try {
    await client.deleteEntity(pk, rk);
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode !== 404) throw e;
  }
}
