// src/schema.js — RESTAURADO (v2, auditoria 29/11/2026, zip 4)
// A versão enviada havia sido substituída pela saída de `drizzle-kit pull`
// (ESM/TS): continha `email: unknown("email")` — helper inexistente para o
// `citext` do banco — e quebrava TODA a pasta api/ ao carregar:
//   ReferenceError: unknown is not defined  (src/schema.js:380)
//   → stack de produção: "at Object.<anonymous> (/var/task/src...)"
// Esta versão volta ao CommonJS (require/module.exports), mantém TODAS as
// colunas que o código usa (session_version, session_id, replaced_at,
// order_id, processing_at…) e incorpora o drift real do produção
// (upload_intents.bucket nullable + índice único em path — migração 0010).
// NOTA: users.email no produção é CITEXT; drizzle `text()` opera sobre
// citext normalmente (SELECT/INSERT) — NÃO rodar `drizzle-kit push`.
'use strict';

const {
  pgTable, text, uuid, timestamp, integer, boolean, jsonb, pgEnum,
  date, char, bigserial, index, uniqueIndex, check
} = require('drizzle-orm/pg-core');
const { sql } = require('drizzle-orm');

// ─── Enums ──────────────────────────────────────────
const orderStatus = pgEnum('OrderStatus', ['PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED']);
const productType = pgEnum('ProductType', ['RENTAL', 'SUBSCRIPTION']);
const rentalStatus = pgEnum('RentalStatus', ['PENDING', 'ACTIVE', 'EXPIRED', 'CANCELLED']);
const subscriptionStatus = pgEnum('SubscriptionStatus', ['PENDING', 'ACTIVE', 'PAUSED', 'CANCELLED', 'EXPIRED', 'PAST_DUE']);
const trackStatus = pgEnum('TrackStatus', ['DRAFT', 'PUBLISHED', 'ARCHIVED']);
const userRole = pgEnum('UserRole', ['CUSTOMER', 'ADMIN']);

// ─── _prisma_migrations ─────────────────────────────
const prismaMigrations = pgTable('_prisma_migrations', {
  id: text().primaryKey(),
  checksum: text().notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'string' }),
  migrationName: text('migration_name').notNull(),
  logs: text(),
  rolledBackAt: timestamp('rolled_back_at', { withTimezone: true, mode: 'string' }),
  startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
  appliedStepsCount: integer('applied_steps_count').notNull()
});

// ─── Users ──────────────────────────────────────────
const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull(),
  passwordHash: text('password_hash'),
  name: text().notNull(),
  role: userRole().default('CUSTOMER').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  emailVerified: timestamp('email_verified', { withTimezone: true, mode: 'string' }),
  sessionVersion: integer('session_version').default(0).notNull()
}, (t) => [uniqueIndex('users_email_key').on(t.email)]);

// ─── Artists ──────────────────────────────────────────
const artists = pgTable('artists', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  bio: text(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
  imageUrl: text('image_url'),
  slug: text()
}, (t) => [
  uniqueIndex('artists_name_key').on(t.name),
  uniqueIndex('artists_slug_key').on(t.slug)
]);

