-- Shared helpers for the SQL tests (applied by run-local.sh after migrations).
SET client_min_messages = warning;
CREATE SCHEMA IF NOT EXISTS tests;
GRANT USAGE ON SCHEMA tests TO anon, authenticated, service_role;

-- Runs _sql and asserts it fails with SQLSTATE _state.
CREATE OR REPLACE FUNCTION tests.expect_error(_sql TEXT, _state TEXT, _label TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE _sql;
  RAISE EXCEPTION 'FAIL %: expected error %, got success', _label, _state;
EXCEPTION
  WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    IF _state <> 'P0001' THEN RAISE EXCEPTION 'FAIL %: expected %, got P0001 %', _label, _state, SQLERRM; END IF;
    RETURN 'ok ' || _label;
  WHEN OTHERS THEN
    IF SQLSTATE <> _state THEN
      RAISE EXCEPTION 'FAIL %: expected %, got % (%)', _label, _state, SQLSTATE, SQLERRM;
    END IF;
    RETURN 'ok ' || _label;
END; $$;
GRANT EXECUTE ON FUNCTION tests.expect_error(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION tests.ok(_cond BOOLEAN, _label TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  IF _cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', _label; END IF;
  RETURN 'ok ' || _label;
END; $$;
GRANT EXECUTE ON FUNCTION tests.ok(BOOLEAN, TEXT) TO anon, authenticated, service_role;

-- Switch the current transaction to the "authenticated" API role as _uid
-- (mirrors what PostgREST does with a user JWT). Use inside BEGIN ... ROLLBACK.
CREATE OR REPLACE FUNCTION tests.as_user(_uid UUID) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END; $$;
