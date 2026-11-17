/**
 * MySQL Schema —— 全库 DDL 唯一定义源（阿里云 RDS / 库 flyask）。
 *
 * 设计口径（2026-10 SQLite→MySQL 迁移，与 config/env.js、db/pool.js 注释一致）：
 *   - 引擎统一 InnoDB；字符集 utf8mb4 / utf8mb4_0900_ai_ci（NO PAD，语义最贴近 SQLite）。
 *     ID/指纹类列（jti / client_uuid / session_key / stem_fingerprint）加 COLLATE utf8mb4_bin：
 *     SQLite 是二进制比较，ci 排序下大小写不同的 UUID 会互相"判重"，必须钉住。
 *   - 时间列一律 DATETIME（精度 0，不用 TIMESTAMP：session 时区换算 + 2038 + 表达式默认值限制），
 *     默认值 DEFAULT (UTC_TIMESTAMP())（MySQL 8.0.13+ 表达式默认值），与库内 UTC 口径一致。
 *   - 短枚举列一律 VARCHAR（MySQL 的 TEXT 不允许字面量默认值，且被索引的 TEXT 需前缀长度）。
 *   - `interval` 是 MySQL 保留字，DDL 与 SQL 中一律反引号（mistake_book.interval）。
 *   - CHECK 约束沿用 constants/questionTypes 的 SQL_TYPE_CHECK，MySQL 8.0.16+ 原生强制。
 *   - FK 行为与 SQLite 版一致：ON DELETE CASCADE / SET NULL。
 *
 * 与旧 SQLite 版的差异（有意为之）：
 *   - 冗余索引不迁移：被 UNIQUE (a,b,c) 前缀覆盖的普通索引（如 idx_records_user_question）、
 *     与 UNIQUE(username) 重复的 idx_users_username 等不再重复建（语义不变，省存储与写放大）。
 *   - 新增列已并入各表定义（client_uuid/score/mode/flagged/role/…），不再有 ALTER 迁移逻辑。
 */
const { SQL_TYPE_CHECK } = require('../constants/questionTypes');

const TABLE_CHARSET = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci';