// ─── Albums ──────────────────────────────────────────
const albums = pgTable('albums', {
  id: uuid().primaryKey().defaultRandom(),
  title: text().notNull(),
  slug: text().notNull(),
  releaseDate: date('release_date'),
  artistId: uuid('artist_id').notNull().references(() => artists.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
  coverUrl: text('cover_url'),
  sortOrder: integer('sort_order').default(0).notNull(),
  upc: text(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow(),
  artist: text(),
  year: integer(),
  type: text().default('album'),
  description: text(),
  published: boolean().default(false),
  coverInitials: text('cover_initials'),
  orderIndex: integer('order_index').default(0)
}, (t) => [
  index('albums_artist_id_idx').on(t.artistId),
  uniqueIndex('albums_slug_key').on(t.slug),
  index('albums_sort_order_idx').on(t.sortOrder)
]);

// ─── Tracks ──────────────────────────────────────────
const tracks = pgTable('tracks', {
  id: uuid().primaryKey().defaultRandom(),
  albumId: uuid('album_id').references(() => albums.id, { onDelete: 'set null' }),
  artistId: uuid('artist_id').notNull().references(() => artists.id, { onDelete: 'restrict' }),
  title: text().notNull(),
  slug: text().notNull(),
  isrc: text(),
  upc: text(),
  genre: text(),
  mood: text(),
  durationSeconds: integer('duration_seconds'),
  status: trackStatus().default('DRAFT').notNull(),
  previewKey: text('preview_key'),
  streamKey: text('stream_key'),
  masterKey: text('master_key'),
  lyrics: jsonb().default([]),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  trackNumber: integer('track_number'),
  fullPath: text('full_path'),
  previewPath: text('preview_path'),
  published: boolean().default(false),
  locked: boolean().default(false)
}, (t) => [
  index('tracks_album_id_idx').on(t.albumId),
  index('tracks_album_id_track_number_idx').on(t.albumId, t.trackNumber),
  index('tracks_artist_id_idx').on(t.artistId),
  uniqueIndex('tracks_slug_key').on(t.albumId, t.slug),
  index('tracks_status_idx').on(t.status)
]);

// ─── Plans ──────────────────────────────────────────
const plans = pgTable('plans', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  priceCents: integer('price_cents').notNull(),
  currency: char({ length: 3 }).default('BRL').notNull(),
  intervalUnit: text('interval_unit').notNull(),
  intervalCount: integer('interval_count').default(1).notNull(),
  active: boolean().default(true).notNull(),
  externalPlanId: text('external_plan_id'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => [uniqueIndex('plans_name_key').on(t.name)]);

// ─── Subscriptions ──────────────────────────────────
const subscriptions = pgTable('subscriptions', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  planId: uuid('plan_id').notNull().references(() => plans.id, { onDelete: 'restrict' }),
  orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
  externalSubscriptionId: text('external_subscription_id'),
  status: subscriptionStatus().default('PENDING').notNull(),
  currentPeriodStart: timestamp('current_period_start', { withTimezone: true, mode: 'string' }),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true, mode: 'string' }),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  initPoint: text('init_point'),
  payerEmail: text('payer_email')
}, (t) => [
  index('idx_subscriptions_status').on(t.status),
  index('idx_subscriptions_user').on(t.userId),
  index('idx_subscriptions_user_status').on(t.userId, t.status),
  uniqueIndex('subscriptions_order_id_key').on(t.orderId),
  uniqueIndex('subscriptions_external_subscription_id_key').on(t.externalSubscriptionId)
]);

// ─── Rentals ──────────────────────────────────────────
const rentals = pgTable('rentals', {
  id: uuid().primaryKey().defaultRandom(),
  rentalCode: text('rental_code').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  trackId: uuid('track_id').references(() => tracks.id, { onDelete: 'set null' }),
  albumId: uuid('album_id').references(() => albums.id, { onDelete: 'set null' }),
  orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
  status: rentalStatus().default('PENDING').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true, mode: 'string' }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => [
  index('idx_rentals_user_track').on(t.userId, t.trackId),
  index('rentals_album_id_idx').on(t.albumId),
  uniqueIndex('rentals_order_id_key').on(t.orderId),
  uniqueIndex('rentals_rental_code_key').on(t.rentalCode),
  index('rentals_track_id_idx').on(t.trackId),
  index('rentals_user_id_idx').on(t.userId)
]);

