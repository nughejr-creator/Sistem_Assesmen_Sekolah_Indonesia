-- ==============================================================================
-- SASI CBT: PATCH PENAMBAHAN TIPE ASESMEN (SIMULASI & TRY OUT TKA)
-- ==============================================================================
-- Deskripsi:
-- Menambahkan tipe asesmen baru:
-- 1. 'Simulasi'     : Uji coba kesiapan teknis sekolah/aplikasi (bebas nilai rapor).
-- 2. 'Try Out TKA'  : Latihan pembiasaan Tes Kemampuan Akademik (Literasi/Numerasi).
--
-- Petunjuk Eksekusi:
-- 1. Jalankan skrip ini di SQL Editor Supabase SERVER UTAMA (Master).
-- 2. Jalankan juga di SERVER CADANGAN (Backup / Disaster Recovery) & SERVER KLUSTER
--    agar seluruh node memiliki definisi ENUM yang seragam dan tidak terjadi desinkronisasi.
-- ==============================================================================

DO $$ 
BEGIN
    -- Tambahkan nilai 'Simulasi' jika belum ada
    IF NOT EXISTS (
        SELECT 1 
        FROM pg_enum 
        JOIN pg_type ON pg_enum.enumtypid = pg_type.oid 
        WHERE pg_type.typname = 'assessment_type_enum' 
          AND pg_enum.enumlabel = 'Simulasi'
    ) THEN
        ALTER TYPE assessment_type_enum ADD VALUE 'Simulasi';
    END IF;

    -- Tambahkan nilai 'Try Out TKA' jika belum ada
    IF NOT EXISTS (
        SELECT 1 
        FROM pg_enum 
        JOIN pg_type ON pg_enum.enumtypid = pg_type.oid 
        WHERE pg_type.typname = 'assessment_type_enum' 
          AND pg_enum.enumlabel = 'Try Out TKA'
    ) THEN
        ALTER TYPE assessment_type_enum ADD VALUE 'Try Out TKA';
    END IF;
END $$;

-- Verifikasi hasil penambahan tipe enum:
SELECT 
    t.typname AS enum_name,  
    e.enumlabel AS enum_value
FROM pg_type t 
JOIN pg_enum e ON t.oid = e.enumtypid  
WHERE t.typname = 'assessment_type_enum'
ORDER BY e.enumsortorder;
