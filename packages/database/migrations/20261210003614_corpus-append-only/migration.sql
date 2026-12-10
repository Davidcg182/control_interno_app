-- The national corpus is append-only: the app loses UPDATE and DELETE (TRUNCATE was never granted)
-- and the triggers reject them for every role, the owner included. A new text is a new version.
-- Why: docs/diseno/014-F0-10-corpus-normativo.md.
REVOKE UPDATE, DELETE ON public.corpus_sources, public.corpus_versions,
  public.corpus_version_approvals, public.corpus_chunks, public.corpus_chunk_embeddings
  FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER corpus_sources_no_update_delete
BEFORE UPDATE OR DELETE ON public.corpus_sources
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_sources_no_truncate
BEFORE TRUNCATE ON public.corpus_sources
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_versions_no_update_delete
BEFORE UPDATE OR DELETE ON public.corpus_versions
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_versions_no_truncate
BEFORE TRUNCATE ON public.corpus_versions
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_version_approvals_no_update_delete
BEFORE UPDATE OR DELETE ON public.corpus_version_approvals
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_version_approvals_no_truncate
BEFORE TRUNCATE ON public.corpus_version_approvals
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_chunks_no_update_delete
BEFORE UPDATE OR DELETE ON public.corpus_chunks
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_chunks_no_truncate
BEFORE TRUNCATE ON public.corpus_chunks
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_chunk_embeddings_no_update_delete
BEFORE UPDATE OR DELETE ON public.corpus_chunk_embeddings
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_chunk_embeddings_no_truncate
BEFORE TRUNCATE ON public.corpus_chunk_embeddings
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
