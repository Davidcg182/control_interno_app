-- The activity log is append-only: the app loses UPDATE and DELETE (TRUNCATE was never granted),
-- and the triggers reject them for every role, the owner included.
-- Why: docs/diseno/005-F0-04-bitacora-solo-escritura.md.
REVOKE UPDATE, DELETE ON public.activity_log_entries FROM app_runtime;
--> statement-breakpoint
-- Generic: reuse it on any other immutable table.
CREATE FUNCTION public.reject_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME
    USING ERRCODE = 'prohibited_sql_statement_attempted';
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.reject_mutation() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER activity_log_entries_no_update_delete
BEFORE UPDATE OR DELETE ON public.activity_log_entries
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER activity_log_entries_no_truncate
BEFORE TRUNCATE ON public.activity_log_entries
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
-- The database clock, not the caller's: an entry cannot be backdated.
CREATE FUNCTION public.stamp_occurred_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.occurred_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stamp_occurred_at() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER activity_log_entries_stamp
BEFORE INSERT ON public.activity_log_entries
FOR EACH ROW EXECUTE FUNCTION public.stamp_occurred_at();
