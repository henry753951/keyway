import { randomUUID } from "node:crypto";
import { ensurePrefixIn, prefixFormatProblem } from "./personal-prefix.ts";
import {
  canManageApp,
  infraOwnerAllowed,
  ownerRoleKey,
  lockApplications,
  type AppActor,
} from "../admin/app-access.ts";
import { leaseColumns, deleteExpiredLeases } from "./leases.ts";
import { reconcileGuestAdmissions } from "../gateway-guests/store.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { every, exclusive, type JobCoordination, type ScheduledJob } from "../../lib/schedule.ts";
import { currentGeneration } from "../gateway/access-state.ts";
import { checkChange, ConfigInvalidError, latestVersion } from "./config-compiler.ts";
import { recordChange, settleChange, sweepChanges, type Pass } from "./config-changes.ts";
import {
  changedFields,
  mergePatch,
  parseSnapshot,
  revertTo,
  SNAPSHOT_FIELDS,
  snapshotInput,
  snapshotOf,
  snapshotOfInput,
  type RouteSnapshot,
  type SnapshotField,
} from "./route-snapshot.ts";
import {
  applicationData,
  checkRouteInput,
  policyColumns,
  routeInclude,
  ruleRows,
  targetColumns,
  type InputProblem,
  type RouteInput,
  type RouteRecord,
} from "./store.ts";
import { inputAddress, routeHost, routeSuffixes, type RouteSuffixes } from "./suffixes.ts";

/**
 * RouteChangeService: every change to a route (create, patch, revert, delete) is one transaction
 * that validates it, writes the route and its revision, records a GatewayConfigChange and audits
 * it. After the commit the change waits (briefly) for the coalesced compile that contains it
 * (config-changes.ts). The answer carries a receipt: what the gateways must hold for the change
 * to be in effect.
 */

/** Revisions kept per route (older ones go with the next change; retention removes old ones). */
export const KEPT_REVISIONS = 50;

export type Source = "WEB" | "REVERT" | "SYSTEM" | "API";
/** `admin`: an administrator, the only one who may set or change a custom host. */
export type Actor = {
  auth?: AppActor;
  id: string | null;
  source: Source;
  admin?: boolean;
  guestWrite?: boolean;
};
export type Receipt = {
  revision: number;
  /** The configuration version that contains the change (null: not configured or still compiling). */
  configVersion: number | null;
  generation: number;
  /** The change's sequence; null when nothing changed. */
  change: number | null;
};

export type ChangeFailure =
  | { kind: "not_found" }
  | { kind: "invalid"; problem: InputProblem }
  /** Not allowed for this person (a custom host set or changed by someone else). */
  | {
      kind: "forbidden";
      problem:
        | "custom_host_admin_only"
        | "zone_admin_only"
        | "guest_scope_required"
        | "guest_unavailable";
    }
  | { kind: "hostname_exists" }
  | {
      kind: "conflict";
      conflictingFields: string[];
      by: { name: string } | null;
      at: string | null;
    }
  | { kind: "revision_not_found" }
  | { kind: "config_invalid"; problem: string; routeId: string | null };
export type ChangeResult =
  | { ok: true; route: RouteRecord; receipt: Receipt }
  | (ChangeFailure & { ok: false });
/** Fields to change; undefined leaves a field as it is (null is a value). */
export type PrefixMoveResult =
  | {
      ok: true;
      from: string;
      to: string;
      moved: { id: string; hostname: string; newHostname: string }[];
      receipt: { change: number | null; configVersion: number | null; generation: number };
    }
  | { ok: false; kind: "invalid"; problem: InputProblem }
  | { ok: false; kind: "not_found" }
  | { ok: false; kind: "config_invalid"; problem: string; routeId: string | null };
export type RoutePatch = { [K in keyof RouteInput]?: RouteInput[K] | undefined };

type Tx = Prisma.TransactionClient;
/** `change`: the recorded GatewayConfigChange, null when nothing changed. */
type Write = { route: RouteRecord; revision: number; change: number | null };

const roleLinks = (keys: string[]) => ({
  create: keys.map((key) => ({ role: { connect: { key } } })),
});
const replaceRoleLinks = (keys: string[]) => ({ deleteMany: {}, ...roleLinks(keys) });

