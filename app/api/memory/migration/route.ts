import { forOwner } from "@/src/lib/server/db";
import { body, handle, HttpError, privateJson, sameOrigin, text, uuid } from "@/src/lib/server/http";
import {
  buildMigrationPackage, hasMemoryTables, importMigrationPackage, migrateThreadContext,
} from "@/src/lib/server/memory";
import { requireSession } from "@/src/lib/server/session";

export const dynamic = "force-dynamic";

/**
 * SM-05: context-preserving model migration. GET exports a thread's
 * SSO + approved facts as a checksummed package; POST either migrates
 * a thread into a new thread for a target model, or imports a package.
 */
export function GET(request: Request) {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const params = new URL(request.url).searchParams;
    const threadId = params.get("threadId");
    if (!uuid(threadId)) throw new HttpError(400, "Choose a conversation to export.");
    const targetModel = text(params.get("targetModel"), 100) || null;
    const pkg = await forOwner(ownerId, async (sql) => {
      if (!(await hasMemoryTables(sql))) {
        throw new HttpError(409, "Context migration is not available yet. Apply the memory migration first.");
      }
      return buildMigrationPackage(sql, ownerId, threadId, targetModel);
    });
    if (!pkg) throw new HttpError(404, "This conversation was not found.");
    return privateJson({ package: pkg });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const { owner_id: ownerId } = await requireSession();
    const input = await body(request);
    const action = text(input.action, 20);
    if (!["migrate", "import"].includes(action)) {
      throw new HttpError(400, "Choose migrate or import.");
    }
    const targetModel = text(input.targetModel, 100) || null;
    const title = text(input.title, 100) || undefined;
    const result = await forOwner(ownerId, async (sql) => {
      if (!(await hasMemoryTables(sql))) {
        throw new HttpError(409, "Context migration is not available yet. Apply the memory migration first.");
      }
      if (action === "import") {
        return importMigrationPackage(sql, ownerId, input.package, { title, targetModel });
      }
      if (!uuid(input.threadId)) throw new HttpError(400, "Choose a conversation to migrate.");
      const migrated = await migrateThreadContext(
        sql, ownerId, input.threadId, targetModel, title,
      );
      if (!migrated) throw new HttpError(404, "This conversation was not found.");
      return migrated;
    });
    if (!result.ok) throw new HttpError(400, result.reason);
    return privateJson({ migration: result }, { status: 201 });
  });
}
