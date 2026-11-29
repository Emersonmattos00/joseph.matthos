import { pgTable, varchar, timestamp, text, integer, index, uniqueIndex, uuid, jsonb, foreignKey, check, char, bigserial, boolean, unique, inet, date, pgView, pgEnum } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"

export const orderStatus = pgEnum("OrderStatus", ['PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED'])
export const productType = pgEnum("ProductType", ['RENTAL', 'SUBSCRIPTION'])
export const rentalStatus = pgEnum("RentalStatus", ['PENDING', 'ACTIVE', 'EXPIRED', 'CANCELLED'])
export const subscriptionStatus = pgEnum("SubscriptionStatus", ['PENDING', 'ACTIVE', 'PAUSED', 'CANCELLED', 'EXPIRED', 'PAST_DUE'])
export const trackStatus = pgEnum("TrackStatus", ['DRAFT', 'PUBLISHED', 'ARCHIVED'])
export const userRole = pgEnum("UserRole", ['CUSTOMER', 'ADMIN'])


export const prismaMigrations = pgTable("_prisma_migrations", {
	id: varchar({ length: 36 }).primaryKey().notNull(),
	checksum: varchar({ length: 64 }).notNull(),
	finishedAt: timestamp("finished_at", { withTimezone: true, mode: 'string' }),
	migrationName: varchar("migration_name", { length: 255 }).notNull(),
	logs: text(),
	rolledBackAt: timestamp("rolled_back_at", { withTimezone: true, mode: 'string' }),
	startedAt: timestamp("started_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	appliedStepsCount: integer("applied_steps_count").default(0).notNull(),
});

export const paymentEvents = pgTable("payment_events", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	provider: text().notNull(),
	externalEventId: text("external_event_id").notNull(),
	eventType: text("event_type").notNull(),
	payload: jsonb().notNull(),
	processedAt: timestamp("processed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("payment_events_created_at_idx").using("btree", table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("payment_events_provider_external_event_id_key").using("btree", table.provider.asc().nullsLast().op("text_ops"), table.externalEventId.asc().nullsLast().op("text_ops")),
]);

export const orders = pgTable("orders", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	status: orderStatus().default('PENDING').notNull(),
	totalCents: integer("total_cents").notNull(),
	currency: char({ length: 3 }).default('BRL').notNull(),
	externalPaymentId: text("external_payment_id"),
	idempotencyKey: text("idempotency_key"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	paidAt: timestamp("paid_at", { withTimezone: true, mode: 'string' }),
	preferenceId: text("preference_id"),
	preferenceInitPoint: text("preference_init_point"),
}, (table) => [
	uniqueIndex("orders_idempotency_key_key").using("btree", table.idempotencyKey.asc().nullsLast().op("text_ops")),
	index("orders_user_id_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "orders_user_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	check("orders_total_cents_nonnegative", sql`total_cents >= 0`),
	check("orders_valid_total", sql`total_cents >= 0`),
]);

export const playbackEvents = pgTable("playback_events", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	userId: uuid("user_id"),
	trackId: uuid("track_id").notNull(),
	source: text().notNull(),
	secondsPlayed: integer("seconds_played").default(0).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("playback_events_track_id_created_at_idx").using("btree", table.trackId.asc().nullsLast().op("timestamptz_ops"), table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.trackId],
			foreignColumns: [tracks.id],
			name: "playback_events_track_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "playback_events_user_id_fkey"
		}).onUpdate("cascade").onDelete("set null"),
]);

export const orderItems = pgTable("order_items", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	orderId: uuid("order_id").notNull(),
	productType: productType("product_type").notNull(),
	productId: uuid("product_id"),
	quantity: integer().default(1).notNull(),
	unitPriceCents: integer("unit_price_cents").notNull(),
}, (table) => [
	index("order_items_order_id_idx").using("btree", table.orderId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.orderId],
			foreignColumns: [orders.id],
			name: "order_items_order_id_fkey"
		}).onUpdate("cascade").onDelete("cascade"),
	check("order_items_quantity_positive", sql`quantity >= 1`),
	check("order_items_valid_quantity", sql`quantity > 0`),
	check("order_items_valid_price", sql`unit_price_cents >= 0`),
]);

