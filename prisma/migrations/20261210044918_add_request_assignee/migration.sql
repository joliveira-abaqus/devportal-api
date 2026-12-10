-- AlterTable
ALTER TABLE "requests" ADD COLUMN     "assignee_id" TEXT;

-- CreateIndex
CREATE INDEX "requests_author_id_idx" ON "requests"("author_id");

-- CreateIndex
CREATE INDEX "requests_assignee_id_idx" ON "requests"("assignee_id");

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
