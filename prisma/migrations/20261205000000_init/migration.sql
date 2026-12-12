-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "InventoryProvider" AS ENUM ('github', 'cloudflare');

-- CreateEnum
CREATE TYPE "InventoryRunStatus" AS ENUM ('queued', 'running', 'succeeded', 'failed');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('PENDING', 'ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "AuthMethod" AS ENUM ('INVITE', 'PASSKEY', 'GITHUB', 'DISCORD');

-- CreateEnum
CREATE TYPE "IdentityProvider" AS ENUM ('GITHUB', 'DISCORD');

-- CreateEnum
CREATE TYPE "OAuthPurpose" AS ENUM ('LOGIN', 'LINK', 'INVITE');

-- CreateEnum
CREATE TYPE "AppType" AS ENUM ('BOOKMARK', 'OIDC', 'SAML', 'FORWARD_AUTH');

-- CreateEnum
CREATE TYPE "NasAccountStatus" AS ENUM ('APPLYING', 'ACTIVE', 'DISABLED', 'ERROR');

-- CreateEnum
CREATE TYPE "NasTier" AS ENUM ('MEMBER', 'ADMIN');

-- CreateEnum
CREATE TYPE "AppRouteIngress" AS ENUM ('INTERNAL', 'WAN');

-- CreateEnum
CREATE TYPE "AppRouteAccessMode" AS ENUM ('PUBLIC', 'SIGN_IN');

-- CreateEnum
CREATE TYPE "RouteChangeSource" AS ENUM ('WEB', 'REVERT', 'SYSTEM', 'MIGRATION');

-- CreateEnum
CREATE TYPE "AppRouteRuleMode" AS ENUM ('PUBLIC', 'SSO', 'SSO_OR_TOKEN', 'TOKEN');

-- CreateEnum
CREATE TYPE "AccessTokenKind" AS ENUM ('PERSONAL', 'SERVICE');

-- CreateEnum
CREATE TYPE "AccessTokenScope" AS ENUM ('GATEWAY', 'DIRECTORY');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('INBOX', 'PUSH');

-- CreateEnum
CREATE TYPE "DeliveryChannel" AS ENUM ('PUSH');

-- CreateEnum
CREATE TYPE "DeliveryState" AS ENUM ('PENDING', 'SENT', 'SKIPPED', 'FAILED');

-- CreateTable
CREATE TABLE "GithubGrant" (
    "organization" TEXT NOT NULL,
    "providerUserId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "invitationId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GithubGrant_pkey" PRIMARY KEY ("organization","providerUserId","scope")
);

-- CreateTable
CREATE TABLE "InventorySource" (
    "provider" "InventoryProvider" NOT NULL,
    "target" TEXT NOT NULL,
    "snapshot" JSONB,
    "observedAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventorySource_pkey" PRIMARY KEY ("provider")
);

-- CreateTable
CREATE TABLE "InventoryRun" (
    "id" UUID NOT NULL,
    "provider" "InventoryProvider" NOT NULL,
    "target" TEXT NOT NULL,
    "status" "InventoryRunStatus" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseId" UUID,
    "leaseUntil" TIMESTAMP(3),
    "errorCode" TEXT,
    "summary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'PENDING',
    "emailVerifiedAt" TIMESTAMP(3),
    "mfaRecoveryRequired" BOOLEAN NOT NULL DEFAULT false,
    "nasTier" "NasTier",
    "nasAccessUpdatedAt" TIMESTAMP(3),
    "showRecentApps" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NasAccount" (
    "userId" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "nasUid" INTEGER,
    "tier" "NasTier" NOT NULL DEFAULT 'MEMBER',
    "status" "NasAccountStatus" NOT NULL DEFAULT 'APPLYING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "passwordSetAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "appliedEmail" TEXT,
    "attemptedKey" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "leaseToken" UUID,
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NasAccount_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "NasPasswordVault" (
    "userId" UUID NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NasPasswordVault_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "NasPasswordWrap" (
    "userId" UUID NOT NULL,
    "passkeyId" UUID NOT NULL,
    "prfSalt" BYTEA NOT NULL,
    "wrappedKey" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NasPasswordWrap_pkey" PRIMARY KEY ("userId","passkeyId")
);

-- CreateTable
CREATE TABLE "Role" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserRole" (
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,

    CONSTRAINT "UserRole_pkey" PRIMARY KEY ("userId","roleId")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "authMethod" "AuthMethod" NOT NULL,
    "recoveryOnly" BOOLEAN NOT NULL DEFAULT false,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasskeyCredential" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" INTEGER NOT NULL,
    "transports" TEXT[],
    "deviceType" TEXT NOT NULL,
    "backedUp" BOOLEAN NOT NULL,
    "nickname" VARCHAR(40),
    "aaguid" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "PasskeyCredential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalIdentity" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "provider" "IdentityProvider" NOT NULL,
    "providerUserId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "ExternalIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OAuthState" (
    "id" UUID NOT NULL,
    "stateHash" TEXT NOT NULL,
    "provider" "IdentityProvider" NOT NULL,
    "purpose" "OAuthPurpose" NOT NULL,
    "userId" UUID,
    "sessionId" UUID,
    "inviteId" UUID,
    "codeVerifier" TEXT NOT NULL,
    "returnTo" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TotpCredential" (
    "userId" UUID NOT NULL,
    "secretCiphertext" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "lastUsedStep" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TotpCredential_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "RecoveryCode" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "codeHash" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MfaChallenge" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "method" "AuthMethod" NOT NULL,
    "returnTo" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MfaChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserInvite" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "purpose" VARCHAR(16) NOT NULL DEFAULT 'ACTIVATE',
    "createdById" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasskeyChallenge" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "challenge" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasskeyChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Application" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL,
    "type" "AppType" NOT NULL,
    "url" TEXT NOT NULL,
    "oidcClientId" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "listed" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "maintenanceReason" VARCHAR(500),
    "maintenanceAlternativeUrl" VARCHAR(2048),
    "iconId" UUID,
    "anyAccount" BOOLEAN NOT NULL DEFAULT false,
    "ownerId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationSso" (
    "applicationId" UUID NOT NULL,
    "settings" JSONB NOT NULL,
    "secretCiphertext" TEXT,
    "signingCertPem" TEXT,
    "entityId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "revokedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationSso_pkey" PRIMARY KEY ("applicationId")
);

-- CreateTable
CREATE TABLE "ApplicationIconObject" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationIconObject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationRole" (
    "applicationId" UUID NOT NULL,
    "roleId" UUID NOT NULL,

    CONSTRAINT "ApplicationRole_pkey" PRIMARY KEY ("applicationId","roleId")
);

-- CreateTable
CREATE TABLE "ApplicationDirectoryRole" (
    "applicationId" UUID NOT NULL,
    "roleId" UUID NOT NULL,

    CONSTRAINT "ApplicationDirectoryRole_pkey" PRIMARY KEY ("applicationId","roleId")
);

-- CreateTable
CREATE TABLE "ApplicationLink" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "url" VARCHAR(2048) NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationLinkRole" (
    "linkId" UUID NOT NULL,
    "roleId" UUID NOT NULL,

    CONSTRAINT "ApplicationLinkRole_pkey" PRIMARY KEY ("linkId","roleId")
);

-- CreateTable
CREATE TABLE "ApplicationPreference" (
    "userId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "favorite" BOOLEAN NOT NULL DEFAULT false,
    "lastOpenedAt" TIMESTAMP(3),

    CONSTRAINT "ApplicationPreference_pkey" PRIMARY KEY ("userId","applicationId")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "outcome" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OidcArtifact" (
    "kind" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "uid" TEXT,
    "userCode" TEXT,
    "grantId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "OidcArtifact_pkey" PRIMARY KEY ("kind","id")
);

-- CreateTable
CREATE TABLE "SamlRequest" (
    "requestId" TEXT NOT NULL,
    "spSlug" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "requestQuery" TEXT NOT NULL,
    "relayState" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SamlRequest_pkey" PRIMARY KEY ("requestId")
);

-- CreateTable
CREATE TABLE "GatewayCode" (
    "codeHash" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "appId" UUID NOT NULL,
    "sessionId" UUID,
    "returnUrl" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayCode_pkey" PRIMARY KEY ("codeHash")
);

-- CreateTable
CREATE TABLE "UpstreamNetwork" (
    "id" UUID NOT NULL,
    "cidr" TEXT NOT NULL,
    "label" VARCHAR(80) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UpstreamNetwork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppRoute" (
    "id" UUID NOT NULL,
    "hostnameLabel" VARCHAR(63) NOT NULL,
    "ingress" "AppRouteIngress" NOT NULL DEFAULT 'INTERNAL',
    "upstreamScheme" VARCHAR(5) NOT NULL,
    "upstreamHost" VARCHAR(45) NOT NULL,
    "upstreamPort" INTEGER NOT NULL,
    "upstreamInsecure" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "accessMode" "AppRouteAccessMode" NOT NULL DEFAULT 'SIGN_IN',
    "membersEnabled" BOOLEAN NOT NULL DEFAULT true,
    "memberRolesOnly" BOOLEAN NOT NULL DEFAULT true,
    "sourceAllowlist" TEXT[],
    "applicationId" UUID NOT NULL,
    "ssoApplicationId" UUID,
    "tokenHeader" VARCHAR(64),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppRouteRevision" (
    "routeId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "changed" TEXT[],
    "source" "RouteChangeSource" NOT NULL,
    "actorId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppRouteRevision_pkey" PRIMARY KEY ("routeId","revision")
);

-- CreateTable
CREATE TABLE "GatewayConfigVersion" (
    "version" SERIAL NOT NULL,
    "body" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "publishedBy" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayConfigVersion_pkey" PRIMARY KEY ("version")
);

-- CreateTable
CREATE TABLE "GatewayAgentReport" (
    "agentId" VARCHAR(64) NOT NULL,
    "appliedVersion" INTEGER,
    "accessGeneration" BIGINT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "lastError" VARCHAR(500),
    "certificateNotAfter" TIMESTAMP(3),
    "routeErrors" JSONB NOT NULL DEFAULT '[]',
    "agentVersion" VARCHAR(40),
    "accessFormats" INTEGER[] DEFAULT ARRAY[]::INTEGER[],

    CONSTRAINT "GatewayAgentReport_pkey" PRIMARY KEY ("agentId")
);

-- CreateTable
CREATE TABLE "AppRouteRule" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "prefix" VARCHAR(200) NOT NULL,
    "methods" TEXT[],
    "mode" "AppRouteRuleMode" NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "AppRouteRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewaySession" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewaySession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessToken" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "prefix" VARCHAR(16) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "kind" "AccessTokenKind" NOT NULL,
    "ownerId" UUID,
    "createdById" UUID,
    "rateLimit" INTEGER,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "useCount" BIGINT NOT NULL DEFAULT 0,
    "scopes" "AccessTokenScope"[] DEFAULT ARRAY['GATEWAY']::"AccessTokenScope"[],
    "directoryRateLimit" INTEGER,
    "previousHash" TEXT,
    "previousValidUntil" TIMESTAMP(3),
    "rotatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppSubjectLink" (
    "routeId" UUID NOT NULL,
    "subject" VARCHAR(64) NOT NULL,
    "userId" UUID,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),
    "lostAccessAt" TIMESTAMP(3),

    CONSTRAINT "AppSubjectLink_pkey" PRIMARY KEY ("routeId","subject")
);

