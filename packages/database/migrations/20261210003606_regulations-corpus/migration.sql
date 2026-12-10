CREATE TYPE "corpus_locator_kind" AS ENUM('article', 'section');--> statement-breakpoint
CREATE TYPE "corpus_source_kind" AS ENUM('law', 'decree');--> statement-breakpoint
CREATE TABLE "corpus_chunk_embeddings" (
	"chunk_id" uuid PRIMARY KEY,
	"model" text NOT NULL,
	"embedding" vector(768) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corpus_chunks" (
	"id" uuid PRIMARY KEY,
	"version_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"heading" text NOT NULL,
	"body" text NOT NULL,
	"locator_kind" "corpus_locator_kind" NOT NULL,
	"article" text,
	"literal" text,
	"numeral" text,
	"compiled_article" text,
	"compiled_in" text,
	"section" text,
	"indexable" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corpus_chunks_version_ordinal_unique" UNIQUE("version_id","ordinal")
);
--> statement-breakpoint
CREATE TABLE "corpus_sources" (
	"id" uuid PRIMARY KEY,
	"code" text NOT NULL CONSTRAINT "corpus_sources_code_unique" UNIQUE,
	"title" text NOT NULL,
	"kind" "corpus_source_kind" NOT NULL,
	"url" text NOT NULL,
	"article_prefixes" text[] NOT NULL,
	"compiles_into" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corpus_version_approvals" (
	"version_id" uuid PRIMARY KEY,
	"source_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"approved_by" text NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corpus_version_approvals_source_effective_unique" UNIQUE("source_id","effective_from")
);
--> statement-breakpoint
CREATE TABLE "corpus_versions" (
	"id" uuid PRIMARY KEY,
	"source_id" uuid NOT NULL,
	"content_sha256" text NOT NULL,
	"raw_sha256" text NOT NULL,
	"raw_object_key" text NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"publisher_updated_on" date,
	"article_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corpus_versions_source_content_unique" UNIQUE("source_id","content_sha256"),
	CONSTRAINT "corpus_versions_id_source_unique" UNIQUE("id","source_id")
);
--> statement-breakpoint
CREATE INDEX "corpus_chunk_embeddings_hnsw_idx" ON "corpus_chunk_embeddings" USING hnsw ("embedding" vector_ip_ops) WITH (m=24, ef_construction=200);--> statement-breakpoint
CREATE INDEX "corpus_chunks_locator_idx" ON "corpus_chunks" ("version_id","article","literal","numeral","compiled_article");--> statement-breakpoint
ALTER TABLE "corpus_chunk_embeddings" ADD CONSTRAINT "corpus_chunk_embeddings_chunk_id_corpus_chunks_id_fkey" FOREIGN KEY ("chunk_id") REFERENCES "corpus_chunks"("id");--> statement-breakpoint
ALTER TABLE "corpus_chunks" ADD CONSTRAINT "corpus_chunks_version_id_corpus_versions_id_fkey" FOREIGN KEY ("version_id") REFERENCES "corpus_versions"("id");--> statement-breakpoint
ALTER TABLE "corpus_sources" ADD CONSTRAINT "corpus_sources_compiles_into_fk" FOREIGN KEY ("compiles_into") REFERENCES "corpus_sources"("code");--> statement-breakpoint
ALTER TABLE "corpus_version_approvals" ADD CONSTRAINT "corpus_version_approvals_version_fk" FOREIGN KEY ("version_id","source_id") REFERENCES "corpus_versions"("id","source_id");--> statement-breakpoint
ALTER TABLE "corpus_versions" ADD CONSTRAINT "corpus_versions_source_id_corpus_sources_id_fkey" FOREIGN KEY ("source_id") REFERENCES "corpus_sources"("id");