// ─── Rental Products ──────────────────────────────────
const rentalProducts = pgTable('rental_products', {
  id: uuid().primaryKey().defaultRandom(),
  trackId: uuid('track_id').references(() => tracks.id, { onDelete: 'cascade' }),
  albumId: uuid('album_id').references(() => albums.id, { onDelete: 'cascade' }),
  name: text().notNull(),
  durationHours: integer('duration_hours').notNull(),
  priceCents: integer('price_cents').notNull(),
  currency: char({ length: 3 }).default('BRL').notNull(),
  active: boolean().default(true).notNull(),
  sortOrder: integer('sort_order').default(0).notNull()
}, (t) => [
  index('rental_products_album_id_idx').on(t.albumId),
  index('rental_products_track_id_idx').on(t.trackId),
  check(
    'rental_products_exactly_one_target',
    sql`(${t.trackId} IS NOT NULL AND ${t.albumId} IS NULL) OR (${t.trackId} IS NULL AND ${t.albumId} IS NOT NULL)`
  ),
  check('rental_products_duration_positive', sql`${t.durationHours} > 0`),
  check('rental_products_price_nonnegative', sql`${t.priceCents} >= 0`)
]);

// ─── Site Content ──────────────────────────────────
const siteContent = pgTable('site_content', {
  key: text().primaryKey().notNull(),
  data: jsonb().default({}).notNull(),
  version: integer().default(0).notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
});

const siteContentHistory = pgTable('site_content_history', {
  id: bigserial({ mode: 'bigint' }).primaryKey().notNull(),
  key: text().notNull(),
  data: jsonb().notNull(),
  version: integer().notNull(),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
}, (t) => [index('idx_content_history_key').on(t.key, t.createdAt)]);

// ─── Audit ──────────────────────────────────────────
const adminAudit = pgTable('admin_audit', {
  id: bigserial({ mode: 'bigint' }).primaryKey().notNull(),
  actor: text(),
  action: text().notNull(),
  target: text(),
  metadata: jsonb(),
  ip: text(),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
});

