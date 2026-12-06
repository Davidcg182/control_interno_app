-- A form template version is immutable: the app loses UPDATE and DELETE (TRUNCATE was never granted)
-- and the triggers reject them for every role, the owner included. A correction is a new version.
-- Why: docs/diseno/010-F0-08-plantillas-versionadas.md.
REVOKE UPDATE, DELETE ON public.form_template_versions FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER form_template_versions_no_update_delete
BEFORE UPDATE OR DELETE ON public.form_template_versions
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER form_template_versions_no_truncate
BEFORE TRUNCATE ON public.form_template_versions
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
