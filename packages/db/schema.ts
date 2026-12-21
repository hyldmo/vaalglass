import { customType, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const authDate = customType<{ data: string }>({ dataType: () => 'date' })

export const user = sqliteTable(
	'user',
	{
		id: text().primaryKey(),
		name: text().notNull(),
		email: text().notNull().unique(),
		emailVerified: integer().notNull(),
		image: text(),
		createdAt: authDate().notNull(),
		updatedAt: authDate().notNull(),
		steamId: text().unique(),
		username: text()
	},
	table => [uniqueIndex('user_username_uniq').on(table.username)]
)

export const session = sqliteTable(
	'session',
	{
		id: text().primaryKey(),
		expiresAt: authDate().notNull(),
		token: text().notNull().unique(),
		createdAt: authDate().notNull(),
		updatedAt: authDate().notNull(),
		ipAddress: text(),
		userAgent: text(),
		userId: text()
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' })
	},
	table => [index('session_userId_idx').on(table.userId)]
)

export const account = sqliteTable(
	'account',
	{
		id: text().primaryKey(),
		accountId: text().notNull(),
		providerId: text().notNull(),
		userId: text()
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		accessToken: text(),
		refreshToken: text(),
		idToken: text(),
		accessTokenExpiresAt: authDate(),
		refreshTokenExpiresAt: authDate(),
		scope: text(),
		password: text(),
		createdAt: authDate().notNull(),
		updatedAt: authDate().notNull()
	},
	table => [
		index('account_userId_idx').on(table.userId),
		uniqueIndex('account_provider_subject_uniq').on(table.providerId, table.accountId)
	]
)

export const verification = sqliteTable(
	'verification',
	{
		id: text().primaryKey(),
		identifier: text().notNull(),
		value: text().notNull(),
		expiresAt: authDate().notNull(),
		createdAt: authDate().notNull(),
		updatedAt: authDate().notNull()
	},
	table => [index('verification_identifier_idx').on(table.identifier)]
)

/** Pending sign-ins from the Vaalglass Helper (Better Auth device authorization). */
export const deviceCode = sqliteTable('deviceCode', {
	id: text().primaryKey(),
	deviceCode: text().notNull().unique(),
	userCode: text().notNull().unique(),
	userId: text().references(() => user.id, { onDelete: 'cascade' }),
	expiresAt: authDate().notNull(),
	status: text().notNull(),
	lastPolledAt: authDate(),
	pollingInterval: integer(),
	clientId: text(),
	scope: text()
})

export const rateLimit = sqliteTable('rateLimit', {
	id: text().primaryKey(),
	key: text().notNull().unique(),
	count: integer().notNull(),
	lastRequest: integer().notNull()
})

export const savedFilters = sqliteTable(
	'saved_filters',
	{
		id: text().primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: text().notNull(),
		text: text().notNull(),
		createdAt: integer('created_at').notNull()
	},
	table => [index('saved_filters_owner_date_idx').on(table.userId, table.createdAt)]
)

export const savedBuilds = sqliteTable(
	'saved_builds',
	{
		id: text().primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: text().notNull(),
		updatedAt: integer('updated_at').notNull()
	},
	table => [index('saved_builds_owner_date_idx').on(table.userId, table.updatedAt)]
)

/** A build's share code, split into parts that each fit in a D1 value. */
export const savedBuildParts = sqliteTable(
	'saved_build_parts',
	{
		buildId: text('build_id')
			.notNull()
			.references(() => savedBuilds.id, { onDelete: 'cascade' }),
		part: integer().notNull(),
		code: text().notNull()
	},
	table => [primaryKey({ columns: [table.buildId, table.part] })]
)

/** Gear plans as JSON (workers/src/plan.ts), optionally linked to a saved build. `updated_at` is the version. */
export const buildPlans = sqliteTable(
	'build_plans',
	{
		id: text().primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		buildId: text('build_id').references(() => savedBuilds.id, { onDelete: 'set null' }),
		name: text().notNull(),
		plan: text().notNull(),
		updatedAt: integer('updated_at').notNull()
	},
	table => [index('build_plans_owner_date_idx').on(table.userId, table.updatedAt)]
)

/**
 * The latest trade price each player's helper found for a runeshape reward, in exalted orbs per unit.
 * Null means the search found no priced listings. Helpers share these, so most rewards need no trade search.
 */
export const tradeQuotes = sqliteTable(
	'trade_quotes',
	{
		league: text().notNull(),
		name: text().notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		value: real(),
		observedAt: integer('observed_at').notNull()
	},
	table => [primaryKey({ columns: [table.league, table.name, table.userId] })]
)

/** The latest redacted game state the Vaalglass Helper sent, one row per user. */
export const gameStates = sqliteTable('game_states', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	state: text().notNull(),
	updatedAt: integer('updated_at').notNull()
})

