import { z } from "zod";
import { createDb } from "../lib/db.ts";
import { normalizedIdentity } from "../lib/security.ts";
import { createUserSchema } from "../http/contracts.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { invitePath, issueInvite } from "../features/invites/invites.ts";

/**
 * Host-operator command; never exposed through an API.
 *   bootstrap <username> <email> <display name>              first administrator (empty database)
 *   bootstrap --add-admin <username> <email> <display name>  another administrator
 * Prints a one-time invite link: open it to set up a Passkey or link GitHub / Discord.
 */
const addAdmin = process.argv[2] === "--add-admin";
const args = z
  .tuple([
    createUserSchema.shape.username,
    createUserSchema.shape.email,
    createUserSchema.shape.displayName,
  ])
  .parse(process.argv.slice(addAdmin ? 3 : 2));
const url = z.string().url().parse(process.env.DATABASE_URL);
const origin = z.string().url().parse(process.env.PUBLIC_ORIGIN);
const db = createDb(url);

try {
  const [username, email, displayName] = args;
  const isolationLevel = addAdmin
    ? Prisma.TransactionIsolationLevel.ReadCommitted
    : Prisma.TransactionIsolationLevel.Serializable;
  const link = await db.$transaction(
    async (tx) => {
      if (!addAdmin && (await tx.user.count()) !== 0)
        throw new Error("Bootstrap is only permitted on an empty user database");
      const admin = await tx.role.upsert({
        where: { key: "admin" },
        update: {},
        create: { key: "admin", label: "Administrator" },
      });
      await tx.role.upsert({
        where: { key: "member" },
        update: {},
        create: { key: "member", label: "Member" },
      });
      const user = await tx.user.create({
        data: {
          username: normalizedIdentity(username),
          email: normalizedIdentity(email),
          displayName,
          roles: { create: [{ roleId: admin.id }] },
        },
      });
      await tx.auditEvent.create({
        data: {
          action: addAdmin ? "operator.admin.create" : "bootstrap.admin",
          targetType: "user",
          targetId: user.id,
          outcome: "success",
          detail: { roles: ["admin"] },
        },
      });
      return issueInvite(tx, { userId: user.id, actorId: null, purpose: "ACTIVATE" });
    },
    { isolationLevel },
  );
  process.stdout.write(
    `Administrator created. Open this link within 7 days to set up a sign-in method:\n${new URL(invitePath(link.token), origin).href}\n`,
  );
} finally {
  await db.$disconnect();
}
