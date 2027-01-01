-- What the AI proposed and what a person decided of it are facts: neither is rewritten.
-- Why: docs/diseno/032-F1-07-sugerencias-ia-plan.md.
REVOKE UPDATE, DELETE ON public.audit_plan_proposals FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER audit_plan_proposals_no_update_delete
BEFORE UPDATE OR DELETE ON public.audit_plan_proposals
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_plan_proposals_no_truncate
BEFORE TRUNCATE ON public.audit_plan_proposals
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
REVOKE UPDATE, DELETE ON public.audit_plan_suggestion_decisions FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER audit_plan_suggestion_decisions_no_update_delete
BEFORE UPDATE OR DELETE ON public.audit_plan_suggestion_decisions
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_plan_suggestion_decisions_no_truncate
BEFORE TRUNCATE ON public.audit_plan_suggestion_decisions
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
