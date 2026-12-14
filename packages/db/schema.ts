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

/** The build editor's active build and baseline as share codes, one row per user, so every computer opens the same build. */
export const buildDrafts = sqliteTable('build_drafts', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	draft: text().notNull(),
	updatedAt: integer('updated_at').notNull()
})

export const catalogIndex = sqliteTable(
	'catalog_index',
	{
		revision: text().notNull(),
		kind: text().notNull(),
		id: text().notNull(),
		name: text().notNull(),
		entry: text().notNull()
	},
	table => [
		uniqueIndex('catalog_revision_kind_id').on(table.revision, table.kind, table.id),
		index('catalog_revision_name').on(table.revision, table.name)
	]
)
