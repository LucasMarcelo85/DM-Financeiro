CREATE INDEX "orders_ai_conversation_id_deleted_at_created_at_idx" ON "orders"("ai_conversation_id", "deleted_at", "created_at");

CREATE TABLE "ai_appointments" (
    "id" SERIAL NOT NULL,
    "agent_id" INTEGER NOT NULL,
    "conversation_id" INTEGER NOT NULL,
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "customer_name" TEXT NOT NULL,
    "customer_phone" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'booked',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "canceled_at" TIMESTAMP(3),
    CONSTRAINT "ai_appointments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_appointments_agent_id_start_at_key" ON "ai_appointments"("agent_id", "start_at");
CREATE INDEX "ai_appointments_agent_id_status_start_at_idx" ON "ai_appointments"("agent_id", "status", "start_at");
CREATE INDEX "ai_appointments_conversation_id_idx" ON "ai_appointments"("conversation_id");
ALTER TABLE "ai_appointments" ADD CONSTRAINT "ai_appointments_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "ai_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_appointments" ADD CONSTRAINT "ai_appointments_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "ai_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ai_calendar_blocks" (
    "id" SERIAL NOT NULL,
    "agent_id" INTEGER NOT NULL,
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_calendar_blocks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_calendar_blocks_agent_id_start_at_key" ON "ai_calendar_blocks"("agent_id", "start_at");
CREATE INDEX "ai_calendar_blocks_agent_id_start_at_end_at_idx" ON "ai_calendar_blocks"("agent_id", "start_at", "end_at");
ALTER TABLE "ai_calendar_blocks" ADD CONSTRAINT "ai_calendar_blocks_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "ai_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