/** The latest F7 price check the Vaalglass Helper sent, one row per user, so the Price page shows it. It holds the parsed
 * item and StashSage's listings, never the copied item text. */
export const itemChecks = sqliteTable('item_checks', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	check: text().notNull(),
	updatedAt: integer('updated_at').notNull()
})

/**
 * StashSage answers for one hour, shared by every player who checks the same item text in the same league. A row
 * without a result is a claim: one check is asking StashSage, and duplicate checks wait for its answer.
 */
export const priceCache = sqliteTable(
	'price_cache',
	{
		league: text().notNull(),
		hash: text().notNull(),
		result: text(),
		claim: text(),
		expiresAt: integer('expires_at').notNull()
	},
	table => [primaryKey({ columns: [table.league, table.hash] })]
)

/** One row per StashSage prediction, so every Worker instance shares its per-key limit. A 429 sets `until`. */
export const priceCalls = sqliteTable('price_calls', {
	claim: text().primaryKey(),
	at: integer().notNull(),
	until: integer().notNull()
})

/** The build editor's active build and baseline as share codes, one row per user, so every computer opens the same build. */
export const buildDrafts = sqliteTable('build_drafts', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	draft: text().notNull(),
	updatedAt: integer('updated_at').notNull()
})

/** One row per catalog record and revision. The status page counts them, and R2 holds the records themselves. */
export const catalogIndex = sqliteTable(
	'catalog_index',
	{
		revision: text().notNull(),
		kind: text().notNull(),
		id: text().notNull()
	},
	table => [uniqueIndex('catalog_revision_kind_id').on(table.revision, table.kind, table.id)]
)

// Better Auth OAuth provider and signing keys.
export const jwks = sqliteTable('jwks', {
	id: text().primaryKey(),
	publicKey: text().notNull(),
	privateKey: text().notNull(),
	createdAt: authDate().notNull(),
	expiresAt: authDate(),
	alg: text(),
	crv: text()
})

export const oauthClient = sqliteTable(
	'oauthClient',
	{
		id: text().primaryKey(),
		clientId: text().notNull().unique(),
		clientSecret: text(),
		clientDiscoveryId: text(),
		disabled: integer({ mode: 'boolean' }).default(false),
		skipConsent: integer({ mode: 'boolean' }),
		enableEndSession: integer({ mode: 'boolean' }),
		subjectType: text(),
		scopes: text(),
		clientCredentialsScopes: text(),
		userId: text().references(() => user.id, { onDelete: 'cascade' }),
		createdAt: authDate(),
		updatedAt: authDate(),
		name: text(),
		uri: text(),
		icon: text(),
		contacts: text(),
		tos: text(),
		policy: text(),
		softwareId: text(),
		softwareVersion: text(),
		softwareStatement: text(),
		redirectUris: text().notNull(),
		postLogoutRedirectUris: text(),
		backchannelLogoutUri: text(),
		backchannelLogoutSessionRequired: integer({ mode: 'boolean' }),
		tokenEndpointAuthMethod: text(),
		applicationType: text(),
		jwks: text(),
		jwksUri: text(),
		grantTypes: text(),
		responseTypes: text(),
		requirePKCE: integer({ mode: 'boolean' }),
		dpopBoundAccessTokens: integer({ mode: 'boolean' }).default(false),
		referenceId: text(),
		metadata: text()
	},
	table => [index('oauthClient_userId_idx').on(table.userId)]
)