// ============================================================
// DDL（每张表一条语句，顺序 = 建表顺序，满足外键依赖）
// ============================================================
const TABLES = [
  {
    name: 'users',
    ddl: `CREATE TABLE IF NOT EXISTS \`users\` (
      \`id\`            INT NOT NULL AUTO_INCREMENT,
      \`username\`      VARCHAR(64)  NOT NULL,
      \`password_hash\` VARCHAR(100) NOT NULL,
      \`role\`          VARCHAR(16)  NOT NULL DEFAULT 'user',
      \`created_at\`    DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uk_users_username\` (\`username\`),
      KEY \`idx_users_role\` (\`role\`)
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'subjects',
    ddl: `CREATE TABLE IF NOT EXISTS \`subjects\` (
      \`id\`   INT NOT NULL AUTO_INCREMENT,
      \`name\` VARCHAR(100) NOT NULL,
      \`icon\` VARCHAR(255) NULL,
      PRIMARY KEY (\`id\`)
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'chapters',
    ddl: `CREATE TABLE IF NOT EXISTS \`chapters\` (
      \`id\`         INT NOT NULL AUTO_INCREMENT,
      \`subject_id\` INT NOT NULL,
      \`name\`       VARCHAR(100) NOT NULL,
      \`parent_id\`  INT NULL,
      PRIMARY KEY (\`id\`),
      KEY \`idx_chapters_subject_id\` (\`subject_id\`),
      KEY \`idx_chapters_parent_id\` (\`parent_id\`),
      CONSTRAINT \`fk_chapters_subject\` FOREIGN KEY (\`subject_id\`) REFERENCES \`subjects\`(\`id\`) ON DELETE CASCADE,
      CONSTRAINT \`fk_chapters_parent\`  FOREIGN KEY (\`parent_id\`)  REFERENCES \`chapters\`(\`id\`) ON DELETE SET NULL
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'knowledge_points',
    ddl: `CREATE TABLE IF NOT EXISTS \`knowledge_points\` (
      \`id\`          INT NOT NULL AUTO_INCREMENT,
      \`chapter_id\`  INT NOT NULL,
      \`name\`        VARCHAR(100) NOT NULL,
      \`description\` TEXT NULL,
      PRIMARY KEY (\`id\`),
      KEY \`idx_knowledge_points_chapter_id\` (\`chapter_id\`),
      CONSTRAINT \`fk_kp_chapter\` FOREIGN KEY (\`chapter_id\`) REFERENCES \`chapters\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'questions',
    ddl: `CREATE TABLE IF NOT EXISTS \`questions\` (
      \`id\`                 INT NOT NULL AUTO_INCREMENT,
      \`stem\`               TEXT NOT NULL,
      \`question_type\`      VARCHAR(16) NOT NULL,
      \`difficulty\`         TINYINT NOT NULL DEFAULT 1,
      \`correct_answer\`     TEXT NOT NULL,
      \`explanation\`        TEXT NULL,
      \`knowledge_point_id\` INT NULL,
      \`scoring_rubric\`     TEXT NULL,
      \`blank_count\`        INT NOT NULL DEFAULT 0,
      \`score\`              DOUBLE NOT NULL DEFAULT 1,
      \`created_at\`         DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      \`updated_at\`         DATETIME NULL,
      \`source\`             VARCHAR(16) NOT NULL DEFAULT 'teacher',
      \`review_status\`      VARCHAR(16) NOT NULL DEFAULT 'approved',
      \`stem_fingerprint\`   VARCHAR(128) COLLATE utf8mb4_bin NULL,
      PRIMARY KEY (\`id\`),
      KEY \`idx_questions_kp_id\`      (\`knowledge_point_id\`),
      KEY \`idx_questions_type\`       (\`question_type\`),
      KEY \`idx_questions_difficulty\` (\`difficulty\`),
      KEY \`idx_questions_kp_diff\`    (\`knowledge_point_id\`, \`difficulty\`),
      KEY \`idx_questions_type_id\`    (\`question_type\`, \`id\`),
      KEY \`idx_questions_created_at\` (\`created_at\`),
      KEY \`idx_questions_source\`     (\`source\`),
      KEY \`idx_questions_fingerprint\`(\`stem_fingerprint\`),
      CONSTRAINT \`chk_questions_type\`       CHECK (\`question_type\` IN (${SQL_TYPE_CHECK})),
      CONSTRAINT \`chk_questions_difficulty\` CHECK (\`difficulty\` BETWEEN 1 AND 5),
      CONSTRAINT \`chk_questions_source\`     CHECK (\`source\` IN ('preset_docx','ai_generated','teacher')),
      CONSTRAINT \`chk_questions_review\`     CHECK (\`review_status\` IN ('pending','approved','rejected')),
      CONSTRAINT \`fk_questions_kp\` FOREIGN KEY (\`knowledge_point_id\`) REFERENCES \`knowledge_points\`(\`id\`) ON DELETE SET NULL
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'options',
    ddl: `CREATE TABLE IF NOT EXISTS \`options\` (
      \`id\`          INT NOT NULL AUTO_INCREMENT,
      \`question_id\` INT NOT NULL,
      \`label\`       VARCHAR(16) NOT NULL,
      \`content\`     TEXT NOT NULL,
      PRIMARY KEY (\`id\`),
      KEY \`idx_options_question_id\` (\`question_id\`),
      CONSTRAINT \`fk_options_question\` FOREIGN KEY (\`question_id\`) REFERENCES \`questions\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'user_records',
    ddl: `CREATE TABLE IF NOT EXISTS \`user_records\` (
      \`id\`          INT NOT NULL AUTO_INCREMENT,
      \`user_id\`     INT NOT NULL,
      \`question_id\` INT NOT NULL,
      \`user_answer\` TEXT NOT NULL,
      \`is_correct\`  TINYINT(1) NOT NULL DEFAULT 0,
      \`used_time\`   INT NOT NULL DEFAULT 0,
      \`client_uuid\` VARCHAR(64) COLLATE utf8mb4_bin NULL,
      \`score\`       DOUBLE NULL,
      \`created_at\`  DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uk_records_user_q_uuid\` (\`user_id\`, \`question_id\`, \`client_uuid\`),
      KEY \`idx_records_user_id\`      (\`user_id\`),
      KEY \`idx_records_question_id\`  (\`question_id\`),
      KEY \`idx_records_user_created\` (\`user_id\`, \`created_at\`),
      KEY \`idx_records_created_at\`   (\`created_at\`),
      KEY \`idx_records_client_uuid\`  (\`client_uuid\`),
      CONSTRAINT \`fk_records_user\`     FOREIGN KEY (\`user_id\`)     REFERENCES \`users\`(\`id\`)     ON DELETE CASCADE,
      CONSTRAINT \`fk_records_question\` FOREIGN KEY (\`question_id\`) REFERENCES \`questions\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'mistake_book',
    ddl: `CREATE TABLE IF NOT EXISTS \`mistake_book\` (
      \`id\`              INT NOT NULL AUTO_INCREMENT,
      \`user_id\`         INT NOT NULL,
      \`question_id\`     INT NOT NULL,
      \`wrong_count\`     INT NOT NULL DEFAULT 1,
      \`last_wrong_time\` DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      \`mastered\`        TINYINT(1) NOT NULL DEFAULT 0,
      \`next_review_at\`  DATETIME NULL,
      \`ease\`            DOUBLE NOT NULL DEFAULT 2.5,
      \`interval\`        DOUBLE NOT NULL DEFAULT 0,
      \`repetitions\`     INT NOT NULL DEFAULT 0,
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uk_mistake_user_q\` (\`user_id\`, \`question_id\`),
      KEY \`idx_mistake_user_id\`      (\`user_id\`),
      KEY \`idx_mistake_user_mastered\`(\`user_id\`, \`mastered\`, \`last_wrong_time\`),
      KEY \`idx_mistake_mastered\`     (\`mastered\`),
      KEY \`idx_mistake_review\`       (\`user_id\`, \`next_review_at\`),
      CONSTRAINT \`fk_mistake_user\`     FOREIGN KEY (\`user_id\`)     REFERENCES \`users\`(\`id\`)     ON DELETE CASCADE,
      CONSTRAINT \`fk_mistake_question\` FOREIGN KEY (\`question_id\`) REFERENCES \`questions\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'favorites',
    ddl: `CREATE TABLE IF NOT EXISTS \`favorites\` (
      \`id\`          INT NOT NULL AUTO_INCREMENT,
      \`user_id\`     INT NOT NULL,
      \`question_id\` INT NOT NULL,
      \`created_at\`  DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uk_favorites_user_q\` (\`user_id\`, \`question_id\`),
      KEY \`idx_favorites_user_id\` (\`user_id\`),
      CONSTRAINT \`fk_favorites_user\`     FOREIGN KEY (\`user_id\`)     REFERENCES \`users\`(\`id\`)     ON DELETE CASCADE,
      CONSTRAINT \`fk_favorites_question\` FOREIGN KEY (\`question_id\`) REFERENCES \`questions\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'ai_conversations',
    ddl: `CREATE TABLE IF NOT EXISTS \`ai_conversations\` (
      \`id\`          INT NOT NULL AUTO_INCREMENT,
      \`user_id\`     INT NOT NULL,
      \`question_id\` INT NULL,
      \`session_key\` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
      \`role\`        VARCHAR(16) NOT NULL,
      \`content\`     MEDIUMTEXT NOT NULL,
      \`flagged\`     TINYINT(1) NOT NULL DEFAULT 0,
      \`mode\`        VARCHAR(16) NOT NULL DEFAULT 'speed',
      \`created_at\`  DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      KEY \`idx_ai_session_key\` (\`session_key\`),
      KEY \`idx_ai_user_id\`     (\`user_id\`),
      KEY \`idx_ai_created_at\`  (\`created_at\`),
      KEY \`idx_ai_user_flagged\`(\`user_id\`, \`flagged\`),
      KEY \`idx_ai_user_mode\`   (\`user_id\`, \`mode\`),
      CONSTRAINT \`chk_ai_role\` CHECK (\`role\` IN ('user','assistant')),
      CONSTRAINT \`fk_ai_user\`     FOREIGN KEY (\`user_id\`)     REFERENCES \`users\`(\`id\`)     ON DELETE CASCADE,
      CONSTRAINT \`fk_ai_question\` FOREIGN KEY (\`question_id\`) REFERENCES \`questions\`(\`id\`) ON DELETE SET NULL
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'revoked_tokens',
    ddl: `CREATE TABLE IF NOT EXISTS \`revoked_tokens\` (
      \`jti\`        VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
      \`user_id\`    INT NOT NULL,
      \`revoked_at\` DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      \`expires_at\` DATETIME NOT NULL,
      PRIMARY KEY (\`jti\`),
      KEY \`idx_revoked_user_id\` (\`user_id\`)
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'user_learning_profiles',
    ddl: `CREATE TABLE IF NOT EXISTS \`user_learning_profiles\` (
      \`user_id\`            INT NOT NULL,
      \`grade\`              VARCHAR(32) NULL,
      \`semester\`           VARCHAR(32) NULL,
      \`term_start_date\`    DATE NULL,
      \`current_chapter_id\` INT NULL,
      \`daily_quiz_count\`   INT NOT NULL DEFAULT 20,
      \`points\`             INT NOT NULL DEFAULT 0,
      \`level\`              INT NOT NULL DEFAULT 1,
      \`streak\`             INT NOT NULL DEFAULT 0,
      \`last_checkin_date\`  DATE NULL,
      \`created_at\`         DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      \`updated_at\`         DATETIME NULL,
      PRIMARY KEY (\`user_id\`),
      CONSTRAINT \`fk_profile_user\`    FOREIGN KEY (\`user_id\`)            REFERENCES \`users\`(\`id\`)    ON DELETE CASCADE,
      CONSTRAINT \`fk_profile_chapter\` FOREIGN KEY (\`current_chapter_id\`) REFERENCES \`chapters\`(\`id\`) ON DELETE SET NULL
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'syllabus_progress',
    ddl: `CREATE TABLE IF NOT EXISTS \`syllabus_progress\` (
      \`id\`              INT NOT NULL AUTO_INCREMENT,
      \`user_id\`         INT NOT NULL,
      \`chapter_id\`      INT NOT NULL,
      \`status\`          VARCHAR(16) NOT NULL DEFAULT 'not_started',
      \`last_studied_at\` DATETIME NULL,
      \`order_index\`     INT NOT NULL DEFAULT 0,
      \`created_at\`      DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uk_syllabus_user_chapter\` (\`user_id\`, \`chapter_id\`),
      KEY \`idx_syllabus_user\`    (\`user_id\`),
      KEY \`idx_syllabus_chapter\` (\`chapter_id\`),
      CONSTRAINT \`chk_syllabus_status\` CHECK (\`status\` IN ('not_started','learning','done')),
      CONSTRAINT \`fk_syllabus_user\`    FOREIGN KEY (\`user_id\`)    REFERENCES \`users\`(\`id\`)    ON DELETE CASCADE,
      CONSTRAINT \`fk_syllabus_chapter\` FOREIGN KEY (\`chapter_id\`) REFERENCES \`chapters\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'daily_quiz_sets',
    ddl: `CREATE TABLE IF NOT EXISTS \`daily_quiz_sets\` (
      \`id\`           INT NOT NULL AUTO_INCREMENT,
      \`user_id\`      INT NOT NULL,
      \`quiz_date\`    DATE NOT NULL,
      \`chapter_ids\`  TEXT NULL,
      \`count\`        INT NOT NULL DEFAULT 0,
      \`status\`       VARCHAR(16) NOT NULL DEFAULT 'ready',
      \`generated_by\` VARCHAR(32) NOT NULL DEFAULT 'script',
      \`created_at\`   DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uk_daily_sets_user_date\` (\`user_id\`, \`quiz_date\`),
      CONSTRAINT \`chk_daily_sets_status\` CHECK (\`status\` IN ('generating','ready')),
      CONSTRAINT \`fk_daily_sets_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'daily_quiz_items',
    ddl: `CREATE TABLE IF NOT EXISTS \`daily_quiz_items\` (
      \`id\`             INT NOT NULL AUTO_INCREMENT,
      \`set_id\`         INT NOT NULL,
      \`question_id\`    INT NOT NULL,
      \`seq\`            INT NOT NULL DEFAULT 0,
      \`student_answer\` TEXT NULL,
      \`is_correct\`     TINYINT(1) NULL,
      \`answered_at\`    DATETIME NULL,
      PRIMARY KEY (\`id\`),
      KEY \`idx_daily_items_set\` (\`set_id\`),
      KEY \`idx_daily_items_q\`   (\`question_id\`),
      CONSTRAINT \`fk_daily_items_set\`      FOREIGN KEY (\`set_id\`)      REFERENCES \`daily_quiz_sets\`(\`id\`) ON DELETE CASCADE,
      CONSTRAINT \`fk_daily_items_question\` FOREIGN KEY (\`question_id\`) REFERENCES \`questions\`(\`id\`)      ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'question_origins',
    ddl: `CREATE TABLE IF NOT EXISTS \`question_origins\` (
      \`id\`               INT NOT NULL AUTO_INCREMENT,
      \`question_id\`      INT NOT NULL,
      \`source_type\`      VARCHAR(32) NOT NULL,
      \`source_ref\`       TEXT NULL,
      \`reuse_count\`      INT NOT NULL DEFAULT 0,
      \`used_by_students\` TEXT NULL,
      \`created_at\`       DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uk_origins_q\` (\`question_id\`),
      CONSTRAINT \`fk_origins_question\` FOREIGN KEY (\`question_id\`) REFERENCES \`questions\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'ai_generation_logs',
    ddl: `CREATE TABLE IF NOT EXISTS \`ai_generation_logs\` (
      \`id\`           INT NOT NULL AUTO_INCREMENT,
      \`user_id\`      INT NULL,
      \`quiz_date\`    DATE NOT NULL,
      \`chapter_id\`   INT NULL,
      \`model\`        VARCHAR(64) NULL,
      \`prompt\`       MEDIUMTEXT NULL,
      \`status\`       VARCHAR(16) NOT NULL DEFAULT 'success',
      \`question_ids\` TEXT NULL,
      \`created_at\`   DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      KEY \`idx_ai_gen_date\` (\`quiz_date\`),
      CONSTRAINT \`fk_ai_gen_user\`    FOREIGN KEY (\`user_id\`)    REFERENCES \`users\`(\`id\`)    ON DELETE SET NULL,
      CONSTRAINT \`fk_ai_gen_chapter\` FOREIGN KEY (\`chapter_id\`) REFERENCES \`chapters\`(\`id\`) ON DELETE SET NULL
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'question_feedback',
    ddl: `CREATE TABLE IF NOT EXISTS \`question_feedback\` (
      \`id\`          INT NOT NULL AUTO_INCREMENT,
      \`user_id\`     INT NOT NULL,
      \`question_id\` INT NOT NULL,
      \`action\`      VARCHAR(16) NOT NULL,
      \`value\`       TEXT NULL,
      \`created_at\`  DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      KEY \`idx_feedback_q\` (\`question_id\`),
      CONSTRAINT \`chk_feedback_action\` CHECK (\`action\` IN ('rate','report','favorite')),
      CONSTRAINT \`fk_feedback_user\`     FOREIGN KEY (\`user_id\`)     REFERENCES \`users\`(\`id\`)     ON DELETE CASCADE,
      CONSTRAINT \`fk_feedback_question\` FOREIGN KEY (\`question_id\`) REFERENCES \`questions\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'community_posts',
    ddl: `CREATE TABLE IF NOT EXISTS \`community_posts\` (
      \`id\`             INT NOT NULL AUTO_INCREMENT,
      \`user_id\`        INT NOT NULL,
      \`title\`          VARCHAR(200) NOT NULL,
      \`content\`        MEDIUMTEXT NOT NULL,
      \`tag\`            VARCHAR(16) NOT NULL DEFAULT '笔记',
      \`likes\`          INT NOT NULL DEFAULT 0,
      \`comments_count\` INT NOT NULL DEFAULT 0,
      \`created_at\`     DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      KEY \`idx_community_posts_created\` (\`created_at\`),
      KEY \`idx_community_posts_tag\`     (\`tag\`),
      CONSTRAINT \`chk_posts_tag\` CHECK (\`tag\` IN ('求助','笔记','经验')),
      CONSTRAINT \`fk_posts_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'community_comments',
    ddl: `CREATE TABLE IF NOT EXISTS \`community_comments\` (
      \`id\`         INT NOT NULL AUTO_INCREMENT,
      \`post_id\`    INT NOT NULL,
      \`user_id\`    INT NOT NULL,
      \`content\`    MEDIUMTEXT NOT NULL,
      \`created_at\` DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      KEY \`idx_community_comments_post\` (\`post_id\`),
      CONSTRAINT \`fk_comments_post\` FOREIGN KEY (\`post_id\`) REFERENCES \`community_posts\`(\`id\`) ON DELETE CASCADE,
      CONSTRAINT \`fk_comments_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`)           ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    name: 'community_likes',
    ddl: `CREATE TABLE IF NOT EXISTS \`community_likes\` (
      \`id\`         INT NOT NULL AUTO_INCREMENT,
      \`post_id\`    INT NOT NULL,
      \`user_id\`    INT NOT NULL,
      \`created_at\` DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uk_likes_post_user\` (\`post_id\`, \`user_id\`),
      CONSTRAINT \`fk_likes_post\` FOREIGN KEY (\`post_id\`) REFERENCES \`community_posts\`(\`id\`) ON DELETE CASCADE,
      CONSTRAINT \`fk_likes_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`)           ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    // 打卡明细（2026-10 新增）：checkin_date 用北京时间日期（与 checkin() 的 todayStr 同口径）；
    // created_at 仍是 UTC。日历统计一律用 checkin_date，勿用 created_at 推导日界。
    name: 'user_checkins',
    ddl: `CREATE TABLE IF NOT EXISTS \`user_checkins\` (
      \`user_id\`      INT NOT NULL,
      \`checkin_date\` DATE NOT NULL,
      \`created_at\`   DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`user_id\`, \`checkin_date\`),
      CONSTRAINT \`fk_checkins_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    // 留言反馈（2026-10 新增）：C 端提交，后台暂无管理界面（后续按需补）
    name: 'user_feedback',
    ddl: `CREATE TABLE IF NOT EXISTS \`user_feedback\` (
      \`id\`         INT NOT NULL AUTO_INCREMENT,
      \`user_id\`    INT NOT NULL,
      \`content\`    VARCHAR(2000) NOT NULL,
      \`contact\`    VARCHAR(128) NULL,
      \`created_at\` DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (\`id\`),
      KEY \`idx_feedback_user\` (\`user_id\`),
      CONSTRAINT \`fk_user_feedback_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
  {
    // Standalone teaching evidence; never changes official grades, points or the mistake book.
    name: 'learning_checks',
    ddl: `CREATE TABLE IF NOT EXISTS \`learning_checks\` (
      \`id\` CHAR(36) COLLATE utf8mb4_bin NOT NULL,
      \`sequence_no\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      \`user_id\` INT NOT NULL,
      \`topic\` VARCHAR(16) NOT NULL,
      \`purpose\` VARCHAR(16) NOT NULL,
      \`difficulty\` VARCHAR(16) NOT NULL,
      \`parent_id\` CHAR(36) COLLATE utf8mb4_bin NULL,
      \`stem\` TEXT NOT NULL,
      \`question_token\` TEXT NOT NULL,
      \`tool_question_id\` CHAR(36) COLLATE utf8mb4_bin NOT NULL,
      \`hint_text\` TEXT NOT NULL,
      \`answer_unit\` VARCHAR(32) NOT NULL,
      \`assumptions_json\` JSON NOT NULL,
      \`expires_at\` DATETIME(3) NOT NULL,
      \`hint_used\` TINYINT NOT NULL DEFAULT 0,
      \`result_json\` JSON NULL,
      \`evidence_code\` VARCHAR(32) NULL,
      \`created_at\` DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
      \`graded_at\` DATETIME(3) NULL,
      \`review_due_at\` DATETIME(3) NULL,
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`uk_checks_sequence\` (\`sequence_no\`),
      KEY \`idx_checks_user_created\` (\`user_id\`, \`created_at\`),
      KEY \`idx_checks_user_topic_graded\` (\`user_id\`, \`topic\`, \`graded_at\`),
      KEY \`idx_checks_parent\` (\`parent_id\`, \`user_id\`, \`purpose\`),
      CONSTRAINT \`fk_checks_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE
    ) ${TABLE_CHARSET}`,
  },
];

