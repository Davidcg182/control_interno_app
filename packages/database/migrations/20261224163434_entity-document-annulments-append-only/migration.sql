-- An annulment is a fact, append-only like the version or the retirement it annuls.
-- Why: docs/diseno/023-F0-21-formatos-documentos-entidad.md.
REVOKE UPDATE, DELETE ON public.entity_document_annulments FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER entity_document_annulments_no_update_delete
BEFORE UPDATE OR DELETE ON public.entity_document_annulments
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_document_annulments_no_truncate
BEFORE TRUNCATE ON public.entity_document_annulments
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