export const tracks = pgTable("tracks", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	albumId: uuid("album_id"),
	artistId: uuid("artist_id").notNull(),
	title: text().notNull(),
	slug: text().notNull(),
	isrc: text(),
	upc: text(),
	genre: text(),
	mood: text(),
	durationSeconds: integer("duration_seconds"),
	status: trackStatus().default('DRAFT').notNull(),
	previewKey: text("preview_key"),
	streamKey: text("stream_key"),
	masterKey: text("master_key"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	trackNumber: integer("track_number"),
	fullPath: text("full_path"),
	previewPath: text("preview_path"),
	lyrics: jsonb().default([]),
	published: boolean().default(false),
	locked: boolean().default(false),
}, (table) => [
	index("tracks_album_id_idx").using("btree", table.albumId.asc().nullsLast().op("uuid_ops")),
	index("tracks_album_id_track_number_idx").using("btree", table.albumId.asc().nullsLast().op("int4_ops"), table.trackNumber.asc().nullsLast().op("int4_ops")),
	uniqueIndex("tracks_album_track_number_unique").using("btree", table.albumId.asc().nullsLast().op("uuid_ops"), table.trackNumber.asc().nullsLast().op("uuid_ops")).where(sql`((album_id IS NOT NULL) AND (track_number IS NOT NULL))`),
	index("tracks_artist_id_idx").using("btree", table.artistId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("tracks_slug_key").using("btree", table.slug.asc().nullsLast().op("text_ops")),
	index("tracks_status_idx").using("btree", table.status.asc().nullsLast().op("enum_ops")),
	foreignKey({
			columns: [table.albumId],
			foreignColumns: [albums.id],
			name: "tracks_album_id_fkey"
		}).onUpdate("cascade").onDelete("set null"),
	foreignKey({
			columns: [table.artistId],
			foreignColumns: [artists.id],
			name: "tracks_artist_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
]);

export const refreshTokens = pgTable("refresh_tokens", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	tokenHash: text("token_hash").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	revokedAt: timestamp("revoked_at", { withTimezone: true, mode: 'string' }),
	sessionId: uuid("session_id"),
	replacedAt: timestamp("replaced_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("idx_refresh_tokens_user_id").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	index("refresh_tokens_expires_at_idx").using("btree", table.expiresAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("refresh_tokens_token_hash_key").using("btree", table.tokenHash.asc().nullsLast().op("text_ops")),
	index("refresh_tokens_user_id_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	index("refresh_tokens_session_idx").using("btree", table.sessionId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "refresh_tokens_user_id_fkey"
		}).onUpdate("cascade").onDelete("cascade"),
]);

export const plans = pgTable("plans", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	name: text().notNull(),
	priceCents: integer("price_cents").notNull(),
	currency: char({ length: 3 }).default('BRL').notNull(),
	intervalUnit: text("interval_unit").notNull(),
	intervalCount: integer("interval_count").default(1).notNull(),
	active: boolean().default(true).notNull(),
	externalPlanId: text("external_plan_id"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	uniqueIndex("plans_name_key").using("btree", table.name.asc().nullsLast().op("text_ops")),
	check("plans_valid_price", sql`price_cents >= 0`),
]);

export const socialLinks = pgTable("social_links", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	platform: text().notNull(),
	label: text().notNull(),
	url: text().notNull(),
	sortOrder: integer("sort_order").default(0).notNull(),
	active: boolean().default(true).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	uniqueIndex("social_links_platform_key").using("btree", table.platform.asc().nullsLast().op("text_ops")),
]);

export const emailVerificationTokens = pgTable("email_verification_tokens", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	tokenHash: text("token_hash").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	usedAt: timestamp("used_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("email_verification_tokens_expires_at_idx").using("btree", table.expiresAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("email_verification_tokens_token_hash_key").using("btree", table.tokenHash.asc().nullsLast().op("text_ops")),
	index("email_verification_tokens_user_id_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "email_verification_tokens_user_id_fkey"
		}).onUpdate("cascade").onDelete("cascade"),
]);

