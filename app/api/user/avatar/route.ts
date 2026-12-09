import sharp from "sharp";
import { forOwner } from "@/src/lib/server/db";
import { handle, HttpError, privateJson, sameOrigin } from "@/src/lib/server/http";
import { requireSession } from "@/src/lib/server/session";

export const dynamic = "force-dynamic";
const maximum = 2 * 1024 * 1024;

export function GET() {
  return handle(async () => {
    const { owner_id: ownerId } = await requireSession();
    const [row] = await forOwner(ownerId, (sql) => sql.query<{ avatar: Uint8Array | null }>(
      "SELECT avatar FROM nexus.profiles WHERE owner_id = $1", [ownerId],
    ));
    if (!row?.avatar) throw new HttpError(404, "No avatar uploaded.");
    return new Response(Uint8Array.from(row.avatar).buffer, {
      headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const session = await requireSession();
    if (Number(request.headers.get("content-length")) > maximum + 16_384) {
      throw new HttpError(413, "Choose a PNG or JPG image up to 2 MB.");
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("avatar");
    if (!(file instanceof File) || file.size < 1 || file.size > maximum || !["image/png", "image/jpeg"].includes(file.type)) {
      throw new HttpError(400, "Choose a PNG or JPG image up to 2 MB.");
    }
    let bytes: Buffer;
    try {
      const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 20_000_000 });
      const { format } = await image.metadata();
      if (format !== (file.type === "image/png" ? "png" : "jpeg")) throw new Error("Unexpected format");
      bytes = await image.rotate().resize(256, 256, { fit: "cover" }).png().toBuffer();
    } catch {
      throw new HttpError(400, "The image could not be read as a valid PNG or JPG.");
    }
    const [profile] = await forOwner(session.owner_id, (sql) => sql.query(`
      UPDATE nexus.profiles SET avatar = $2, avatar_type = 'image/png', updated_at = now()
      WHERE owner_id = $1 RETURNING display_name AS name, bio, avatar IS NOT NULL AS has_avatar, updated_at
    `, [session.owner_id, bytes]));
    return privateJson({ profile });
  });
}
