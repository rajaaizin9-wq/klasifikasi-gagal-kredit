-- ============================================================
-- KreditGuard - Supabase PostgreSQL schema
-- Jalankan di Supabase SQL Editor.
-- ============================================================

create extension if not exists pgcrypto;

create table if not exists public.credit_risk_predictions (
    id uuid primary key default gen_random_uuid(),
    predicted_at timestamptz not null default timezone('utc', now()),
    created_at timestamptz not null default timezone('utc', now()),

    -- 23 fitur asli. Nominal moneter disimpan dalam Rupiah (IDR).
    limit_bal_idr numeric(20, 2) not null check (limit_bal_idr >= 0),
    sex smallint not null check (sex in (1, 2)),
    education smallint not null check (education between 0 and 6),
    marriage smallint not null check (marriage between 0 and 3),
    age smallint not null check (age between 18 and 100),

    pay_0 smallint not null check (pay_0 between -2 and 9),
    pay_2 smallint not null check (pay_2 between -2 and 9),
    pay_3 smallint not null check (pay_3 between -2 and 9),
    pay_4 smallint not null check (pay_4 between -2 and 9),
    pay_5 smallint not null check (pay_5 between -2 and 9),
    pay_6 smallint not null check (pay_6 between -2 and 9),

    -- BILL_AMT dapat negatif (saldo kredit) pada dataset UCI.
    bill_amt1_idr numeric(20, 2) not null,
    bill_amt2_idr numeric(20, 2) not null,
    bill_amt3_idr numeric(20, 2) not null,
    bill_amt4_idr numeric(20, 2) not null,
    bill_amt5_idr numeric(20, 2) not null,
    bill_amt6_idr numeric(20, 2) not null,

    pay_amt1_idr numeric(20, 2) not null check (pay_amt1_idr >= 0),
    pay_amt2_idr numeric(20, 2) not null check (pay_amt2_idr >= 0),
    pay_amt3_idr numeric(20, 2) not null check (pay_amt3_idr >= 0),
    pay_amt4_idr numeric(20, 2) not null check (pay_amt4_idr >= 0),
    pay_amt5_idr numeric(20, 2) not null check (pay_amt5_idr >= 0),
    pay_amt6_idr numeric(20, 2) not null check (pay_amt6_idr >= 0),

    -- Snapshot lengkap agar audit tidak bergantung pada perubahan tabel lain.
    input_idr jsonb not null check (jsonb_typeof(input_idr) = 'object'),
    amounts_twd jsonb not null check (jsonb_typeof(amounts_twd) = 'object'),

    -- Kurs yang benar-benar dipakai saat prediksi.
    exchange_rate_idr_per_twd numeric(18, 6) not null check (exchange_rate_idr_per_twd > 0),
    exchange_rate_updated_at timestamptz not null,
    exchange_rate_fetched_at timestamptz not null,
    exchange_rate_source text not null,

    -- Hasil model BPNN.
    prediction smallint not null check (prediction in (0, 1)),
    probability_class_0 numeric(12, 10) not null check (probability_class_0 between 0 and 1),
    probability_class_1 numeric(12, 10) not null check (probability_class_1 between 0 and 1),
    threshold numeric(4, 3) not null default 0.500 check (threshold > 0 and threshold < 1),
    model_version text,

    constraint probabilities_sum_to_one
        check (abs((probability_class_0 + probability_class_1) - 1) < 0.000001)
);

comment on table public.credit_risk_predictions is
    'Riwayat prediksi risiko gagal bayar kartu kredit (BPNN). Hanya backend service role yang boleh mengakses.';
comment on column public.credit_risk_predictions.input_idr is
    'Snapshot 23 fitur input asli; field moneter dalam Rupiah.';
comment on column public.credit_risk_predictions.amounts_twd is
    'Nilai moneter hasil konversi Rupiah ke TWD, satu kali di backend.';
comment on column public.credit_risk_predictions.exchange_rate_idr_per_twd is
    'IDR per 1 TWD yang dipakai untuk konversi.';

create index if not exists credit_risk_predictions_predicted_at_idx
    on public.credit_risk_predictions (predicted_at desc);
create index if not exists credit_risk_predictions_prediction_idx
    on public.credit_risk_predictions (prediction);

-- Row Level Security: aktif, tanpa policy untuk anon/authenticated.
-- Browser tidak pernah mengakses tabel ini langsung. Backend memakai
-- service_role key yang hanya disimpan di environment variable Abasthan.
alter table public.credit_risk_predictions enable row level security;
revoke all on table public.credit_risk_predictions from public, anon, authenticated;
grant select, insert, update, delete on table public.credit_risk_predictions to service_role;

-- Muat ulang cache schema PostgREST.
notify pgrst, 'reload schema';
