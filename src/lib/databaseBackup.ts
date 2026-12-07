import { SupabaseClient } from '@supabase/supabase-js';
import { primarySupabase, backupSupabase } from './supabase';
import {
  DatabaseNode,
  ensureClusterNodesReady,
  fetchAllRowsWithPagination,
  getClientForNode,
  getClusterNodes,
  getNodeForSchool
} from './clusterManager';

export type BackupMode = 'full' | 'exam_only';

export interface BackupProgress {
  percent: number;
  currentStep: string;
  nodeName: string;
  tableName?: string;
  completedTasks: number;
  totalTasks: number;
  rowsCollected: number;
}

export interface NodeSnapshot {
  nodeId: string;
  nodeName: string;
  supabaseUrl: string;
  tables: Record<string, any[]>;
  rowCounts: Record<string, number>;
  errors: Record<string, string>;
}

export interface DatabaseBackupSnapshot {
  format: 'SASI_FULL_DB_BACKUP_V1';
  exportedAt: string;
  mode: BackupMode;
  appName: string;
  summary: {
    totalRows: number;
    nodesCount: number;
    masterTableCounts: Record<string, number>;
    clusterTableCounts: Record<string, Record<string, number>>;
    mergedAttemptsCount: number;
    mergedAnswersCount: number;
    warnings: string[];
  };
  master: NodeSnapshot;
  clusters: NodeSnapshot[];
  merged_exam_data: {
    student_attempts: any[];
    student_answers: any[];
  };
}

export const MASTER_FULL_TABLES = [
  'schools',
  'subjects',
  'user_profiles',
  'teachers',
  'supervisors',
  'cluster_nodes',
  'context_presets',
  'blueprints',
  'blueprint_items',
  'question_bank',
  'question_options',
  'question_writer_assignments',
  'exam_packages',
  'exam_package_questions',
  'exam_sessions',
  'student_attempts',
  'student_answers',
  'exam_bap_reports',
  'public_articles',
  'teaching_resources',
  'teacher_contributions',
  'developer_profiles',
  'quick_links',
  'portal_widget_settings'
] as const;

export const MASTER_EXAM_TABLES = [
  'schools',
  'subjects',
  'user_profiles',
  'exam_packages',
  'exam_package_questions',
  'exam_sessions',
  'student_attempts',
  'student_answers',
  'exam_bap_reports'
] as const;

export const SHARD_FULL_TABLES = [
  'user_profiles',
  'teachers',
  'student_attempts',
  'student_answers'
] as const;

export const SHARD_EXAM_TABLES = [
  'user_profiles',
  'student_attempts',
  'student_answers'
] as const;

const DR_BACKUP_TABLES = [
  'exam_sessions',
  'student_attempts',
  'student_answers',
  'user_profiles'
] as const;

function isMissingTableError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === 'PGRST205' || code === '42P01' || msg.includes('does not exist') || msg.includes('schema cache');
}

function formatLocalTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

/**
 * Mengambil seluruh baris data dari sebuah node Supabase untuk daftar tabel tertentu
 */