export const paymentsEvents = pgTable("payments_events", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	provider: text().default('mercadopago').notNull(),
	providerEvent: text("provider_event").notNull(),
	eventType: text("event_type").notNull(),
	externalId: text("external_id"),
	payload: jsonb().notNull(),
	processingAt: timestamp("processing_at", { withTimezone: true, mode: 'string' }),
	processedAt: timestamp("processed_at", { withTimezone: true, mode: 'string' }),
	failureReason: text("failure_reason"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_events_created").using("btree", table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	index("idx_events_external").using("btree", table.externalId.asc().nullsLast().op("text_ops")),
	index("idx_events_unprocessed").using("btree", table.createdAt.asc().nullsLast().op("timestamptz_ops")).where(sql`(processed_at IS NULL)`),
	unique("payments_events_provider_provider_event_key").on(table.provider, table.providerEvent),
	unique("payments_events_provider_event_unique").on(table.provider, table.providerEvent),
]);

export const passwordResetTokens = pgTable("password_reset_tokens", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	tokenHash: text("token_hash").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	usedAt: timestamp("used_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("password_reset_tokens_expires_at_idx").using("btree", table.expiresAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("password_reset_tokens_token_hash_key").using("btree", table.tokenHash.asc().nullsLast().op("text_ops")),
	index("password_reset_tokens_user_id_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "password_reset_tokens_user_id_fkey"
		}).onUpdate("cascade").onDelete("cascade"),
]);

export const authAuditLog = pgTable("auth_audit_log", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	event: text().notNull(),
	emailHash: text("email_hash"),
	userId: uuid("user_id"),
	ip: inet(),
	userAgent: text("user_agent"),
	success: boolean().notNull(),
	reason: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_auth_audit_created").using("btree", table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	index("idx_auth_audit_email_hash").using("btree", table.emailHash.asc().nullsLast().op("text_ops")),
	index("idx_auth_audit_event").using("btree", table.event.asc().nullsLast().op("text_ops"), table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
	index("idx_auth_audit_ip").using("btree", table.ip.asc().nullsLast().op("inet_ops")),
]);

export const siteContent = pgTable("site_content", {
	key: text().primaryKey().notNull(),
	data: jsonb().default({}).notNull(),
	version: integer().default(0).notNull(),
	updatedBy: uuid("updated_by"),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
});

export const siteContentHistory = pgTable("site_content_history", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	key: text().notNull(),
	data: jsonb().notNull(),
	version: integer().notNull(),
	createdBy: uuid("created_by"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_content_history_key").using("btree", table.key.asc().nullsLast().op("text_ops"), table.createdAt.desc().nullsFirst().op("text_ops")),
]);

export const adminAudit = pgTable("admin_audit", {
	id: bigserial({ mode: "bigint" }).primaryKey().notNull(),
	actor: text(),
	action: text().notNull(),
	target: text(),
	metadata: jsonb(),
	ip: inet(),
	userAgent: text("user_agent"),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_admin_audit_action").using("btree", table.action.asc().nullsLast().op("text_ops")),
	index("idx_admin_audit_created").using("btree", table.createdAt.desc().nullsFirst().op("timestamptz_ops")),
]);

