import React, { useState, useRef } from 'react';
import {
  X,
  Download,
  Database,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Upload,
  ShieldCheck,
  HardDriveDownload,
  FileJson
} from 'lucide-react';
import {
  BackupMode,
  BackupProgress,
  DatabaseBackupSnapshot,
  exportFullDatabaseBackup,
  parseBackupFileContent,
  restoreFromDatabaseBackup,
  triggerBackupDownload
} from '../../lib/databaseBackup';

interface DatabaseBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const DatabaseBackupModal: React.FC<DatabaseBackupModalProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<'backup' | 'restore'>('backup');

  // Export state
  const [backupMode, setBackupMode] = useState<BackupMode>('full');
  const [includeBackupNode, setIncludeBackupNode] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [lastBackupResult, setLastBackupResult] = useState<{
    fileName: string;
    fileSizeBytes: number;
    snapshot: DatabaseBackupSnapshot;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Restore state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [loadedFileName, setLoadedFileName] = useState<string>('');
  const [parsedSnapshot, setParsedSnapshot] = useState<DatabaseBackupSnapshot | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [restoreScope, setRestoreScope] = useState<'exam_results' | 'all_master_and_exam'>('exam_results');
  const [confirmRestoreText, setConfirmRestoreText] = useState('');
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreStatusMsg, setRestoreStatusMsg] = useState<string>('');
  const [restoreResult, setRestoreResult] = useState<{ totalRestored: number; totalFailed: number; notes: string[] } | null>(null);

  if (!isOpen) return null;

  const handleStartBackup = async () => {
    setIsExporting(true);
    setExportError(null);
    setLastBackupResult(null);
    setProgress({
      percent: 2,
      currentStep: 'Menghubungkan ke Master Hub & seluruh Kluster...',
      nodeName: 'Inisialisasi',
      completedTasks: 0,
      totalTasks: 1,
      rowsCollected: 0
    });

    try {
      const snapshot = await exportFullDatabaseBackup(
        { mode: backupMode, includeBackupNode },
        (p) => setProgress(p)
      );
      const dl = triggerBackupDownload(snapshot);
      setLastBackupResult({
        fileName: dl.fileName,
        fileSizeBytes: dl.fileSizeBytes,
        snapshot
      });
    } catch (err: any) {
      setExportError(err?.message || 'Terjadi kesalahan saat mengekspor database.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setParseError(null);
    setParsedSnapshot(null);
    setRestoreResult(null);
    setLoadedFileName('');
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = parseBackupFileContent(text);
      setLoadedFileName(file.name);
      setParsedSnapshot(parsed);
    } catch (err: any) {
      setParseError(err?.message || 'Gagal membaca file backup JSON.');
    }
  };

  const handleExecuteRestore = async () => {
    if (!parsedSnapshot) return;
    if (confirmRestoreText.trim().toUpperCase() !== 'PULIHKAN') {
      alert('Ketik kata PULIHKAN (huruf besar) untuk mengonfirmasi pemulihan data.');
      return;
    }

    setIsRestoring(true);
    setRestoreResult(null);
    setRestoreStatusMsg('Memulai pemulihan aman lintas kluster...');
    try {
      const res = await restoreFromDatabaseBackup(
        parsedSnapshot,
        restoreScope,
        (msg) => setRestoreStatusMsg(msg)
      );
      setRestoreResult(res);
      setConfirmRestoreText('');
    } catch (err: any) {
      setParseError(err?.message || 'Gagal memulihkan data dari file backup.');
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-white rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-emerald-950 to-slate-900 text-white px-6 py-4 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
              <HardDriveDownload className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-base sm:text-lg leading-tight">
                Backup &amp; Pemulihan Seluruh Database
              </h3>
              <p className="text-xs text-emerald-200/90 mt-0.5">
                Unduh salinan lengkap Master Hub + Kluster 2/3 sebelum mengubah jadwal atau kode
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isExporting || isRestoring}
            onClick={onClose}
            className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-40 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-6 pt-3 gap-2 shrink-0">
          <button
            type="button"
            disabled={isExporting || isRestoring}
            onClick={() => setActiveTab('backup')}
            className={`px-4 py-2 text-xs font-extrabold rounded-t-xl border-b-2 transition-colors flex items-center space-x-1.5 ${
              activeTab === 'backup'
                ? 'border-emerald-600 text-emerald-800 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Backup (.json)</span>
          </button>
          <button
            type="button"
            disabled={isExporting || isRestoring}
            onClick={() => setActiveTab('restore')}
            className={`px-4 py-2 text-xs font-extrabold rounded-t-xl border-b-2 transition-colors flex items-center space-x-1.5 ${
              activeTab === 'restore'
                ? 'border-indigo-600 text-indigo-800 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Pulihkan dari File Backup</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {activeTab === 'backup' ? (
            <>
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs text-emerald-900 flex items-start space-x-3">
                <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">Perlindungan Penuh Lintas Kluster</p>
                  <p className="text-emerald-800 leading-relaxed">
                    Sistem akan mengambil seluruh baris data secara penuh (tanpa terpotong batas 1.000 baris) dari{' '}
                    <strong>Master Node Pusat</strong> dan seluruh node <strong>Kluster Wilayah</strong> aktif
                    termasuk seluruh nilai dan rincian butir jawaban siswa.
                  </p>
                </div>
              </div>

              {/* Mode Selection */}
              <div className="space-y-2.5">
                <label className="block text-xs font-black uppercase text-slate-700 tracking-wider">
                  Pilih Cakupan Backup
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => setBackupMode('full')}
                    className={`text-left p-4 rounded-2xl border-2 transition-all ${
                      backupMode === 'full'
                        ? 'border-emerald-600 bg-emerald-50/60'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-900">Backup Lengkap (24 Tabel)</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                        Disarankan
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1.5 leading-relaxed">
                      Sekolah, user siswa/guru, kisi-kisi, bank soal, paket, sesi ujian, nilai &amp; seluruh jawaban siswa di Master + semua Kluster.
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => setBackupMode('exam_only')}
                    className={`text-left p-4 rounded-2xl border-2 transition-all ${
                      backupMode === 'exam_only'
                        ? 'border-emerald-600 bg-emerald-50/60'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-900">Cepat: Data Ujian &amp; Siswa</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                        Ringan
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1.5 leading-relaxed">
                      Fokus sekolah, akun, paket soal, sesi token, BAP, serta seluruh nilai &amp; jawaban siswa lintas kluster.
                    </p>
                  </button>
                </div>

                <label className="flex items-center space-x-2.5 pt-1 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={isExporting}
                    checked={includeBackupNode}
                    onChange={(e) => setIncludeBackupNode(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Sertakan juga salinan dari node <strong>Server Cadangan Darurat (DR)</strong></span>
                </label>
              </div>

              {/* Progress */}
              {isExporting && progress && (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                    <span className="flex items-center space-x-2">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                      <span className="truncate max-w-md">{progress.currentStep}</span>
                    </span>
                    <span className="text-emerald-700 font-black">{progress.percent}%</span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-300 rounded-full"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 flex justify-between">
                    <span>Tugas: {progress.completedTasks}/{progress.totalTasks}</span>
                    <span>Total data terkumpul: <strong>{progress.rowsCollected.toLocaleString('id-ID')}</strong> baris</span>
                  </div>
                </div>
              )}

              {/* Error */}
              {exportError && (
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-800 flex items-start space-x-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{exportError}</span>
                </div>
              )}

              {/* Success Result Summary */}
              {lastBackupResult && (
                <div className="bg-slate-900 text-white rounded-2xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center space-x-2.5">
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                      <div>
                        <p className="text-xs font-black text-emerald-300">Backup Berhasil Diunduh!</p>
                        <p className="text-[11px] font-mono text-slate-200 break-all">{lastBackupResult.fileName}</p>
                      </div>
                    </div>
                    <span className="text-xs font-black bg-emerald-500/20 text-emerald-200 border border-emerald-500/30 px-2.5 py-1 rounded-xl shrink-0">
                      {formatBytes(lastBackupResult.fileSizeBytes)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    <div className="bg-white/5 rounded-xl p-2">
                      <div className="text-[10px] text-slate-400">Total Baris</div>
                      <div className="text-sm font-black text-white">
                        {lastBackupResult.snapshot.summary.totalRows.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="bg-white/5 rounded-xl p-2">
                      <div className="text-[10px] text-slate-400">Sesi Ujian</div>
                      <div className="text-sm font-black text-white">
                        {(lastBackupResult.snapshot.summary.masterTableCounts['exam_sessions'] || 0).toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="bg-white/5 rounded-xl p-2">
                      <div className="text-[10px] text-slate-400">Attempt (Gabungan)</div>
                      <div className="text-sm font-black text-emerald-300">
                        {lastBackupResult.snapshot.summary.mergedAttemptsCount.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="bg-white/5 rounded-xl p-2">
                      <div className="text-[10px] text-slate-400">Jawaban (Gabungan)</div>
                      <div className="text-sm font-black text-emerald-300">
                        {lastBackupResult.snapshot.summary.mergedAnswersCount.toLocaleString('id-ID')}
                      </div>
                    </div>
                  </div>

                  {lastBackupResult.snapshot.summary.warnings.length > 0 && (
                    <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl p-2.5">
                      <strong>Catatan:</strong> {lastBackupResult.snapshot.summary.warnings.join(' | ')}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900 flex items-start space-x-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">Pemulihan Aman (Non-Destructive Upsert)</p>
                  <p className="text-amber-800 leading-relaxed">
                    Mengunggah kembali file <code className="font-mono">.json</code> hasil backup akan menyalin ulang data yang hilang/terhapus ke Master Hub dan node Kluster terkait tanpa menghapus tabel lain.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isRestoring}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-4 px-4 border-2 border-dashed border-slate-300 hover:border-indigo-500 rounded-2xl bg-slate-50 hover:bg-indigo-50/40 transition-all flex flex-col items-center justify-center space-y-1.5 text-slate-600"
                >
                  <FileJson className="w-6 h-6 text-indigo-600" />
                  <span className="text-xs font-bold text-slate-800">
                    {loadedFileName ? `File terpilih: ${loadedFileName}` : 'Klik untuk memilih file backup (.json)'}
                  </span>
                  <span className="text-[11px] text-slate-500">Format didukung: SASI_BACKUP_*.json</span>
                </button>
              </div>

              {parseError && (
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 text-xs text-rose-800">
                  {parseError}
                </div>
              )}

              {parsedSnapshot && (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-black text-slate-800">Pratinjau Isi File Backup</span>
                    <span className="text-[11px] text-slate-500">
                      Dibuat: {new Date(parsedSnapshot.exportedAt).toLocaleString('id-ID')}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-white rounded-xl p-2 border border-slate-200">
                      <div className="text-[10px] text-slate-500">Sesi Ujian</div>
                      <div className="font-black text-slate-900">
                        {(parsedSnapshot.summary.masterTableCounts['exam_sessions'] || 0).toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-slate-200">
                      <div className="text-[10px] text-slate-500">Attempt Siswa</div>
                      <div className="font-black text-indigo-700">
                        {parsedSnapshot.summary.mergedAttemptsCount.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="bg-white rounded-xl p-2 border border-slate-200">
                      <div className="text-[10px] text-slate-500">Butir Jawaban</div>
                      <div className="font-black text-indigo-700">
                        {parsedSnapshot.summary.mergedAnswersCount.toLocaleString('id-ID')}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <label className="block font-bold text-slate-700">Pilih Data yang Akan Dipulihkan:</label>
                    <select
                      disabled={isRestoring}
                      value={restoreScope}
                      onChange={(e) => setRestoreScope(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
                    >
                      <option value="exam_results">Hanya Sesi Ujian, Attempt Siswa &amp; Jawaban Siswa (Cepat)</option>
                      <option value="all_master_and_exam">Seluruh Master (Sekolah, Akun, Soal, Paket, Sesi) + Jawaban Siswa</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block font-bold text-slate-700">
                      Ketik <code className="bg-slate-200 px-1.5 py-0.5 rounded">PULIHKAN</code> untuk konfirmasi:
                    </label>
                    <input
                      type="text"
                      disabled={isRestoring}
                      value={confirmRestoreText}
                      onChange={(e) => setConfirmRestoreText(e.target.value)}
                      placeholder="PULIHKAN"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold uppercase"
                    />
                  </div>
                </div>
              )}

              {isRestoring && (
                <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-3 text-xs text-indigo-800 flex items-center space-x-2">
                  <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                  <span>{restoreStatusMsg}</span>
                </div>
              )}

              {restoreResult && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs text-emerald-900 space-y-1">
                  <p className="font-black">
                    Pemulihan selesai: {restoreResult.totalRestored.toLocaleString('id-ID')} baris dipulihkan
                    {restoreResult.totalFailed > 0 ? `, ${restoreResult.totalFailed} gagal/dilewati` : ''}.
                  </p>
                  {restoreResult.notes.length > 0 && (
                    <p className="text-[11px] text-amber-800">{restoreResult.notes.join(' | ')}</p>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
          <span className="text-[11px] text-slate-500 flex items-center space-x-1.5">
            <Database className="w-3.5 h-3.5 text-slate-400" />
            <span>Simpan file backup di folder aman sebelum melakukan update besar</span>
          </span>

          <div className="flex items-center space-x-2.5">
            <button
              type="button"
              disabled={isExporting || isRestoring}
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200 disabled:opacity-40 transition-colors"
            >
              Tutup
            </button>

            {activeTab === 'backup' ? (
              <button
                type="button"
                disabled={isExporting}
                onClick={handleStartBackup}
                className="px-4 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white shadow-sm flex items-center space-x-1.5 transition-all"
              >
                {isExporting ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>{isExporting ? 'Mengunduh...' : 'Mulai Backup & Download'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!parsedSnapshot || isRestoring}
                onClick={handleExecuteRestore}
                className="px-4 py-2 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white shadow-sm flex items-center space-x-1.5 transition-all"
              >
                {isRestoring ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>{isRestoring ? 'Memulihkan...' : 'Pulihkan Data'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