async function exportNodeTables(
  node: Pick<DatabaseNode, 'id' | 'name' | 'supabaseUrl'>,
  client: SupabaseClient,
  tables: readonly string[],
  state: { completedTasks: number; totalTasks: number; rowsCollected: number; warnings: string[] },
  onProgress?: (progress: BackupProgress) => void
): Promise<NodeSnapshot> {
  const resultTables: Record<string, any[]> = {};
  const rowCounts: Record<string, number> = {};
  const errors: Record<string, string> = {};

  for (const table of tables) {
    let tableErr: any = null;
    if (onProgress) {
      onProgress({
        percent: Math.min(98, Math.round((state.completedTasks / Math.max(1, state.totalTasks)) * 100)),
        currentStep: `Mengunduh tabel ${table} dari ${node.name}...`,
        nodeName: node.name,
        tableName: table,
        completedTasks: state.completedTasks,
        totalTasks: state.totalTasks,
        rowsCollected: state.rowsCollected
      });
    }

    const rows = await fetchAllRowsWithPagination(
      client,
      table,
      (msg) => {
        if (onProgress) {
          const match = msg.match(/\((\d+)/);
          const partialCount = match ? Number(match[1]) : 0;
          onProgress({
            percent: Math.min(98, Math.round((state.completedTasks / Math.max(1, state.totalTasks)) * 100)),
            currentStep: `${node.name}: ${msg}`,
            nodeName: node.name,
            tableName: table,
            completedTasks: state.completedTasks,
            totalTasks: state.totalTasks,
            rowsCollected: state.rowsCollected + partialCount
          });
        }
      },
      (err) => {
        tableErr = err;
      }
    );

    if (tableErr) {
      const msg = tableErr?.message || String(tableErr);
      errors[table] = msg;
      if (!isMissingTableError(tableErr)) {
        state.warnings.push(`${node.name} -> ${table}: ${msg}`);
      }
    }

    resultTables[table] = rows;
    rowCounts[table] = rows.length;
    state.rowsCollected += rows.length;
    state.completedTasks += 1;
  }

  return {
    nodeId: node.id,
    nodeName: node.name,
    supabaseUrl: node.supabaseUrl,
    tables: resultTables,
    rowCounts,
    errors
  };
}

/**
 * Menggabungkan student_attempts & student_answers lintas Master + Shard tanpa duplikasi
 */
function buildMergedExamData(master: NodeSnapshot, clusters: NodeSnapshot[]): {
  student_attempts: any[];
  student_answers: any[];
} {
  const attemptByPair = new Map<string, any>();
  const allSources = [master, ...clusters];

  for (const snap of allSources) {
    const isMaster = snap.nodeId === master.nodeId;
    const attempts = snap.tables['student_attempts'] || [];
    for (const att of attempts) {
      const pairKey = (att.student_id && att.session_id)
        ? `${att.student_id}::${att.session_id}`
        : `id::${att.id}`;
      const prev = attemptByPair.get(pairKey);
      const attDone = att.status === 'completed' ? 1 : 0;
      const prevDone = prev?.status === 'completed' ? 1 : 0;
      const attAns = Number(att.answered_count || 0);
      const prevAns = Number(prev?.answered_count || 0);
      const attScore = Number(att.final_score ?? -1);
      const prevScore = Number(prev?.final_score ?? -1);

      // Prioritaskan data selesai -> jawaban terbanyak -> skor tertinggi -> shard kluster dibanding mirror master
      if (
        !prev ||
        attDone > prevDone ||
        (attDone === prevDone && attAns > prevAns) ||
        (attDone === prevDone && attAns === prevAns && attScore > prevScore) ||
        (attDone === prevDone && attAns === prevAns && attScore === prevScore && !isMaster)
      ) {
        attemptByPair.set(pairKey, { ...att, _source_node: snap.nodeName });
      }
    }
  }

  const answerByKey = new Map<string, any>();
  for (const snap of allSources) {
    const answers = snap.tables['student_answers'] || [];
    for (const ans of answers) {
      const key = (ans.attempt_id && ans.question_id)
        ? `${ans.attempt_id}::${ans.question_id}`
        : `id::${ans.id}`;
      const prev = answerByKey.get(key);
      const curTs = ans.updated_at ? new Date(ans.updated_at).getTime() : 0;
      const prevTs = prev?.updated_at ? new Date(prev.updated_at).getTime() : 0;
      if (!prev || curTs >= prevTs) {
        answerByKey.set(key, ans);
      }
    }
  }

  return {
    student_attempts: Array.from(attemptByPair.values()),
    student_answers: Array.from(answerByKey.values())
  };
}

/**
 * Mengekspor seluruh isi database dari Master Hub dan seluruh Kluster Shard aktif
 */
export async function exportFullDatabaseBackup(
  options: { mode?: BackupMode; includeBackupNode?: boolean } = {},
  onProgress?: (progress: BackupProgress) => void
): Promise<DatabaseBackupSnapshot> {
  const mode: BackupMode = options.mode || 'full';
  const includeBackupNode = Boolean(options.includeBackupNode);

  await ensureClusterNodesReady(2500);
  const allNodes = getClusterNodes();

  const masterNode = allNodes.find(n => n.isMaster || n.id === 'node-master-hub') || {
    id: 'node-master-hub',
    name: 'Master Node Pusat',
    supabaseUrl: '',
    supabaseAnonKey: '',
    isMaster: true,
    isActive: true,
    assignedSchoolIds: [],
    maxPoolSize: 15,
    maxClients: 200
  };

  const shardNodes = allNodes.filter(
    n => !n.isMaster && n.id !== 'node-backup-dr-01' && n.isActive
  );
  const drNode = includeBackupNode
    ? allNodes.find(n => n.id === 'node-backup-dr-01' && n.isActive)
    : undefined;

  const masterTables = mode === 'full' ? MASTER_FULL_TABLES : MASTER_EXAM_TABLES;
  const shardTables = mode === 'full' ? SHARD_FULL_TABLES : SHARD_EXAM_TABLES;

  const totalTasks =
    masterTables.length +
    shardNodes.length * shardTables.length +
    (drNode ? DR_BACKUP_TABLES.length : 0);

  const state = {
    completedTasks: 0,
    totalTasks,
    rowsCollected: 0,
    warnings: [] as string[]
  };

  // Master Hub selalu membaca langsung dari primarySupabase agar tidak terdampak failover lokal saat backup
  const masterSnap = await exportNodeTables(
    masterNode,
    primarySupabase,
    masterTables,
    state,
    onProgress
  );

  const clusterSnaps: NodeSnapshot[] = [];
  for (const shard of shardNodes) {
    const client = getClientForNode(shard);
    const snap = await exportNodeTables(shard, client, shardTables, state, onProgress);
    clusterSnaps.push(snap);
  }

  if (drNode) {
    const drSnap = await exportNodeTables(drNode, backupSupabase, DR_BACKUP_TABLES, state, onProgress);
    clusterSnaps.push(drSnap);
  }

  if (onProgress) {
    onProgress({
      percent: 99,
      currentStep: 'Menyatukan & mengemas arsip JSON lintas kluster...',
      nodeName: 'Pengemasan Akhir',
      completedTasks: state.completedTasks,
      totalTasks: state.totalTasks,
      rowsCollected: state.rowsCollected
    });
  }

  const shardOnlySnaps = clusterSnaps.filter(c => c.nodeId !== 'node-backup-dr-01');
  const merged = buildMergedExamData(masterSnap, shardOnlySnaps);

  const clusterTableCounts: Record<string, Record<string, number>> = {};
  for (const c of clusterSnaps) {
    clusterTableCounts[c.nodeName] = c.rowCounts;
  }

  const snapshot: DatabaseBackupSnapshot = {
    format: 'SASI_FULL_DB_BACKUP_V1',
    exportedAt: new Date().toISOString(),
    mode,
    appName: 'SASI CBT Indonesia',
    summary: {
      totalRows: state.rowsCollected,
      nodesCount: 1 + clusterSnaps.length,
      masterTableCounts: masterSnap.rowCounts,
      clusterTableCounts,
      mergedAttemptsCount: merged.student_attempts.length,
      mergedAnswersCount: merged.student_answers.length,
      warnings: state.warnings
    },
    master: masterSnap,
    clusters: clusterSnaps,
    merged_exam_data: merged
  };

  if (onProgress) {
    onProgress({
      percent: 100,
      currentStep: 'Backup selesai! Mengunduh file ke perangkat...',
      nodeName: 'Selesai',
      completedTasks: state.totalTasks,
      totalTasks: state.totalTasks,
      rowsCollected: state.rowsCollected
    });
  }

  return snapshot;
}

/**
 * Memicu download file JSON backup ke browser admin
 */
export function triggerBackupDownload(snapshot: DatabaseBackupSnapshot): { fileName: string; fileSizeBytes: number } {
  const jsonString = JSON.stringify(snapshot);
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
  const stamp = formatLocalTimestamp(new Date(snapshot.exportedAt || Date.now()));
  const modeTag = snapshot.mode === 'exam_only' ? 'UJIAN_SISWA' : 'FULL_DB';
  const fileName = `SASI_BACKUP_${modeTag}_${stamp}.json`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 10000);

  return {
    fileName,
    fileSizeBytes: blob.size
  };
}