// ============================================================
// 时间列清单（导入脚本做格式归一化的依据；新增时间列时同步维护）
// ============================================================
TABLES.push(
  { name: 'platform_conversation_bindings', ddl: `CREATE TABLE IF NOT EXISTS platform_conversation_bindings (
    user_id INT NOT NULL, thread_key VARCHAR(120) COLLATE utf8mb4_bin NOT NULL,
    chat_mode VARCHAR(8) NOT NULL, platform VARCHAR(16) NOT NULL, agent_id VARCHAR(20) COLLATE utf8mb4_bin NOT NULL,
    conversation_id VARCHAR(20) COLLATE utf8mb4_bin NOT NULL, lease_id CHAR(36) NULL, lease_until DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id,thread_key,chat_mode,platform,agent_id),
    UNIQUE KEY uk_platform_conversation (platform,conversation_id),
    CONSTRAINT fk_platform_conversation_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ${TABLE_CHARSET}` },
  { name: 'security_daily_usage', ddl: `CREATE TABLE IF NOT EXISTS security_daily_usage (
    bucket VARCHAR(100) COLLATE utf8mb4_bin NOT NULL, usage_day DATE NOT NULL,
    used INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (bucket, usage_day), KEY idx_security_usage_day (usage_day)
  ) ${TABLE_CHARSET}` },
  { name: 'security_ai_leases', ddl: `CREATE TABLE IF NOT EXISTS security_ai_leases (
    user_id INT NOT NULL, request_id CHAR(36) COLLATE utf8mb4_bin NOT NULL, expires_at DATETIME NOT NULL,
    PRIMARY KEY (user_id), UNIQUE KEY uk_security_request (request_id), KEY idx_security_expiry (expires_at)
  ) ${TABLE_CHARSET}` }
);