-- CreateTable
CREATE TABLE "AccessTokenRoute" (
    "tokenId" UUID NOT NULL,
    "routeId" UUID NOT NULL,

    CONSTRAINT "AccessTokenRoute_pkey" PRIMARY KEY ("tokenId","routeId")
);

-- CreateTable
CREATE TABLE "GatewayProbe" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "userId" UUID NOT NULL,
    "scheme" VARCHAR(5) NOT NULL,
    "host" VARCHAR(45) NOT NULL,
    "port" INTEGER NOT NULL,
    "insecure" BOOLEAN NOT NULL,
    "path" VARCHAR(256) NOT NULL,
    "websocket" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayProbe_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayProbeResult" (
    "probeId" UUID NOT NULL,
    "agentId" VARCHAR(64) NOT NULL,
    "tcp" VARCHAR(12) NOT NULL,
    "httpStatus" INTEGER,
    "tls" VARCHAR(8),
    "websocket" VARCHAR(12),
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayProbeResult_pkey" PRIMARY KEY ("probeId","agentId")
);

-- CreateTable
CREATE TABLE "GatewayAuthState" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "generation" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "GatewayAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayIdentityKey" (
    "kid" VARCHAR(64) NOT NULL,
    "publicJwk" JSONB NOT NULL,
    "sealed" TEXT NOT NULL,
    "sealedFor" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "GatewayIdentityKey_pkey" PRIMARY KEY ("kid")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "topic" VARCHAR(80) NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "subjectType" VARCHAR(40) NOT NULL,
    "subjectId" VARCHAR(128) NOT NULL,
    "actorId" UUID,
    "data" JSONB NOT NULL DEFAULT '{}',
    "url" VARCHAR(2000) NOT NULL,
    "dedupeKey" VARCHAR(300) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" UUID NOT NULL,
    "notificationId" UUID NOT NULL,
    "channel" "DeliveryChannel" NOT NULL,
    "state" "DeliveryState" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "errorCode" VARCHAR(40),

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationPreference" (
    "userId" UUID NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("userId","category","channel")
);