/**
 * Validasi & parse isi file JSON hasil backup SASI
 */
export function parseBackupFileContent(rawText: string): DatabaseBackupSnapshot {
  const parsed = JSON.parse(rawText);
  if (!parsed || parsed.format !== 'SASI_FULL_DB_BACKUP_V1' || !parsed.master?.tables) {
    throw new Error('Format file tidak dikenali sebagai arsip Backup Database SASI v1.');
  }
  return parsed as DatabaseBackupSnapshot;
}

async function upsertRowsChunked(
  client: SupabaseClient,
  table: string,
  rows: any[],
  onConflict?: string
): Promise<{ ok: number; failed: number; lastError?: string }> {
  let ok = 0;
  let failed = 0;
  let lastError: string | undefined;
  const CHUNK = 50;

  for (let i = 0; i < rows.length; i += CHUNK) {
    const batch = rows.slice(i, i + CHUNK);
    const { error } = await (client.from(table) as any).upsert(
      batch,
      onConflict ? { onConflict } : undefined
    );
    if (!error) {
      ok += batch.length;
    } else {
      lastError = error.message;
      for (const row of batch) {
        const { error: singleErr } = await (client.from(table) as any).upsert(
          row,
          onConflict ? { onConflict } : undefined
        );
        if (!singleErr) {
          ok += 1;
        } else {
          failed += 1;
          lastError = singleErr.message;
        }
      }
    }
  }

  return { ok, failed, lastError };
}

