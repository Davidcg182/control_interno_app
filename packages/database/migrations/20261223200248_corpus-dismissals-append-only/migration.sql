-- A dismissal is a fact about a version, append-only like the rest of the corpus: a dismissed text
-- comes back as a new version. Why: docs/diseno/021-F0-18-corpus-operador.md.
REVOKE UPDATE, DELETE ON public.corpus_version_dismissals FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER corpus_version_dismissals_no_update_delete
BEFORE UPDATE OR DELETE ON public.corpus_version_dismissals
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_version_dismissals_no_truncate
BEFORE TRUNCATE ON public.corpus_version_dismissals
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