const DATETIME_COLUMNS = {
  learning_plans: ['created_at', 'updated_at'],
  learning_exercise_sessions: ['created_at', 'updated_at', 'expires_at'],
  security_ai_leases: ['expires_at'],
  learning_checks: ['expires_at', 'created_at', 'graded_at', 'review_due_at'],
  users: ['created_at'],
  questions: ['created_at', 'updated_at'],
  user_records: ['created_at'],
  mistake_book: ['last_wrong_time', 'next_review_at'],
  favorites: ['created_at'],
  ai_conversations: ['created_at'],
  revoked_tokens: ['revoked_at', 'expires_at'],
  user_learning_profiles: ['created_at', 'updated_at'],
  syllabus_progress: ['last_studied_at', 'created_at'],
  daily_quiz_sets: ['created_at'],
  daily_quiz_items: ['answered_at'],
  question_origins: ['created_at'],
  ai_generation_logs: ['created_at'],
  question_feedback: ['created_at'],
  community_posts: ['created_at'],
  community_comments: ['created_at'],
  community_likes: ['created_at'],
  user_checkins: ['created_at'],
  user_feedback: ['created_at'],
};

const DATE_COLUMNS = {
  security_daily_usage: ['usage_day'],
  user_learning_profiles: ['term_start_date', 'last_checkin_date'],
  daily_quiz_sets: ['quiz_date'],
  ai_generation_logs: ['quiz_date'],
  user_checkins: ['checkin_date'],
};