/**
 * Memulihkan data dari file JSON backup ke Master & Shard Kluster tanpa menghapus data yang sudah ada (Upsert Aman)
 */
export async function restoreFromDatabaseBackup(
  snapshot: DatabaseBackupSnapshot,
  scope: 'exam_results' | 'all_master_and_exam',
  onProgress?: (msg: string) => void
): Promise<{ totalRestored: number; totalFailed: number; notes: string[] }> {
  await ensureClusterNodesReady(2500);

  let totalRestored = 0;
  let totalFailed = 0;
  const notes: string[] = [];

  const masterRestoreOrder: readonly string[] = scope === 'all_master_and_exam'
    ? [
        'schools',
        'subjects',
        'user_profiles',
        'teachers',
        'supervisors',
        'context_presets',
        'blueprints',
        'blueprint_items',
        'question_bank',
        'question_options',
        'question_writer_assignments',
        'exam_packages',
        'exam_package_questions',
        'exam_sessions',
        'exam_bap_reports'
      ]
    : ['exam_sessions'];

  // 1. Pulihkan tabel Master (non-destructive upsert)
  for (const table of masterRestoreOrder) {
    const rows = snapshot.master.tables[table] || [];
    if (rows.length === 0) continue;
    if (onProgress) onProgress(`Memulihkan ${rows.length} baris ke Master.${table}...`);
    const conflictCol = table === 'user_profiles' ? 'username' : undefined;
    const res = await upsertRowsChunked(primarySupabase, table, rows, conflictCol);
    totalRestored += res.ok;
    totalFailed += res.failed;
    if (res.failed > 0 && res.lastError) {
      notes.push(`Master.${table}: ${res.ok} pulih, ${res.failed} dilewati (${res.lastError})`);
    }
  }

  // 2. Siapkan merged attempts & answers bersih (hapus metadata _source_node)
  const rawAttempts = (snapshot.merged_exam_data?.student_attempts || snapshot.master.tables['student_attempts'] || [])
    .map(({ _source_node, ...rest }) => rest);
  const rawAnswers = snapshot.merged_exam_data?.student_answers || snapshot.master.tables['student_answers'] || [];

  // Kelompokkan attempt berdasarkan node sekolah tujuannya
  const attemptNodeMap = new Map<string, DatabaseNode>();
  const attemptsByNodeId = new Map<string, { node: DatabaseNode; rows: any[] }>();

  for (const att of rawAttempts) {
    const targetNode = getNodeForSchool(att.school_id);
    attemptNodeMap.set(att.id, targetNode);
    if (!attemptsByNodeId.has(targetNode.id)) {
      attemptsByNodeId.set(targetNode.id, { node: targetNode, rows: [] });
    }
    attemptsByNodeId.get(targetNode.id)!.rows.push(att);
  }

  // Pulihkan student_attempts ke masing-masing node tujuan (+ mirror ke Master jika berasal dari Shard)
  for (const { node, rows } of attemptsByNodeId.values()) {
    const client = node.isMaster ? primarySupabase : getClientForNode(node);
    if (onProgress) onProgress(`Memulihkan ${rows.length} attempt siswa ke ${node.name}...`);
    const res = await upsertRowsChunked(client, 'student_attempts', rows);
    totalRestored += res.ok;
    totalFailed += res.failed;

    if (!node.isMaster && rows.length > 0) {
      if (onProgress) onProgress(`Menyinkronkan mirror ${rows.length} attempt ${node.name} ke Master...`);
      await upsertRowsChunked(primarySupabase, 'student_attempts', rows);
    }
  }

  // Kelompokkan student_answers berdasarkan node attempt induknya (hanya untuk attempt yang dipulihkan)
  const answersByNodeId = new Map<string, { node: DatabaseNode; rows: any[] }>();
  for (const ans of rawAnswers) {
    const targetNode = attemptNodeMap.get(ans.attempt_id);
    if (!targetNode) continue;
    if (!answersByNodeId.has(targetNode.id)) {
      answersByNodeId.set(targetNode.id, { node: targetNode, rows: [] });
    }
    answersByNodeId.get(targetNode.id)!.rows.push(ans);
  }

  for (const { node, rows } of answersByNodeId.values()) {
    const client = node.isMaster ? primarySupabase : getClientForNode(node);
    if (onProgress) onProgress(`Memulihkan ${rows.length} butir jawaban siswa ke ${node.name}...`);
    const res = await upsertRowsChunked(client, 'student_answers', rows);
    totalRestored += res.ok;
    totalFailed += res.failed;
  }

  return { totalRestored, totalFailed, notes };
}
