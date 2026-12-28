-- Why and since when an entity was deactivated is a fact: a mistake is corrected with another change.
REVOKE UPDATE, DELETE ON public.entity_status_changes FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER entity_status_changes_no_update_delete
BEFORE UPDATE OR DELETE ON public.entity_status_changes
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_status_changes_no_truncate
BEFORE TRUNCATE ON public.entity_status_changes
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
