-- Which annual plan governed and who replaced or annulled it are facts: none is rewritten.
-- Why: docs/diseno/035-F1-04-plan-anual.md.
REVOKE UPDATE, DELETE ON public.annual_audit_plan_versions FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER annual_audit_plan_versions_no_update_delete
BEFORE UPDATE OR DELETE ON public.annual_audit_plan_versions
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER annual_audit_plan_versions_no_truncate
BEFORE TRUNCATE ON public.annual_audit_plan_versions
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.annual_audit_plan_annulments FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER annual_audit_plan_annulments_no_update_delete
BEFORE UPDATE OR DELETE ON public.annual_audit_plan_annulments
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER annual_audit_plan_annulments_no_truncate
BEFORE TRUNCATE ON public.annual_audit_plan_annulments
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
