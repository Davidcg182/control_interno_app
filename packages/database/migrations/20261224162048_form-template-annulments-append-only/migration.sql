-- An annulment is a fact, append-only like the version it annuls: the version is uploaded again as
-- another one. Why: docs/diseno/023-F0-21-formatos-documentos-entidad.md.
REVOKE UPDATE, DELETE ON public.form_template_annulments FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER form_template_annulments_no_update_delete
BEFORE UPDATE OR DELETE ON public.form_template_annulments
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER form_template_annulments_no_truncate
BEFORE TRUNCATE ON public.form_template_annulments
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