export const albums = pgTable("albums", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	title: text().notNull(),
	slug: text().notNull(),
	releaseDate: date("release_date"),
	artistId: uuid("artist_id").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	coverUrl: text("cover_url"),
	sortOrder: integer("sort_order").default(0).notNull(),
	upc: text(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`),
	artist: text(),
	year: integer(),
	type: text().default('album'),
	description: text(),
	published: boolean().default(false),
	coverInitials: text("cover_initials"),
	orderIndex: integer("order_index").default(0),
}, (table) => [
	index("albums_artist_id_idx").using("btree", table.artistId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("albums_slug_key").using("btree", table.slug.asc().nullsLast().op("text_ops")),
	index("albums_sort_order_idx").using("btree", table.sortOrder.asc().nullsLast().op("int4_ops")),
	foreignKey({
			columns: [table.artistId],
			foreignColumns: [artists.id],
			name: "albums_artist_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
]);

export const artists = pgTable("artists", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	name: text().notNull(),
	bio: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	imageUrl: text("image_url"),
	slug: text(),
}, (table) => [
	uniqueIndex("artists_name_key").using("btree", table.name.asc().nullsLast().op("text_ops")),
	uniqueIndex("artists_slug_key").using("btree", table.slug.asc().nullsLast().op("text_ops")),
]);

export const newsletterSubscribers = pgTable("newsletter_subscribers", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	email: text().notNull(),
	name: text(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	uniqueIndex("newsletter_subscribers_email_key").using("btree", table.email.asc().nullsLast().op("text_ops")),
]);

export const subscriptions = pgTable("subscriptions", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	userId: uuid("user_id").notNull(),
	planId: uuid("plan_id").notNull(),
	orderId: uuid("order_id"),
	externalSubscriptionId: text("external_subscription_id"),
	status: subscriptionStatus().default('PENDING').notNull(),
	currentPeriodStart: timestamp("current_period_start", { withTimezone: true, mode: 'string' }),
	currentPeriodEnd: timestamp("current_period_end", { withTimezone: true, mode: 'string' }),
	cancelAtPeriodEnd: boolean("cancel_at_period_end").default(false).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	initPoint: text("init_point"),
	payerEmail: text("payer_email"),
}, (table) => [
	index("idx_subscriptions_status").using("btree", table.status.asc().nullsLast().op("enum_ops")),
	index("idx_subscriptions_user").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	index("idx_subscriptions_user_status").using("btree", table.userId.asc().nullsLast().op("enum_ops"), table.status.asc().nullsLast().op("enum_ops")),
	uniqueIndex("subscriptions_external_subscription_id_key").using("btree", table.externalSubscriptionId.asc().nullsLast().op("text_ops")),
	index("subscriptions_user_id_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.planId],
			foreignColumns: [plans.id],
			name: "subscriptions_plan_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "subscriptions_user_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
]);

export const users = pgTable("users", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	email: unknown("email").notNull(),
	passwordHash: text("password_hash"),
	name: text().notNull(),
	role: userRole().default('CUSTOMER').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	emailVerified: timestamp("email_verified", { withTimezone: true, mode: 'string' }),
	sessionVersion: integer("session_version").default(0).notNull(),
}, (table) => [
	uniqueIndex("users_email_key").using("btree", table.email.asc().nullsLast().op("citext_ops")),
]);

export const rentalProducts = pgTable("rental_products", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	trackId: uuid("track_id"),
	albumId: uuid("album_id"),
	name: text().notNull(),
	durationHours: integer("duration_hours").notNull(),
	priceCents: integer("price_cents").notNull(),
	currency: char({ length: 3 }).default('BRL').notNull(),
	active: boolean().default(true).notNull(),
	sortOrder: integer("sort_order").default(0).notNull(),
}, (table) => [
	index("rental_products_album_id_idx").using("btree", table.albumId.asc().nullsLast().op("uuid_ops")),
	index("rental_products_track_id_idx").using("btree", table.trackId.asc().nullsLast().op("uuid_ops")),
	foreignKey({
			columns: [table.trackId],
			foreignColumns: [tracks.id],
			name: "rental_products_track_id_fkey"
		}).onUpdate("cascade").onDelete("cascade"),
	foreignKey({
			columns: [table.albumId],
			foreignColumns: [albums.id],
			name: "rental_products_album_id_fkey"
		}).onUpdate("cascade").onDelete("cascade"),
	check("rental_products_exactly_one_target", sql`((track_id IS NOT NULL) AND (album_id IS NULL)) OR ((track_id IS NULL) AND (album_id IS NOT NULL))`),
	check("rental_products_price_non_negative", sql`price_cents >= 0`),
	check("rental_products_one_destination", sql`((track_id IS NOT NULL) AND (album_id IS NULL)) OR ((track_id IS NULL) AND (album_id IS NOT NULL))`),
	check("rental_products_exactly_one_product", sql`((track_id IS NOT NULL) AND (album_id IS NULL)) OR ((track_id IS NULL) AND (album_id IS NOT NULL))`),
	check("rental_products_valid_price_duration", sql`(price_cents >= 0) AND (duration_hours > 0)`),
]);

export const rentals = pgTable("rentals", {
	id: uuid().defaultRandom().primaryKey().notNull(),
	rentalCode: text("rental_code").notNull(),
	userId: uuid("user_id").notNull(),
	trackId: uuid("track_id"),
	albumId: uuid("album_id"),
	orderId: uuid("order_id"),
	status: rentalStatus().default('PENDING').notNull(),
	startsAt: timestamp("starts_at", { withTimezone: true, mode: 'string' }).notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("idx_rentals_user_track").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.trackId.asc().nullsLast().op("uuid_ops")),
	index("rentals_album_id_idx").using("btree", table.albumId.asc().nullsLast().op("uuid_ops")),
	uniqueIndex("rentals_rental_code_key").using("btree", table.rentalCode.asc().nullsLast().op("text_ops")),
	index("rentals_track_id_idx").using("btree", table.trackId.asc().nullsLast().op("uuid_ops")),
	index("rentals_user_id_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops")),
	index("rentals_user_status_expiration_idx").using("btree", table.userId.asc().nullsLast().op("uuid_ops"), table.status.asc().nullsLast().op("timestamptz_ops"), table.expiresAt.asc().nullsLast().op("timestamptz_ops")),
	foreignKey({
			columns: [table.trackId],
			foreignColumns: [tracks.id],
			name: "rentals_track_id_fkey"
		}).onUpdate("cascade").onDelete("set null"),
	foreignKey({
			columns: [table.albumId],
			foreignColumns: [albums.id],
			name: "rentals_album_id_fkey"
		}).onUpdate("cascade").onDelete("set null"),
	foreignKey({
			columns: [table.orderId],
			foreignColumns: [orders.id],
			name: "rentals_order_id_fkey"
		}).onUpdate("cascade").onDelete("set null"),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [users.id],
			name: "rentals_user_id_fkey"
		}).onUpdate("cascade").onDelete("restrict"),
	check("rentals_valid_period", sql`expires_at > starts_at`),
	check("rentals_exactly_one_target", sql`((track_id IS NOT NULL) AND (album_id IS NULL)) OR ((track_id IS NULL) AND (album_id IS NOT NULL))`),
]);

export const uploadIntents = pgTable("upload_intents", {
	id: text().primaryKey().notNull(),
	adminUser: text("admin_user").notNull(),
	kind: text().notNull(),
	bucket: text().notNull(),
	path: text().notNull(),
	contentType: text("content_type").notNull(),
	sizeLimit: integer("size_limit").notNull(),
	expiresAt: timestamp("expires_at", { withTimezone: true, mode: 'string' }).notNull(),
	consumedAt: timestamp("consumed_at", { withTimezone: true, mode: 'string' }),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("upload_intents_expires_idx").using("btree", table.expiresAt.asc().nullsLast().op("timestamptz_ops")),
	uniqueIndex("upload_intents_path_idx").using("btree", table.path.asc().nullsLast().op("text_ops")),
]);
export const effectivePlan = pgView("effective_plan", {	userId: uuid("user_id"),
	plan: text(),
}).as(sql`SELECT id AS user_id, CASE WHEN (EXISTS ( SELECT 1 FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.user_id = u.id AND s.status = 'ACTIVE'::"SubscriptionStatus" AND s.current_period_end > now())) THEN COALESCE(( SELECT p.name FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.user_id = u.id AND s.status = 'ACTIVE'::"SubscriptionStatus" AND s.current_period_end > now() ORDER BY s.current_period_end DESC LIMIT 1), 'premium'::text) ELSE 'free'::text END AS plan FROM users u`);
