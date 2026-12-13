-- Retirements and the entity documents are append-only like the corpus: a change is a new version or a
-- new retirement, never an edit. Why: docs/diseno/016-F0-13-documentos-entidad-normas.md.
REVOKE UPDATE, DELETE ON public.corpus_source_retirements, public.entity_documents,
  public.entity_document_versions, public.entity_document_retirements, public.entity_document_chunks,
  public.entity_document_chunk_embeddings
  FROM app_runtime;
--> statement-breakpoint
CREATE TRIGGER corpus_source_retirements_no_update_delete
BEFORE UPDATE OR DELETE ON public.corpus_source_retirements
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER corpus_source_retirements_no_truncate
BEFORE TRUNCATE ON public.corpus_source_retirements
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_documents_no_update_delete
BEFORE UPDATE OR DELETE ON public.entity_documents
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_documents_no_truncate
BEFORE TRUNCATE ON public.entity_documents
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_document_versions_no_update_delete
BEFORE UPDATE OR DELETE ON public.entity_document_versions
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_document_versions_no_truncate
BEFORE TRUNCATE ON public.entity_document_versions
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_document_retirements_no_update_delete
BEFORE UPDATE OR DELETE ON public.entity_document_retirements
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_document_retirements_no_truncate
BEFORE TRUNCATE ON public.entity_document_retirements
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_document_chunks_no_update_delete
BEFORE UPDATE OR DELETE ON public.entity_document_chunks
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_document_chunks_no_truncate
BEFORE TRUNCATE ON public.entity_document_chunks
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_document_chunk_embeddings_no_update_delete
BEFORE UPDATE OR DELETE ON public.entity_document_chunk_embeddings
FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
--> statement-breakpoint
CREATE TRIGGER entity_document_chunk_embeddings_no_truncate
BEFORE TRUNCATE ON public.entity_document_chunk_embeddings
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_mutation();
