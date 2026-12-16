ALTER TABLE "mcp_connectors" ADD COLUMN "auth_type" text DEFAULT 'token' NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_connectors" ADD COLUMN "oauth_state" text;