TABLES.push(
  { name: 'learning_plans', ddl: `CREATE TABLE IF NOT EXISTS learning_plans (
    id CHAR(36) COLLATE utf8mb4_bin NOT NULL, user_id INT NOT NULL,
    request_key VARCHAR(64) COLLATE utf8mb4_bin NOT NULL, request_hash CHAR(64) NOT NULL,
    config_json JSON NOT NULL, evidence_json JSON NOT NULL, tasks_json JSON NOT NULL, events_json JSON NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'draft', version INT NOT NULL DEFAULT 1,
    created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id), UNIQUE KEY uk_plan_request (user_id, request_key),
    KEY idx_plan_owner (user_id, updated_at),
    CONSTRAINT fk_plan_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ${TABLE_CHARSET}` },
  { name: 'learning_exercise_sessions', ddl: `CREATE TABLE IF NOT EXISTS learning_exercise_sessions (
    id CHAR(36) COLLATE utf8mb4_bin NOT NULL, user_id INT NOT NULL, plan_id CHAR(36) COLLATE utf8mb4_bin NOT NULL,
    task_id CHAR(36) COLLATE utf8mb4_bin NOT NULL, sequence_no INT NOT NULL,
    question_id INT NULL, topic_id INT NOT NULL, question_version CHAR(64) NOT NULL,
    question_json JSON NOT NULL, state_json JSON NOT NULL, record_id INT NULL,
    created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id), UNIQUE KEY uk_plan_task_sequence (user_id, plan_id, task_id, sequence_no),
    KEY idx_session_owner (user_id, updated_at), KEY idx_session_evidence (user_id, topic_id, created_at),
    CONSTRAINT fk_session_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_session_plan FOREIGN KEY (plan_id) REFERENCES learning_plans(id) ON DELETE CASCADE
  ) ${TABLE_CHARSET}` }
);

TABLES.push({name:'local_agent_threads',ddl:`CREATE TABLE IF NOT EXISTS local_agent_threads (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL, thread_key VARCHAR(120) COLLATE utf8mb4_bin NOT NULL,
  mode VARCHAR(12) COLLATE utf8mb4_bin NOT NULL, state_json JSON NOT NULL,
  lease_id VARCHAR(36) NULL, lease_until DATETIME NULL,
  updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  UNIQUE KEY uq_local_agent_owner (user_id,thread_key,mode),
  CONSTRAINT fk_local_agent_owner FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ${TABLE_CHARSET}`});

/** 全部 DDL 语句（按依赖顺序，逐条执行） */
function getDdlStatements() {
  return TABLES.map((t) => t.ddl);
}

/** 表名清单（依赖顺序 / 导入顺序） */
const TABLE_ORDER = TABLES.map((t) => t.name);

module.exports = { getDdlStatements, TABLE_ORDER, DATETIME_COLUMNS, DATE_COLUMNS };
