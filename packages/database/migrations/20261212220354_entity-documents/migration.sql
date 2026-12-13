CREATE TYPE "entity_document_kind" AS ENUM('procedure', 'statute');--> statement-breakpoint
CREATE TABLE "corpus_source_retirements" (
	"source_id" uuid,
	"retired_from" date,
	"retired_by" text NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corpus_source_retirements_pkey" PRIMARY KEY("source_id","retired_from")
);
--> statement-breakpoint
CREATE TABLE "entity_document_chunk_embeddings" (
	"chunk_id" uuid PRIMARY KEY,
	"model" text NOT NULL,
	"embedding" vector(768) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entity_document_chunk_embeddings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "entity_document_chunks" (
	"id" uuid PRIMARY KEY,
	"version_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"heading" text NOT NULL,
	"body" text NOT NULL,
	"path" text NOT NULL,
	"pages" integer[] NOT NULL,
	"indexable" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "entity_document_chunks_version_ordinal_unique" UNIQUE("version_id","ordinal"),
	CONSTRAINT "entity_document_chunks_id_entity_unique" UNIQUE("id","entity_id")
);
--> statement-breakpoint
ALTER TABLE "entity_document_chunks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "entity_document_retirements" (
	"document_id" uuid,
	"retired_from" date,
	"retired_by" text NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid,
	CONSTRAINT "entity_document_retirements_pkey" PRIMARY KEY("entity_id","document_id","retired_from")
);
--> statement-breakpoint
ALTER TABLE "entity_document_retirements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "entity_document_versions" (
	"id" uuid PRIMARY KEY,
	"document_id" uuid NOT NULL,
	"official_version" text NOT NULL,
	"effective_from" date NOT NULL,
	"content_sha256" text NOT NULL,
	"raw_sha256" text NOT NULL,
	"raw_object_key" text NOT NULL,
	"source_file" text NOT NULL,
	"page_count" integer NOT NULL,
	"registered_by" text NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "entity_document_versions_document_content_unique" UNIQUE("document_id","content_sha256"),
	CONSTRAINT "entity_document_versions_document_effective_unique" UNIQUE("document_id","effective_from"),
	CONSTRAINT "entity_document_versions_id_entity_unique" UNIQUE("id","entity_id")
);
--> statement-breakpoint
ALTER TABLE "entity_document_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "entity_documents" (
	"id" uuid PRIMARY KEY,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"kind" "entity_document_kind" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "entity_documents_entity_code_unique" UNIQUE("entity_id","code"),
	CONSTRAINT "entity_documents_id_entity_unique" UNIQUE("id","entity_id")
);
--> statement-breakpoint
ALTER TABLE "entity_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "entity_document_chunk_embeddings_hnsw_idx" ON "entity_document_chunk_embeddings" USING hnsw ("embedding" vector_ip_ops) WITH (m=24, ef_construction=200);--> statement-breakpoint
CREATE INDEX "entity_document_chunks_path_idx" ON "entity_document_chunks" ("version_id","path");--> statement-breakpoint
ALTER TABLE "corpus_source_retirements" ADD CONSTRAINT "corpus_source_retirements_source_id_corpus_sources_id_fkey" FOREIGN KEY ("source_id") REFERENCES "corpus_sources"("id");--> statement-breakpoint
ALTER TABLE "entity_document_chunk_embeddings" ADD CONSTRAINT "entity_document_chunk_embeddings_chunk_fk" FOREIGN KEY ("chunk_id","entity_id") REFERENCES "entity_document_chunks"("id","entity_id");--> statement-breakpoint
ALTER TABLE "entity_document_chunks" ADD CONSTRAINT "entity_document_chunks_version_fk" FOREIGN KEY ("version_id","entity_id") REFERENCES "entity_document_versions"("id","entity_id");--> statement-breakpoint
ALTER TABLE "entity_document_retirements" ADD CONSTRAINT "entity_document_retirements_document_fk" FOREIGN KEY ("document_id","entity_id") REFERENCES "entity_documents"("id","entity_id");--> statement-breakpoint
ALTER TABLE "entity_document_versions" ADD CONSTRAINT "entity_document_versions_document_fk" FOREIGN KEY ("document_id","entity_id") REFERENCES "entity_documents"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "entity_document_chunk_embeddings" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "entity_document_chunks" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "entity_document_retirements" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "entity_document_versions" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "entity_documents" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);