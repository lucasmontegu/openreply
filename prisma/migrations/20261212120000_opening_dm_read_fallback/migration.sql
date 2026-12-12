-- Additive: every existing campaign keeps today's five-minute read fallback.
ALTER TABLE "Automation" ADD COLUMN "openingDmReadFallback" BOOLEAN NOT NULL DEFAULT true;
