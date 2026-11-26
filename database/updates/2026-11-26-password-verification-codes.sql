-- Códigos temporales por usuario y operación para cambio y recuperación
-- de contraseña. El registro único permite reemplazar el código anterior
-- en cada reenvío y evita conservar un historial ilimitado.
CREATE TABLE password_verification_codes (
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    purpose VARCHAR(24) NOT NULL CHECK (purpose IN ('password_reset', 'password_change')),
    code_hash VARCHAR(60) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    attempt_count SMALLINT NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3),
    request_count SMALLINT NOT NULL DEFAULT 1 CHECK (request_count BETWEEN 1 AND 5),
    request_window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    consumed_at TIMESTAMPTZ,
    PRIMARY KEY (user_id, purpose),
    CONSTRAINT password_verification_codes_expiry_check CHECK (expires_at > created_at)
);
CREATE INDEX idx_password_verification_codes_expires_at
    ON password_verification_codes(expires_at);
