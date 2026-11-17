-- Export only. Not applied to any database. Requires existing users table.
CREATE TABLE IF NOT EXISTS learning_plans (
    id CHAR(36) COLLATE utf8mb4_bin NOT NULL, user_id INT NOT NULL,
    request_key VARCHAR(64) COLLATE utf8mb4_bin NOT NULL, request_hash CHAR(64) NOT NULL,
    config_json JSON NOT NULL, evidence_json JSON NOT NULL, tasks_json JSON NOT NULL, events_json JSON NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'draft', version INT NOT NULL DEFAULT 1,
    created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id), UNIQUE KEY uk_plan_request (user_id, request_key),
    KEY idx_plan_owner (user_id, updated_at),
    CONSTRAINT fk_plan_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS learning_exercise_sessions (
    id CHAR(36) COLLATE utf8mb4_bin NOT NULL, user_id INT NOT NULL, plan_id CHAR(36) COLLATE utf8mb4_bin NOT NULL,
    task_id CHAR(36) COLLATE utf8mb4_bin NOT NULL, sequence_no INT NOT NULL,
    question_id INT NULL, topic_id INT NOT NULL, question_version CHAR(64) NOT NULL,
    question_json JSON NOT NULL, state_json JSON NOT NULL, record_id INT NULL,
    created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id), UNIQUE KEY uk_plan_task_sequence (user_id, plan_id, task_id, sequence_no),
    KEY idx_session_owner (user_id, updated_at), KEY idx_session_evidence (user_id, topic_id, created_at),
    CONSTRAINT fk_session_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_session_plan FOREIGN KEY (plan_id) REFERENCES learning_plans(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