const authAuditLog = pgTable('auth_audit_log', {
  id: bigserial({ mode: 'bigint' }).primaryKey().notNull(),
  event: text().notNull(),
  emailHash: text('email_hash'),
  userId: uuid('user_id'),
  ip: text(),
  userAgent: text('user_agent'),
  success: boolean().notNull(),
  reason: text(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
});

// ─── Payments Events ──────────────────────────────
const paymentsEvents = pgTable('payments_events', {
  id: bigserial({ mode: 'bigint' }).primaryKey().notNull(),
  provider: text().default('mercadopago').notNull(),
  providerEvent: text('provider_event').notNull(),
  eventType: text('event_type').notNull(),
  externalId: text('external_id'),
  payload: jsonb().notNull(),
  processingAt: timestamp('processing_at', { withTimezone: true, mode: 'string' }),
  processedAt: timestamp('processed_at', { withTimezone: true, mode: 'string' }),
  failureReason: text('failure_reason'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
}, (t) => [
  uniqueIndex('payments_events_provider_event_key').on(t.provider, t.providerEvent),
  index('payments_events_event_type_idx').on(t.eventType),
  index('payments_events_processed_at_idx').on(t.processedAt)
]);

const paymentEventsLegacy = pgTable('payment_events', {
  id: bigserial({ mode: 'bigint' }).primaryKey().notNull(),
  provider: text().default('mercadopago').notNull(),
  providerEvent: text('provider_event').notNull(),
  eventType: text('event_type').notNull(),
  externalId: text('external_id'),
  payload: jsonb().notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true, mode: 'string' }),
  failureReason: text('failure_reason'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
});

// ─── Upload Intents ──────────────────────────────
// 0010: bucket alvo da intenção. O banco de produção tem bucket text
// NOT NULL (revelado pelo drizzle-kit pull), mas api/admin.js:456 insere
// a intenção SEM bucket → todo upload do painel falhava com 23502.
// Aqui fica nullable e a migração 0010 relaxa o NOT NULL no banco.
// O índice único em path espelha o upload_intents_path_idx do produção.
const uploadIntents = pgTable('upload_intents', {
  id: uuid().primaryKey().defaultRandom(),
  adminUser: text('admin_user').notNull(),
  kind: text().notNull(),
  path: text().notNull(),
  bucket: text('bucket'),
  contentType: text('content_type').notNull(),
  sizeLimit: integer('size_limit'),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true, mode: 'string' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => [uniqueIndex('upload_intents_path_idx').on(t.path)]);

// ─── Orders ──────────────────────────────────────────
const orders = pgTable('orders', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  status: orderStatus().default('PENDING').notNull(),
  totalCents: integer('total_cents').notNull(),
  currency: char({ length: 3 }).default('BRL').notNull(),
  externalPaymentId: text('external_payment_id'),
  idempotencyKey: text('idempotency_key'),
  preferenceId: text('preference_id'),
  preferenceInitPoint: text('preference_init_point'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
  paidAt: timestamp('paid_at', { withTimezone: true, mode: 'string' })
}, (t) => [
  uniqueIndex('orders_idempotency_key_key').on(t.idempotencyKey),
  index('orders_user_id_idx').on(t.userId),
  check('orders_total_cents_nonnegative', sql`${t.totalCents} >= 0`)
]);

const orderItems = pgTable('order_items', {
  id: uuid().primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  productType: productType('product_type').notNull(),
  productId: uuid('product_id'),
  quantity: integer().default(1).notNull(),
  unitPriceCents: integer('unit_price_cents').notNull()
}, (t) => [
  check('order_items_quantity_positive', sql`${t.quantity} > 0`),
  check('order_items_unit_price_nonnegative', sql`${t.unitPriceCents} >= 0`)
]);

// ─── Tokens ──────────────────────────────────────
const refreshTokens = pgTable('refresh_tokens', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
  sessionId: uuid('session_id'),
  replacedAt: timestamp('replaced_at', { withTimezone: true, mode: 'string' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => [
  uniqueIndex('refresh_tokens_hash_key').on(t.tokenHash),
  index('refresh_tokens_user_idx').on(t.userId),
  index('refresh_tokens_session_idx').on(t.sessionId)
]);

const passwordResetTokens = pgTable('password_reset_tokens', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true, mode: 'string' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => [
  uniqueIndex('password_reset_tokens_hash_key').on(t.tokenHash),
  index('password_reset_tokens_user_idx').on(t.userId)
]);

const emailVerificationTokens = pgTable('email_verification_tokens', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true, mode: 'string' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => [
  uniqueIndex('email_verification_tokens_hash_key').on(t.tokenHash),
  index('email_verification_tokens_user_idx').on(t.userId)
]);

const newsletterSubscribers = pgTable('newsletter_subscribers', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull(),
  name: text(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => [uniqueIndex('newsletter_subscribers_email_key').on(t.email)]);

const socialLinks = pgTable('social_links', {
  id: uuid().primaryKey().defaultRandom(),
  platform: text().notNull(),
  label: text(),
  url: text().notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  active: boolean().default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull()
});

const playbackEvents = pgTable('playback_events', {
  id: bigserial({ mode: 'bigint' }).primaryKey().notNull(),
  userId: uuid('user_id'),
  trackId: uuid('track_id'),
  source: text(),
  secondsPlayed: integer('seconds_played'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull()
}, (t) => [
  index('playback_events_user_idx').on(t.userId, t.createdAt),
  index('playback_events_track_idx').on(t.trackId, t.createdAt)
]);

// ─── Exporta tudo ──────────────────────────────────────
module.exports = {
  adminAudit, albums, artists, authAuditLog, emailVerificationTokens,
  newsletterSubscribers, orderItems, orderStatus, orders, passwordResetTokens,
  paymentEventsLegacy, paymentsEvents, plans, playbackEvents, prismaMigrations,
  productType, refreshTokens, rentalProducts, rentalStatus, rentals,
  siteContent, siteContentHistory, socialLinks, subscriptionStatus,
  subscriptions, trackStatus, tracks, uploadIntents, userRole, users
};