-- CreateTable
CREATE TABLE "NotificationSettings" (
    "userId" UUID NOT NULL,
    "quietStart" INTEGER,
    "quietEnd" INTEGER,
    "timeZone" VARCHAR(100) NOT NULL DEFAULT 'Asia/Taipei',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationSettings_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PushSubscription" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "endpoint" VARCHAR(2000) NOT NULL,
    "p256dh" VARCHAR(200) NOT NULL,
    "auth" VARCHAR(100) NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "sessionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSuccessAt" TIMESTAMP(3),
    "failures" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationActionToken" (
    "id" UUID NOT NULL,
    "notificationId" UUID NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "actions" TEXT[],
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationActionToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InventoryRun_status_availableAt_leaseUntil_idx" ON "InventoryRun"("status", "availableAt", "leaseUntil");

-- CreateIndex
CREATE INDEX "InventoryRun_provider_createdAt_idx" ON "InventoryRun"("provider", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "NasAccount_username_key" ON "NasAccount"("username");

-- CreateIndex
CREATE INDEX "NasPasswordWrap_passkeyId_idx" ON "NasPasswordWrap"("passkeyId");

-- CreateIndex
CREATE UNIQUE INDEX "Role_key_key" ON "Role"("key");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_expiresAt_idx" ON "Session"("userId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "PasskeyCredential_credentialId_key" ON "PasskeyCredential"("credentialId");

-- CreateIndex
CREATE INDEX "PasskeyCredential_userId_idx" ON "PasskeyCredential"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalIdentity_provider_providerUserId_key" ON "ExternalIdentity"("provider", "providerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalIdentity_userId_provider_key" ON "ExternalIdentity"("userId", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthState_stateHash_key" ON "OAuthState"("stateHash");

-- CreateIndex
CREATE INDEX "OAuthState_expiresAt_idx" ON "OAuthState"("expiresAt");

-- CreateIndex
CREATE INDEX "RecoveryCode_userId_idx" ON "RecoveryCode"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "MfaChallenge_tokenHash_key" ON "MfaChallenge"("tokenHash");

-- CreateIndex
CREATE INDEX "MfaChallenge_userId_createdAt_idx" ON "MfaChallenge"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "UserInvite_tokenHash_key" ON "UserInvite"("tokenHash");

-- CreateIndex
CREATE INDEX "UserInvite_userId_createdAt_idx" ON "UserInvite"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "UserInvite_expiresAt_idx" ON "UserInvite"("expiresAt");

-- CreateIndex
CREATE INDEX "PasskeyChallenge_expiresAt_idx" ON "PasskeyChallenge"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Application_slug_key" ON "Application"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Application_oidcClientId_key" ON "Application"("oidcClientId");

-- CreateIndex
CREATE UNIQUE INDEX "Application_iconId_key" ON "Application"("iconId");

-- CreateIndex
CREATE INDEX "Application_ownerId_idx" ON "Application"("ownerId");

-- CreateIndex
CREATE INDEX "ApplicationIconObject_expiresAt_idx" ON "ApplicationIconObject"("expiresAt");

-- CreateIndex
CREATE INDEX "ApplicationLink_applicationId_position_idx" ON "ApplicationLink"("applicationId", "position");

-- CreateIndex
CREATE INDEX "AuditEvent_createdAt_idx" ON "AuditEvent"("createdAt");

-- CreateIndex
CREATE INDEX "OidcArtifact_kind_uid_idx" ON "OidcArtifact"("kind", "uid");

-- CreateIndex
CREATE INDEX "OidcArtifact_kind_userCode_idx" ON "OidcArtifact"("kind", "userCode");

-- CreateIndex
CREATE INDEX "OidcArtifact_grantId_idx" ON "OidcArtifact"("grantId");

-- CreateIndex
CREATE INDEX "OidcArtifact_expiresAt_idx" ON "OidcArtifact"("expiresAt");

-- CreateIndex
CREATE INDEX "SamlRequest_expiresAt_idx" ON "SamlRequest"("expiresAt");

-- CreateIndex
CREATE INDEX "GatewayCode_expiresAt_idx" ON "GatewayCode"("expiresAt");

-- CreateIndex
CREATE INDEX "GatewayCode_sessionId_idx" ON "GatewayCode"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "UpstreamNetwork_cidr_key" ON "UpstreamNetwork"("cidr");

-- CreateIndex
CREATE UNIQUE INDEX "AppRoute_hostnameLabel_key" ON "AppRoute"("hostnameLabel");

-- CreateIndex
CREATE UNIQUE INDEX "AppRoute_applicationId_key" ON "AppRoute"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "AppRoute_ssoApplicationId_key" ON "AppRoute"("ssoApplicationId");

-- CreateIndex
CREATE INDEX "AppRouteRevision_createdAt_idx" ON "AppRouteRevision"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AppRouteRule_routeId_position_key" ON "AppRouteRule"("routeId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "GatewaySession_tokenHash_key" ON "GatewaySession"("tokenHash");

-- CreateIndex
CREATE INDEX "GatewaySession_expiresAt_idx" ON "GatewaySession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "AccessToken_tokenHash_key" ON "AccessToken"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "AccessToken_previousHash_key" ON "AccessToken"("previousHash");

-- CreateIndex
CREATE INDEX "AccessToken_ownerId_idx" ON "AccessToken"("ownerId");

-- CreateIndex
CREATE INDEX "AppSubjectLink_lostAccessAt_idx" ON "AppSubjectLink"("lostAccessAt");

-- CreateIndex
CREATE INDEX "AppSubjectLink_userId_idx" ON "AppSubjectLink"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "GatewayProbe_seq_key" ON "GatewayProbe"("seq");

-- CreateIndex
CREATE INDEX "GatewayProbe_createdAt_idx" ON "GatewayProbe"("createdAt");

-- CreateIndex
CREATE INDEX "GatewayProbe_userId_createdAt_idx" ON "GatewayProbe"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "GatewayIdentityKey_retiredAt_createdAt_idx" ON "GatewayIdentityKey"("retiredAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");

-- CreateIndex
CREATE INDEX "Notification_recipientId_createdAt_id_idx" ON "Notification"("recipientId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Notification_recipientId_readAt_idx" ON "Notification"("recipientId", "readAt");

-- CreateIndex
CREATE INDEX "Notification_createdAt_idx" ON "Notification"("createdAt");

-- CreateIndex
CREATE INDEX "NotificationDelivery_state_nextAt_idx" ON "NotificationDelivery"("state", "nextAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_notificationId_channel_key" ON "NotificationDelivery"("notificationId", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");

-- CreateIndex
CREATE INDEX "PushSubscription_sessionId_idx" ON "PushSubscription"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationActionToken_tokenHash_key" ON "NotificationActionToken"("tokenHash");

-- CreateIndex
CREATE INDEX "NotificationActionToken_notificationId_idx" ON "NotificationActionToken"("notificationId");

-- CreateIndex
CREATE INDEX "NotificationActionToken_expiresAt_idx" ON "NotificationActionToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "InventoryRun" ADD CONSTRAINT "InventoryRun_provider_fkey" FOREIGN KEY ("provider") REFERENCES "InventorySource"("provider") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NasAccount" ADD CONSTRAINT "NasAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NasPasswordVault" ADD CONSTRAINT "NasPasswordVault_userId_fkey" FOREIGN KEY ("userId") REFERENCES "NasAccount"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NasPasswordWrap" ADD CONSTRAINT "NasPasswordWrap_userId_fkey" FOREIGN KEY ("userId") REFERENCES "NasPasswordVault"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NasPasswordWrap" ADD CONSTRAINT "NasPasswordWrap_passkeyId_fkey" FOREIGN KEY ("passkeyId") REFERENCES "PasskeyCredential"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasskeyCredential" ADD CONSTRAINT "PasskeyCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalIdentity" ADD CONSTRAINT "ExternalIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TotpCredential" ADD CONSTRAINT "TotpCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryCode" ADD CONSTRAINT "RecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MfaChallenge" ADD CONSTRAINT "MfaChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserInvite" ADD CONSTRAINT "UserInvite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasskeyChallenge" ADD CONSTRAINT "PasskeyChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_iconId_fkey" FOREIGN KEY ("iconId") REFERENCES "ApplicationIconObject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationSso" ADD CONSTRAINT "ApplicationSso_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRole" ADD CONSTRAINT "ApplicationRole_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRole" ADD CONSTRAINT "ApplicationRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationDirectoryRole" ADD CONSTRAINT "ApplicationDirectoryRole_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationDirectoryRole" ADD CONSTRAINT "ApplicationDirectoryRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationLink" ADD CONSTRAINT "ApplicationLink_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationLinkRole" ADD CONSTRAINT "ApplicationLinkRole_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "ApplicationLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationLinkRole" ADD CONSTRAINT "ApplicationLinkRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationPreference" ADD CONSTRAINT "ApplicationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationPreference" ADD CONSTRAINT "ApplicationPreference_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_appId_fkey" FOREIGN KEY ("appId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_ssoApplicationId_fkey" FOREIGN KEY ("ssoApplicationId") REFERENCES "Application"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppRouteRevision" ADD CONSTRAINT "AppRouteRevision_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppRouteRule" ADD CONSTRAINT "AppRouteRule_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewaySession" ADD CONSTRAINT "GatewaySession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewaySession" ADD CONSTRAINT "GatewaySession_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewaySession" ADD CONSTRAINT "GatewaySession_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessToken" ADD CONSTRAINT "AccessToken_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessToken" ADD CONSTRAINT "AccessToken_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppSubjectLink" ADD CONSTRAINT "AppSubjectLink_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppSubjectLink" ADD CONSTRAINT "AppSubjectLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessTokenRoute" ADD CONSTRAINT "AccessTokenRoute_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "AccessToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessTokenRoute" ADD CONSTRAINT "AccessTokenRoute_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayProbe" ADD CONSTRAINT "GatewayProbe_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayProbeResult" ADD CONSTRAINT "GatewayProbeResult_probeId_fkey" FOREIGN KEY ("probeId") REFERENCES "GatewayProbe"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationSettings" ADD CONSTRAINT "NotificationSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationActionToken" ADD CONSTRAINT "NotificationActionToken_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── Constraints Prisma cannot express ──────────────────────────────────────

ALTER TABLE "Application" ADD CONSTRAINT "Application_maintenance_check" CHECK (
    ("maintenanceReason" IS NULL AND "maintenanceAlternativeUrl" IS NULL)
    OR ("maintenanceReason" IS NOT NULL AND length(btrim("maintenanceReason")) > 0)
);
ALTER TABLE "PasskeyCredential" ADD CONSTRAINT "PasskeyCredential_nickname_not_blank"
    CHECK ("nickname" IS NULL OR length(btrim("nickname")) > 0);
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_scheme" CHECK ("upstreamScheme" IN ('http', 'https'));
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_port" CHECK ("upstreamPort" BETWEEN 1 AND 65535);
ALTER TABLE "GithubGrant" ADD CONSTRAINT "GithubGrant_state_check"
    CHECK ("state" IN ('applying', 'owned', 'revoking', 'review', 'revoked'));
CREATE UNIQUE INDEX "InventoryRun_one_active_source" ON "InventoryRun"("provider")
    WHERE "status" IN ('queued', 'running');

-- ── Built-in roles ─────────────────────────────────────────────────────────

INSERT INTO "Role" ("id", "key", "label") VALUES
  (gen_random_uuid(), 'admin', 'Administrator'),
  (gen_random_uuid(), 'member', 'Member')
ON CONFLICT ("key") DO NOTHING;

-- ── Gateway access generation ──────────────────────────────────────────────
-- One counter, bumped whenever anything the gateway's access state depends on changes, so the
-- gateway agent waits for a change instead of asking per request. The schema does not show
-- these triggers: keep them in step when a column below is renamed or added to the state.

INSERT INTO "GatewayAuthState" ("id", "generation") VALUES (1, 0);

CREATE FUNCTION "gateway_auth_bump"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "GatewayAuthState" SET "generation" = "generation" + 1 WHERE "id" = 1;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "gateway_auth_user" AFTER UPDATE OF "status", "username", "email", "displayName", "mfaRecoveryRequired" OR DELETE ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_user_role" AFTER INSERT OR UPDATE OR DELETE ON "UserRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_session" AFTER UPDATE OF "revokedAt", "expiresAt", "recoveryOnly" OR DELETE ON "Session"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_application" AFTER UPDATE OF "anyAccount" ON "Application"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_application_role" AFTER INSERT OR UPDATE OR DELETE ON "ApplicationRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_route" AFTER INSERT OR DELETE OR UPDATE OF "accessMode", "membersEnabled", "memberRolesOnly" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_gateway_session" AFTER INSERT OR UPDATE OR DELETE ON "GatewaySession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_token" AFTER INSERT OR DELETE OR UPDATE OF "revokedAt", "expiresAt", "rateLimit", "ownerId", "tokenHash", "scopes", "previousHash", "previousValidUntil" ON "AccessToken"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_token_route" AFTER INSERT OR UPDATE OR DELETE ON "AccessTokenRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_identity_key" AFTER INSERT OR UPDATE OR DELETE ON "GatewayIdentityKey"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
