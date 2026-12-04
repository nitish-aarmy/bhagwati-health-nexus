-- SQL tests for DATA-2 beds (no double booking). LOCAL PostgreSQL only.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

INSERT INTO public.patients (id, full_name, phone) VALUES
  ('00000000-0000-0000-0000-00000000b501', 'Bed Patient One', '9800000501'),
  ('00000000-0000-0000-0000-00000000b502', 'Bed Patient Two', '9800000502');

INSERT INTO public.ipd_admissions (id, patient_id, admission_status, ward, bed_number) VALUES
  ('00000000-0000-0000-0000-00000000ba01', '00000000-0000-0000-0000-00000000b501', 'admitted', 'ICU', 'ICU-01');

SELECT tests.expect_error($$INSERT INTO public.ipd_admissions (patient_id, admission_status, ward, bed_number)
  VALUES ('00000000-0000-0000-0000-00000000b502', 'admitted', 'ICU', 'ICU-01')$$, '23505', 'second active admission in the same bed rejected');
SELECT tests.expect_error($$INSERT INTO public.ipd_admissions (patient_id, admission_status, ward, bed_number)
  VALUES ('00000000-0000-0000-0000-00000000b502', 'under_treatment', ' icu ', ' icu-01 ')$$, '23505', 'case/space variants are the same bed');
SELECT tests.ok((SELECT count(*) FROM public.ipd_admissions WHERE patient_id = '00000000-0000-0000-0000-00000000b502') = 0, 'nothing written on conflict');

INSERT INTO public.ipd_admissions (patient_id, admission_status, ward, bed_number)
  VALUES ('00000000-0000-0000-0000-00000000b502', 'requested', 'ICU', 'ICU-01');
SELECT tests.ok(true, 'a requested (not yet admitted) row may name an occupied bed');
SELECT tests.expect_error($$UPDATE public.ipd_admissions SET admission_status = 'admitted'
  WHERE patient_id = '00000000-0000-0000-0000-00000000b502'$$, '23505', 'admitting into an occupied bed via UPDATE rejected');

INSERT INTO public.ipd_admissions (patient_id, admission_status, ward, bed_number)
  VALUES ('00000000-0000-0000-0000-00000000b502', 'admitted', 'General', 'ICU-01');
SELECT tests.ok(true, 'same bed label in another ward is a different bed');

UPDATE public.ipd_admissions SET admission_status = 'discharged', discharged_at = now()
  WHERE id = '00000000-0000-0000-0000-00000000ba01';
UPDATE public.ipd_admissions SET admission_status = 'admitted'
  WHERE patient_id = '00000000-0000-0000-0000-00000000b502' AND ward = 'ICU';
SELECT tests.ok(true, 'bed is reusable after discharge');

INSERT INTO public.ipd_admissions (patient_id, admission_status, ward, bed_number) VALUES
  ('00000000-0000-0000-0000-00000000b501', 'admitted', 'General', NULL),
  ('00000000-0000-0000-0000-00000000b501', 'admitted', 'General', '  ');
SELECT tests.ok(true, 'admissions without a bed are not constrained');

-- Concurrency: two real sessions admit into the same bed at the same time.
-- Session A (dblink) holds an uncommitted insert; session B's insert must wait,
-- then fail once A commits.
CREATE EXTENSION IF NOT EXISTS dblink;
SELECT dblink_connect('bed_a', :'peer_conn');
SELECT dblink_exec('bed_a', 'BEGIN');
SELECT dblink_exec('bed_a', $$INSERT INTO public.ipd_admissions (patient_id, admission_status, ward, bed_number)
  VALUES ('00000000-0000-0000-0000-00000000b501', 'admitted', 'Private', 'P-RACE')$$);
SELECT dblink_send_query('bed_a', $$SELECT pg_sleep(0.5); COMMIT$$) AS sent;
SET lock_timeout = '5s';
SELECT tests.expect_error($$INSERT INTO public.ipd_admissions (patient_id, admission_status, ward, bed_number)
  VALUES ('00000000-0000-0000-0000-00000000b502', 'admitted', 'Private', 'P-RACE')$$, '23505', 'concurrent admission into the same bed: exactly one wins');
RESET lock_timeout;
SELECT * FROM dblink_get_result('bed_a') AS r(x TEXT);
SELECT dblink_disconnect('bed_a');
SELECT tests.ok((SELECT count(*) FROM public.ipd_admissions WHERE bed_number = 'P-RACE') = 1, 'only the first concurrent admission was stored');

SELECT 'ALL IPD BED-GUARD SQL TESTS PASSED';