export const oauthResource = sqliteTable('oauthResource', {
	id: text().primaryKey(),
	identifier: text().notNull().unique(),
	name: text().notNull(),
	accessTokenTtl: integer(),
	refreshTokenTtl: integer(),
	signingAlgorithm: text(),
	signingKeyId: text(),
	allowedScopes: text(),
	customClaims: text(),
	dpopBoundAccessTokensRequired: integer({ mode: 'boolean' }).default(false),
	disabled: integer({ mode: 'boolean' }).default(false),
	createdAt: authDate(),
	updatedAt: authDate(),
	policyVersion: integer().default(1),
	metadata: text()
})

export const oauthClientResource = sqliteTable(
	'oauthClientResource',
	{
		id: text().primaryKey(),
		clientId: text()
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: 'cascade' }),
		resourceId: text()
			.notNull()
			.references(() => oauthResource.identifier, { onDelete: 'cascade' }),
		metadata: text(),
		createdAt: authDate()
	},
	table => [
		index('oauthClientResource_clientId_idx').on(table.clientId),
		index('oauthClientResource_resourceId_idx').on(table.resourceId),
		uniqueIndex('oauthClientResource_clientId_resourceId_uidx').on(table.clientId, table.resourceId)
	]
)

export const oauthRefreshToken = sqliteTable(
	'oauthRefreshToken',
	{
		id: text().primaryKey(),
		token: text().notNull().unique(),
		clientId: text()
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: 'cascade' }),
		sessionId: text().references(() => session.id, { onDelete: 'set null' }),
		userId: text()
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		referenceId: text(),
		authorizationCodeId: text(),
		resources: text(),
		requestedUserInfoClaims: text(),
		expiresAt: authDate().notNull(),
		createdAt: authDate().notNull(),
		revoked: authDate(),
		rotatedAt: authDate(),
		rotationReplayResponse: text(),
		rotationReplayExpiresAt: authDate(),
		authTime: authDate(),
		confirmation: text(),
		scopes: text().notNull()
	},
	table => [
		index('oauthRefreshToken_clientId_idx').on(table.clientId),
		index('oauthRefreshToken_sessionId_idx').on(table.sessionId),
		index('oauthRefreshToken_userId_idx').on(table.userId),
		index('oauthRefreshToken_authorizationCodeId_idx').on(table.authorizationCodeId)
	]
)

export const oauthAccessToken = sqliteTable(
	'oauthAccessToken',
	{
		id: text().primaryKey(),
		token: text().notNull().unique(),
		clientId: text()
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: 'cascade' }),
		sessionId: text().references(() => session.id, { onDelete: 'set null' }),
		userId: text().references(() => user.id, { onDelete: 'cascade' }),
		referenceId: text(),
		authorizationCodeId: text(),
		resources: text(),
		requestedUserInfoClaims: text(),
		refreshId: text().references(() => oauthRefreshToken.id, { onDelete: 'cascade' }),
		expiresAt: authDate().notNull(),
		createdAt: authDate().notNull(),
		revoked: authDate(),
		confirmation: text(),
		scopes: text().notNull()
	},
	table => [
		index('oauthAccessToken_clientId_idx').on(table.clientId),
		index('oauthAccessToken_sessionId_idx').on(table.sessionId),
		index('oauthAccessToken_userId_idx').on(table.userId),
		index('oauthAccessToken_authorizationCodeId_idx').on(table.authorizationCodeId),
		index('oauthAccessToken_refreshId_idx').on(table.refreshId)
	]
)

export const oauthConsent = sqliteTable(
	'oauthConsent',
	{
		id: text().primaryKey(),
		clientId: text()
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: 'cascade' }),
		userId: text().references(() => user.id, { onDelete: 'cascade' }),
		referenceId: text(),
		resources: text(),
		requestedUserInfoClaims: text(),
		scopes: text().notNull(),
		createdAt: authDate().notNull(),
		updatedAt: authDate().notNull()
	},
	table => [index('oauthConsent_clientId_idx').on(table.clientId), index('oauthConsent_userId_idx').on(table.userId)]
)

export const oauthClientAssertion = sqliteTable('oauthClientAssertion', {
	id: text().primaryKey(),
	expiresAt: authDate().notNull()
})
