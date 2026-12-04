-- ============================================================================
-- DATA-2 (beds): database-level guarantee that one bed holds at most one
-- active admission. Mirrors findBedConflict() in src/routes/_authenticated/ipd.tsx:
-- active = admitted / under_treatment / discharge_planned, ward and bed compared
-- trimmed + case-insensitive. A partial UNIQUE index is enforced atomically by
-- Postgres, so two staff admitting into the same bed at the same moment cannot
-- both succeed: the second insert/update waits for the first and then fails
-- with 23505 (unique_violation) on ipd_admissions_active_bed_key.
-- ============================================================================

-- Refuse to build the index over existing double bookings; say which beds.
DO $$
DECLARE
  _dupes TEXT;
BEGIN
  SELECT string_agg(format('%s/%s (%s admissions)', ward, bed_number, n), '; ')
    INTO _dupes
  FROM (
    SELECT lower(btrim(ward)) AS ward, lower(btrim(bed_number)) AS bed_number, count(*) AS n
    FROM public.ipd_admissions
    WHERE admission_status IN ('admitted', 'under_treatment', 'discharge_planned')
      AND nullif(btrim(coalesce(bed_number, '')), '') IS NOT NULL
    GROUP BY 1, 2
    HAVING count(*) > 1
  ) d;
  IF _dupes IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot add the bed double-booking guard: these beds already have more than one active admission: %. Discharge or move the extra admissions, then re-run this migration.', _dupes;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ipd_admissions_active_bed_key
  ON public.ipd_admissions (lower(btrim(coalesce(ward, ''))), lower(btrim(bed_number)))
  WHERE admission_status IN ('admitted', 'under_treatment', 'discharge_planned')
    AND bed_number IS NOT NULL
    AND btrim(bed_number) <> '';

COMMENT ON INDEX public.ipd_admissions_active_bed_key IS
  'DATA-2: one active admission per ward+bed (see findBedConflict in ipd.tsx).';