/** Thrown inside a transaction to roll it back with an answer. */
class Refused extends Error {
  readonly failure: ChangeFailure;
  constructor(failure: ChangeFailure) {
    super(failure.kind);
    this.failure = failure;
  }
}

export function createRouteChanges(db: Db, config: Config, guestAvailable = false) {
  function checkGuestChange(actor: Actor, input: RouteInput, previous = false) {
    const enabled = input.access.externals?.enabled ?? false;
    if (previous === enabled) return;
    if (actor.guestWrite === false || (actor.source === "API" && !actor.guestWrite))
      throw new Refused({ kind: "forbidden", problem: "guest_scope_required" });
    if (enabled && !guestAvailable)
      throw new Refused({ kind: "forbidden", problem: "guest_unavailable" });
  }
  const suffixes = routeSuffixes(config);
  const authHost = new URL(config.PUBLIC_ORIGIN).hostname;
  const checkOptions = (s: RouteSuffixes) => ({
    suffixes: s,
    authHost,
    blocked: config.GATEWAY_BLOCKED_CIDRS,
    allowAnyUpstream: config.GATEWAY_ALLOW_ANY_UPSTREAM,
  });

  async function receipt(written: Write, actor: Actor): Promise<Receipt> {
    const settled =
      written.change === null
        ? { configVersion: await latestVersion(db) }
        : await settleChange(db, config, written.change, { actorId: actor.id });
    return {
      revision: written.revision,
      configVersion: settled.configVersion,
      // Read after the commit, so it is at least the generation the change produced.
      generation: await currentGeneration(db),
      change: written.change,
    };
  }

  /** Runs a change; refusals and unique-name races become answers. */
  async function run(actor: Actor, change: (tx: Tx) => Promise<Write>): Promise<ChangeResult> {
    try {
      const written = await db.$transaction(
        async (tx) => {
          // Prefix changes and route writes acquire locks in the same order.
          if (suffixes?.zones)
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('personal_prefix'))::text`;
          return change(tx);
        },
        { timeout: 15_000 },
      );
      return {
        ok: true,
        route: written.route,
        receipt: await receipt(written, actor),
      };
    } catch (error) {
      if (error instanceof Refused) return { ok: false, ...error.failure };
      if (error instanceof ConfigInvalidError)
        return {
          ok: false,
          kind: "config_invalid",
          problem: error.problem,
          routeId: error.routeId,
        };
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        return { ok: false, kind: "hostname_exists" };
      throw error;
    }
  }

  /** Checks the touched routes against the gateway rules and records the change to compile. */
  async function compileLater(tx: Tx, touched: string[]): Promise<number> {
    await checkChange(tx, config, touched);
    return recordChange(tx);
  }

  async function audit(
    tx: Tx,
    actor: Actor,
    action: string,
    routeId: string,
    detail: Prisma.InputJsonValue,
  ) {
    await tx.auditEvent.create({
      data: {
        actorId: actor.id,
        action,
        targetType: "app_route",
        targetId: routeId,
        outcome: "success",
        detail,
      },
    });
  }

  async function recordRevision(
    tx: Tx,
    routeId: string,
    revision: number,
    snapshot: RouteSnapshot,
    changed: readonly string[],
    actor: Actor,
  ) {
    await tx.appRouteRevision.create({
      data: {
        routeId,
        revision,
        data: snapshot as unknown as Prisma.InputJsonValue,
        changed: [...changed],
        source: actor.source,
        actorId: actor.id,
      },
    });
    await tx.appRouteRevision.deleteMany({
      where: { routeId, revision: { lte: revision - KEPT_REVISIONS } },
    });
  }

  /** Locks the route row and loads it; the next change to it waits for this one. */
  async function lockRoute(tx: Tx, id: string, actor: Actor): Promise<RouteRecord> {
    // A transfer can land between the HTTP guard and this transaction. Lock the
    // owner before the route (same order as linking), then check the new owner.
    const initial = await tx.appRoute.findUnique({
      where: { id },
      select: { applicationId: true },
    });
    if (!initial) throw new Refused({ kind: "not_found" });
    await lockApplications(tx, [initial.applicationId]);
    await tx.$queryRaw`SELECT "id" FROM "AppRoute" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const route = await tx.appRoute.findUnique({ where: { id }, include: routeInclude });
    if (
      !route ||
      !actor.auth ||
      (route.zone === "INFRA" && !actor.auth.roles.includes("admin")) ||
      !canManageApp(config, actor.auth, route.application)
    )
      throw new Refused({ kind: "not_found" });
    return route;
  }

  /** Fields later revisions changed, or every field when some of them are no longer kept. */
  async function changedSince(tx: Tx, route: RouteRecord, after: number) {
    const later = await tx.appRouteRevision.findMany({
      where: { routeId: route.id, revision: { gt: after } },
      orderBy: { revision: "desc" },
      select: { revision: true, changed: true, actorId: true, createdAt: true },
    });
    const complete = later.length === route.revision - after;
    return {
      fields: new Set<string>(complete ? later.flatMap((row) => row.changed) : SNAPSHOT_FIELDS),
      later,
    };
  }

  /** Route addresses come from server ownership. Reverts cannot resurrect an old prefix. */
  async function place(
    tx: Tx,
    actor: Actor,
    input: RouteInput,
    ownerId: string | null,
    previous?: RouteRecord,
  ): Promise<RouteInput> {
    const zone = input.zone ?? (suffixes?.zones ? "MEMBER" : "LAB");
    if (!suffixes?.zones && zone !== "LAB")
      throw new Refused({ kind: "invalid", problem: "zones_disabled" });
    // Switching a deployment back to single-level names cannot let a former personal
    // route silently move into the shared zone.
    const switching = previous && zone !== previous.zone;
    const changingSharedName =
      previous &&
      zone === "LAB" &&
      (input.hostnameLabel !== previous.hostnameLabel ||
        input.ingress !== previous.ingress ||
        (input.customHost ?? null) !== previous.customHost);
    if (
      !actor.admin &&
      (switching ||
        (suffixes?.zones &&
          ((!previous && zone !== "MEMBER") || changingSharedName || zone === "INFRA")))
    )
      throw new Refused({ kind: "forbidden", problem: "zone_admin_only" });
    if (zone !== "LAB" && input.customHost)
      throw new Refused({ kind: "invalid", problem: "zone_custom_host" });
    if (zone === "INFRA") {
      if (previous?.zone !== "INFRA") {
        const role = previous?.application.ownerRole?.key;
        const person =
          ownerId &&
          (await tx.user.findFirst({
            where: { id: ownerId, status: "ACTIVE", kind: "PERSON" },
            select: { roles: { select: { role: ownerRoleKey } } },
          }));
        const owner = role
          ? { roleKey: role }
          : ownerId
            ? { roles: person ? person.roles.map((row) => row.role.key) : [] }
            : null;
        if (!infraOwnerAllowed(owner))
          throw new Refused({ kind: "invalid", problem: "infra_owner_admin_only" });
      }
      if (!suffixes?.infra) throw new Refused({ kind: "invalid", problem: "infra_unavailable" });
      if (
        input.access.mode !== "SIGN_IN" ||
        !input.access.members.enabled ||
        input.access.externals?.enabled ||
        input.rules?.some((rule) => rule.mode !== "SSO")
      )
        throw new Refused({ kind: "invalid", problem: "infra_sign_in_required" });
      return { ...input, zone, ingress: "WAN", namespace: "" };
    }
    if (zone === "MEMBER") {
      const namespace =
        previous?.zone === "MEMBER"
          ? previous.namespace
          : ownerId
            ? await ensurePrefixIn(tx, ownerId)
            : null;
      if (!namespace) throw new Refused({ kind: "invalid", problem: "zone_needs_owner" });
      return { ...input, zone, namespace };
    }
    if (!previous || input.hostnameLabel !== previous.hostnameLabel || previous.zone !== "LAB") {
      const held = await tx.personalPrefix.findUnique({
        where: { prefix: input.hostnameLabel },
        select: { prefix: true },
      });
      if (held) throw new Refused({ kind: "invalid", problem: "label_is_prefix" });
    }
    return { ...input, zone, namespace: "" };
  }

  /** Writes a snapshot over the route and its app, as revision route.revision + 1. */
  async function writeSnapshot(
    tx: Tx,
    route: RouteRecord,
    next: RouteSnapshot,
    changed: readonly SnapshotField[],
    actor: Actor,
  ): Promise<{ record: RouteRecord; revision: number }> {
    if (!suffixes) throw new Refused({ kind: "invalid", problem: "invalid_hostname" });
    if (changed.includes("customHost") && !actor.admin)
      throw new Refused({ kind: "forbidden", problem: "custom_host_admin_only" });
    const input = await place(tx, actor, snapshotInput(next), route.application.ownerId, route);
    changed = changedFields(snapshotOf(route), snapshotOfInput(input));
    if (!changed.length) return { record: route, revision: route.revision };
    checkGuestChange(actor, input, route.externalsEnabled);
    // Only a set or changed custom host must be on the operator's list; one stored before the
    // host left the list does not block other edits (the gateway leaves such a route out).
    if (
      changed.includes("customHost") &&
      input.customHost != null &&
      !suffixes.custom.includes(input.customHost)
    )
      throw new Refused({ kind: "invalid", problem: "custom_host_not_allowed" });
    const checked = await checkRouteInput(tx, input, checkOptions(suffixes));
    if ("problem" in checked) throw new Refused({ kind: "invalid", problem: checked.problem });
    const revision = route.revision + 1;
    if (route.externalsEnabled && !input.access.externals?.enabled)
      await reconcileGuestAdmissions(tx, route.id, { externalsEnabled: false });
    await tx.appRoute.update({
      where: { id: route.id },
      data: {
        hostnameLabel: input.hostnameLabel,
        zone: input.zone ?? "LAB",
        namespace: input.namespace ?? "",
        ingress: input.ingress,
        customHost: input.customHost ?? null,
        ...targetColumns(input),
        enabled: input.enabled,
        ...policyColumns(input.access),
        sourceAllowlist: checked.sourceAllowlist,
        tokenHeader: input.tokenHeader ?? null,
        revision,
        ...(changed.includes("rules") ? { rules: ruleRows(input) } : {}),
      },
    });
    await tx.application.update({
      where: { id: route.applicationId },
      data: {
        ...applicationData(input, suffixes),
        ...(input.zone !== route.zone || input.zone === "LAB"
          ? { slug: input.zone === "LAB" ? `route-${input.hostnameLabel}` : `route--${route.id}` }
          : {}),
        ...(changed.includes("accessRoles") ? { roles: replaceRoleLinks(input.accessRoles) } : {}),
        ...(changed.includes("directoryRoles")
          ? { directoryRoles: replaceRoleLinks(input.directoryRoles) }
          : {}),
      },
    });
    const record = await tx.appRoute.findUniqueOrThrow({
      where: { id: route.id },
      include: routeInclude,
    });
    // The stored form (normalized allowlist) is what the revision keeps.
    await recordRevision(tx, route.id, revision, snapshotOf(record), changed, actor);
    return { record, revision };
  }

  async function conflictBy(
    tx: Tx,
    later: { changed: string[]; actorId: string | null; createdAt: Date }[],
    fields: string[],
  ) {
    const newest = later.find((row) => row.changed.some((field) => fields.includes(field)));
    const user = newest?.actorId
      ? await tx.user.findUnique({ where: { id: newest.actorId }, select: { displayName: true } })
      : null;
    return {
      by: user ? { name: user.displayName } : null,
      at: newest?.createdAt.toISOString() ?? null,
    };
  }

  return {
    async movePrefix(
      actor: Actor & { id: string },
      userId: string,
      to: string,
      expectedPrefix: string,
    ): Promise<PrefixMoveResult> {
      if (!suffixes?.zones) return { ok: false, kind: "invalid", problem: "zones_disabled" };
      if (actor.id !== userId && !actor.admin) return { ok: false, kind: "not_found" };
      try {
        const outcome = await db.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('personal_prefix'))::text`;
            const from = await ensurePrefixIn(tx, userId);
            if (from !== expectedPrefix)
              throw new Refused({ kind: "invalid", problem: "prefix_changed" });
            if (from === to) return { from, moved: [] as RouteRecord[], change: null };
            const formatProblem = prefixFormatProblem(to);
            if (formatProblem) throw new Refused({ kind: "invalid", problem: formatProblem });
            const [held, lab, member] = await Promise.all([
              tx.personalPrefix.findUnique({ where: { prefix: to }, select: { prefix: true } }),
              tx.appRoute.findFirst({
                where: { zone: "LAB", hostnameLabel: to },
                select: { id: true },
              }),
              tx.appRoute.findFirst({
                where: { zone: "MEMBER", namespace: to },
                select: { id: true },
              }),
            ]);
            if (lab) throw new Refused({ kind: "invalid", problem: "prefix_is_lab_label" });
            if (held || member) throw new Refused({ kind: "invalid", problem: "prefix_taken" });
            await tx.personalPrefix.delete({ where: { prefix: from } });
            await tx.personalPrefix.create({ data: { prefix: to, userId } });
            const routes = await tx.appRoute.findMany({
              where: { zone: "MEMBER", namespace: from },
              orderBy: { hostnameLabel: "asc" },
              include: routeInclude,
            });
            // Transfers and route edits also lock applications before their routes.
            await lockApplications(
              tx,
              routes.map((route) => route.applicationId),
            );
            const moved: RouteRecord[] = [];
            for (const route of routes) {
              const revision = route.revision + 1;
              const record = await tx.appRoute.update({
                where: { id: route.id },
                data: { namespace: to, revision },
                include: routeInclude,
              });
              await recordRevision(
                tx,
                route.id,
                revision,
                snapshotOf(record),
                ["namespace"],
                actor,
              );
              const host = suffixes && routeHost(suffixes, record);
              if (!host || host.length > 253 || host === authHost)
                throw new Refused({ kind: "invalid", problem: "invalid_hostname" });
              await tx.application.update({
                where: { id: record.applicationId },
                data: { url: `https://${host}/` },
              });
              moved.push(record);
            }
            const change = await compileLater(
              tx,
              moved.map((route) => route.id),
            );
            const hostOf = (record: RouteRecord, namespace: string) =>
              suffixes
                ? routeHost(suffixes, {
                    hostnameLabel: record.hostnameLabel,
                    ingress: record.ingress,
                    customHost: record.customHost,
                    zone: "MEMBER",
                    namespace,
                  })
                : "";
            for (const record of moved)
              await audit(tx, actor, "app_route.update", record.id, {
                revision: record.revision,
                changed: ["namespace"],
                reason: "personal_prefix",
                from,
                to,
                source: actor.source,
                change,
              });
            await tx.auditEvent.create({
              data: {
                actorId: actor.id,
                action: "personal_prefix.change",
                targetType: "user",
                targetId: userId,
                outcome: "success",
                detail: {
                  from,
                  to,
                  routes: moved.length,
                  hostnames: moved.map((record) => ({
                    from: hostOf(record, from),
                    to: hostOf(record, to),
                  })),
                  change,
                  source: actor.source,
                },
              },
            });
            return { from, moved, change };
          },
          { timeout: 15_000 },
        );
        const settled =
          outcome.change === null
            ? { configVersion: await latestVersion(db) }
            : await settleChange(db, config, outcome.change, { actorId: actor.id });
        return {
          ok: true,
          from: outcome.from,
          to,
          moved: outcome.moved.map((record) => ({
            id: record.id,
            hostname: suffixes ? routeHost(suffixes, { ...record, namespace: outcome.from }) : "",
            newHostname: suffixes ? routeHost(suffixes, { ...record, namespace: to }) : "",
          })),
          receipt: {
            change: outcome.change,
            configVersion: settled.configVersion,
            generation: await currentGeneration(db),
          },
        };
      } catch (error) {
        if (error instanceof Refused)
          return {
            ok: false,
            kind: "invalid",
            problem: error.failure.kind === "invalid" ? error.failure.problem : "prefix_taken",
          };
        if (error instanceof ConfigInvalidError)
          return {
            ok: false,
            kind: "config_invalid",
            problem: error.problem,
            routeId: error.routeId,
          };
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return { ok: false, kind: "invalid", problem: "prefix_taken" };
        throw error;
      }
    },

    async releaseReserved(actor: Actor & { id: string }, prefix: string) {
      return db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('personal_prefix'))::text`;
        const row = await tx.personalPrefix.findUnique({ where: { prefix } });
        if (!row) return { ok: false, kind: "not_found" } as const;
        if (
          row.userId ||
          (await tx.appRoute.findFirst({
            where: { zone: "MEMBER", namespace: prefix },
            select: { id: true },
          }))
        )
          return { ok: false, kind: "prefix_taken" } as const;
        await tx.personalPrefix.delete({ where: { prefix } });
        await tx.auditEvent.create({
          data: {
            actorId: actor.id,
            action: "personal_prefix.release",
            targetType: "personal_prefix",
            targetId: prefix,
            outcome: "success",
            detail: { prefix },
          },
        });
        return { ok: true } as const;
      });
    },
    /** A new route, its app and revision 1. */
    create(actor: Actor, ownerId: string, input: RouteInput): Promise<ChangeResult> {
      return run(actor, async (tx) => {
        if (!suffixes) throw new Refused({ kind: "invalid", problem: "invalid_hostname" });
        if (input.customHost != null && !actor.admin)
          throw new Refused({ kind: "forbidden", problem: "custom_host_admin_only" });
        if (input.customHost != null && !suffixes.custom.includes(input.customHost))
          throw new Refused({ kind: "invalid", problem: "custom_host_not_allowed" });
        input = await place(tx, actor, input, ownerId);
        checkGuestChange(actor, input);
        const checked = await checkRouteInput(tx, input, checkOptions(suffixes));
        if ("problem" in checked) throw new Refused({ kind: "invalid", problem: checked.problem });
        const id = randomUUID();
        const application = await tx.application.create({
          data: {
            ...applicationData(input, suffixes),
            slug: input.zone === "LAB" ? `route-${input.hostnameLabel}` : `route--${id}`,
            ownerId,
            roles: roleLinks(input.accessRoles),
            directoryRoles: roleLinks(input.directoryRoles),
          },
        });
        const route = await tx.appRoute.create({
          data: {
            id,
            hostnameLabel: input.hostnameLabel,
            zone: input.zone ?? "LAB",
            namespace: input.namespace ?? "",
            ingress: input.ingress,
            customHost: input.customHost ?? null,
            ...leaseColumns(input.lease, input.leaseDevice),
            ...targetColumns(input),
            enabled: input.enabled,
            ...policyColumns(input.access),
            sourceAllowlist: checked.sourceAllowlist,
            tokenHeader: input.tokenHeader ?? null,
            rules: { create: ruleRows(input).create },
            applicationId: application.id,
          },
          include: routeInclude,
        });
        await recordRevision(tx, route.id, 1, snapshotOf(route), [], actor);
        const change = await compileLater(tx, [route.id]);
        await audit(tx, actor, "app_route.create", route.id, {
          hostname: routeHost(suffixes, inputAddress(input)),
          revision: 1,
          source: actor.source,
          change,
        });
        return { route, revision: 1, change };
      });
    },

    /**
     * Applies the fields in `patch`. A stale `expectedRevision` still saves when nobody else
     * changed the same fields since (field merge); otherwise 409 names who did.
     */
    patch(
      actor: Actor,
      id: string,
      expectedRevision: number,
      patch: RoutePatch,
    ): Promise<ChangeResult> {
      return run(actor, async (tx) => {
        const route = await lockRoute(tx, id, actor);
        const current = snapshotOf(route);
        const sent = SNAPSHOT_FIELDS.filter((field) => patch[field] !== undefined);
        const patched = snapshotOfInput({ ...snapshotInput(current), ...definedFields(patch) });
        let next = patched;
        let changed = changedFields(current, patched);
        if (expectedRevision > route.revision)
          throw new Refused({
            kind: "conflict",
            conflictingFields: sent,
            by: null,
            at: null,
          });
        if (expectedRevision < route.revision) {
          const since = await changedSince(tx, route, expectedRevision);
          const baseRow = await tx.appRouteRevision.findUnique({
            where: { routeId_revision: { routeId: id, revision: expectedRevision } },
          });
          const merged = mergePatch(
            baseRow ? parseSnapshot(baseRow.data) : null,
            current,
            patched,
            sent,
            since.fields,
          );
          if (!merged.ok)
            throw new Refused({
              kind: "conflict",
              conflictingFields: merged.conflictingFields,
              ...(await conflictBy(tx, since.later, merged.conflictingFields)),
            });
          next = merged.next;
          changed = merged.changed;
        }
        if (!changed.length) return { route, revision: route.revision, change: null };
        const written = await writeSnapshot(tx, route, next, changed, actor);
        if (written.revision === route.revision)
          return { route, revision: route.revision, change: null };
        const change = await compileLater(tx, [id]);
        await audit(tx, actor, "app_route.update", id, {
          revision: written.revision,
          changed,
          ...(changed.includes("customHost")
            ? { customHost: written.record.customHost, previousCustomHost: route.customHost }
            : {}),
          source: actor.source,
          change,
        });
        return { route: written.record, revision: written.revision, change };
      });
    },

    /**
     * Undo and rollback: puts back the fields changed after `toRevision` as they were then. A
     * new revision (source REVERT), validated like any change.
     */
    revert(
      actor: Actor,
      id: string,
      toRevision: number,
      expectedRevision: number,
    ): Promise<ChangeResult> {
      return run(actor, async (tx) => {
        const route = await lockRoute(tx, id, actor);
        if (route.revision !== expectedRevision)
          throw new Refused({
            kind: "conflict",
            conflictingFields: [],
            ...(await conflictBy(tx, (await changedSince(tx, route, expectedRevision)).later, [
              ...SNAPSHOT_FIELDS,
            ])),
          });
        if (toRevision >= route.revision) return { route, revision: route.revision, change: null };
        const targetRow = await tx.appRouteRevision.findUnique({
          where: { routeId_revision: { routeId: id, revision: toRevision } },
        });
        const target = targetRow ? parseSnapshot(targetRow.data) : null;
        if (!target) throw new Refused({ kind: "revision_not_found" });
        const since = await changedSince(tx, route, toRevision);
        const { next, changed } = revertTo(target, snapshotOf(route), since.fields);
        if (!changed.length) return { route, revision: route.revision, change: null };
        const written = await writeSnapshot(tx, route, next, changed, {
          ...actor,
          source: "REVERT",
        });
        if (written.revision === route.revision)
          return { route, revision: route.revision, change: null };
        const change = await compileLater(tx, [id]);
        await audit(tx, actor, "app_route.revert", id, {
          revision: written.revision,
          toRevision,
          changed,
          change,
        });
        return { route: written.record, revision: written.revision, change };
      });
    },
  };
}

export type RouteChanges = ReturnType<typeof createRouteChanges>;

/** The patch's fields that are set (undefined means "leave as is"; null is a value). */
function definedFields(patch: RoutePatch): Partial<RouteInput> {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<RouteInput>;
}

/**
 * A deletion (or several): `remove` deletes inside the transaction and records a
 * GatewayConfigChange with it, so deleting is never refused. After the commit the change waits
 * for the compile that contains it. When the configuration cannot be compiled yet, the deletion
 * stays committed and the sweep compiles it later (`removalPending`).
 */
export async function commitRemoval<T>(
  db: Db,
  config: Config,
  actorId: string | null,
  remove: (tx: Tx) => Promise<T>,
): Promise<{
  result: T;
  configVersion: number | null;
  removalPending: boolean;
  generation: number;
}> {
  const { result, change } = await db.$transaction(
    async (tx) => ({ result: await remove(tx), change: await recordChange(tx) }),
    { timeout: 15_000 },
  );
  const settled = await settleChange(db, config, change, { actorId });
  return {
    result,
    configVersion: settled.pending ? await latestVersion(db) : settled.configVersion,
    removalPending: settled.pending,
    generation: await currentGeneration(db),
  };
}

/**
 * Compiles without a change of its own: whatever is left uncompiled, deployment settings
 * (suffix, upstream policy) and removals whose compile failed. Null when nothing could be
 * compiled now (another compile holds the lock, or a gateway-wide problem).
 */
export async function reconcileConfig(db: Db, config: Config): Promise<Pass | null> {
  return sweepChanges(db, config);
}

/**
 * Every 30 s: compile the configuration once more. A no-op unless something is still
 * unapplied: a deletion whose compile failed, or a deployment setting (suffix, upstream
 * policy) that changed with a release.
 */
export function startConfigReconcile(
  db: Db,
  config: Config,
  coordination?: JobCoordination,
): ScheduledJob {
  return every(
    "Gateway configuration",
    30_000,
    async () => {
      await deleteExpiredLeases(db, config);
      const compiled = await reconcileConfig(db, config);
      if (compiled?.signed)
        process.stdout.write(`Gateway configuration v${compiled.version} signed.\n`);
    },
    { initialDelayMs: 15_000, ...exclusive(coordination) },
  );
}
