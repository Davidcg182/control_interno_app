-- Who approved a plan, the documents it left and why it was annulled are facts: none is rewritten.
-- Why: docs/diseno/033-F1-08-aprobacion-firma.md.
REVOKE UPDATE, DELETE ON public.audit_plan_approvals FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER audit_plan_approvals_no_update_delete
BEFORE UPDATE OR DELETE ON public.audit_plan_approvals
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_plan_approvals_no_truncate
BEFORE TRUNCATE ON public.audit_plan_approvals
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.audit_plan_documents FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER audit_plan_documents_no_update_delete
BEFORE UPDATE OR DELETE ON public.audit_plan_documents
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_plan_documents_no_truncate
BEFORE TRUNCATE ON public.audit_plan_documents
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.audit_plan_annulments FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER audit_plan_annulments_no_update_delete
BEFORE UPDATE OR DELETE ON public.audit_plan_annulments
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_plan_annulments_no_truncate
BEFORE TRUNCATE ON public.audit_plan_annulments
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
