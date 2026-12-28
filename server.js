const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const express = require('express');
const Database = require('better-sqlite3');
const nodemailer = require('nodemailer');

const scrypt = promisify(crypto.scrypt);
const ROOT = __dirname;
const COOKIE_NAME = 'lcl_session';
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_AUTH_ATTEMPTS = 10;
const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,24}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_VERIFICATION_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_MS = 30 * 60 * 1000;

function normalizeEmail(value) {
    if (typeof value !== 'string') return '';
    const email = value.normalize('NFKC').trim().toLowerCase();
    return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : '';
}

function createEmailLink(appUrl, route, token) {
    if (!appUrl) {
        throw new Error('APP_URL is not configured on the server.');
    }
    const url = new URL(appUrl);
    if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error('APP_URL must use HTTP or HTTPS.');
    }
    if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
        throw new Error('APP_URL must use HTTPS in production.');
    }
    url.hash = `/${route}?token=${encodeURIComponent(token)}`;
    return url.toString();
}

async function sendConfiguredEmail({ to, subject, text }) {
    const required = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'];
    const missing = required.filter((key) => !process.env[key]);
    if (missing.length) {
        throw new Error(`Email delivery is not configured. Set ${missing.join(', ')}.`);
    }

    const port = Number(process.env.SMTP_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('SMTP_PORT must be a valid port number.');
    }

    const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS,
        },
    });
    try {
        await transport.sendMail({
            from: process.env.SMTP_FROM,
            to,
            subject,
            text,
        });
    } catch (error) {
        console.error('SMTP delivery failed:', error.message);
        throw new Error('Email could not be sent. Check the server email settings.');
    } finally {
        transport.close();
    }
}

function createApp({
    databasePath = process.env.DATABASE_PATH || path.join(ROOT, '.runtime', 'accounts.sqlite'),
    secureCookies = process.env.NODE_ENV === 'production',
    appUrl = process.env.APP_URL,
    sendEmail = sendConfiguredEmail,
} = {}) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    const db = new Database(databasePath);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY,
            username TEXT NOT NULL COLLATE NOCASE UNIQUE,
            password_salt TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            email TEXT COLLATE NOCASE,
            email_verified INTEGER NOT NULL DEFAULT 0,
            email_required_verification INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    `);
    const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map((column) => column.name));
    if (!userColumns.has('email')) {
        db.exec('ALTER TABLE users ADD COLUMN email TEXT COLLATE NOCASE');
    }
    if (!userColumns.has('email_verified')) {
        db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
    }
    if (!userColumns.has('email_required_verification')) {
        db.exec('ALTER TABLE users ADD COLUMN email_required_verification INTEGER NOT NULL DEFAULT 0');
    }
    db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique
        ON users(email COLLATE NOCASE) WHERE email IS NOT NULL;
        CREATE TABLE IF NOT EXISTS email_verifications (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            email TEXT NOT NULL COLLATE NOCASE UNIQUE,
            expires_at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS email_verifications_user
        ON email_verifications(user_id);
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS password_reset_expiry
        ON password_reset_tokens(expires_at);
    `);

    const app = express();
    const authAttempts = new Map();
    let lastSessionCleanup = 0;
    app.disable('x-powered-by');
    app.set('trust proxy', process.env.TRUST_PROXY === '1');

    app.use((req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        next();
    });
    app.use('/api', (req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    app.use('/api', express.json({ limit: '8kb' }));

    function authRateLimit(req, res, next) {
        const now = Date.now();
        const address = req.ip || req.socket.remoteAddress || 'unknown';
        const recentAttempts = (authAttempts.get(address) || []).filter(
            (timestamp) => now - timestamp < RATE_WINDOW_MS,
        );
        if (recentAttempts.length >= MAX_AUTH_ATTEMPTS) {
            res.setHeader('Retry-After', String(Math.ceil(RATE_WINDOW_MS / 1000)));
            return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
        }
        recentAttempts.push(now);
        authAttempts.set(address, recentAttempts);
        return next();
    }

    function requireSameOrigin(req, res, next) {
        const origin = req.get('origin');
        if (origin) {
            try {
                if (new URL(origin).host !== req.get('host')) {
                    return res.status(403).json({ error: 'Cross-origin account requests are not allowed.' });
                }
            } catch {
                return res.status(403).json({ error: 'Invalid request origin.' });
            }
        }
        return next();
    }

    function getSessionToken(req) {
        const cookie = req.headers.cookie || '';
        const entry = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE_NAME}=`));
        return entry ? entry.slice(COOKIE_NAME.length + 1) : '';
    }

    function findSessionUser(req) {
        const token = getSessionToken(req);
        if (!token) return null;

        const now = Date.now();
        if (now - lastSessionCleanup > 60 * 60 * 1000) {
            db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
            lastSessionCleanup = now;
        }

        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const session = db.prepare(`
            SELECT users.id, users.username, sessions.expires_at
            FROM sessions
            JOIN users ON users.id = sessions.user_id
            WHERE sessions.token_hash = ?
        `).get(tokenHash);

        if (!session || session.expires_at <= now) return null;
        return { id: session.id, username: session.username };
    }

    function setSessionCookie(res, token, maxAgeSeconds) {
        const parts = [
            `${COOKIE_NAME}=${token}`,
            'Path=/',
            'HttpOnly',
            'SameSite=Lax',
            `Max-Age=${maxAgeSeconds}`,
        ];
        if (secureCookies) parts.push('Secure');
        res.setHeader('Set-Cookie', parts.join('; '));
    }

    function startSession(userId, res) {
        const token = crypto.randomBytes(32).toString('base64url');
        const expiresAt = Date.now() + SESSION_DURATION_MS;
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
            tokenHash,
            userId,
            expiresAt,
        );
        setSessionCookie(res, token, Math.floor(SESSION_DURATION_MS / 1000));
    }

    function getAccountInfo(userId) {
        const account = db.prepare(`
            SELECT users.username, users.email, users.email_verified, email_verifications.email AS pending_email
            FROM users
            LEFT JOIN email_verifications ON email_verifications.user_id = users.id
            WHERE users.id = ?
        `).get(userId);
        if (!account) return null;
        return {
            username: account.username,
            email: account.email,
            emailVerified: account.email_verified === 1,
            pendingEmail: account.pending_email,
        };
    }

    function createToken() {
        const token = crypto.randomBytes(32).toString('base64url');
        return {
            token,
            hash: crypto.createHash('sha256').update(token).digest('hex'),
        };
    }

    function createEmailVerification(userId, email) {
        db.prepare('DELETE FROM email_verifications WHERE expires_at <= ?').run(Date.now());
        db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(userId);
        const { token, hash } = createToken();
        db.prepare(`
            INSERT INTO email_verifications (token_hash, user_id, email, expires_at)
            VALUES (?, ?, ?, ?)
        `).run(hash, userId, email, Date.now() + EMAIL_VERIFICATION_MS);
        return token;
    }

    async function sendVerificationEmail(email, token) {
        const link = createEmailLink(appUrl, 'verify-email', token);
        await sendEmail({
            to: email,
            subject: 'Verify your LCL recovery email',
            text: `Verify your email for your LCL account by opening this link within 24 hours:\n\n${link}\n\nIf you did not request this, you can ignore this email.`,
        });
    }

    app.post('/api/auth/register', requireSameOrigin, authRateLimit, async (req, res) => {
        const username = typeof req.body?.username === 'string'
            ? req.body.username.normalize('NFKC').trim()
            : '';
        const email = normalizeEmail(req.body?.email);
        const password = req.body?.password;
        if (!USERNAME_PATTERN.test(username)) {
            return res.status(400).json({
                error: 'Name must be 3–24 characters using only letters, numbers, or underscores.',
            });
        }
        if (!email) {
            return res.status(400).json({ error: 'Enter a valid recovery email address.' });
        }
        if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
            return res.status(400).json({ error: 'Password must be 8–128 characters.' });
        }

        try {
            createEmailLink(appUrl, 'verify-email', 'configuration-check');
        } catch (error) {
            return res.status(503).json({ error: error.message });
        }

        const salt = crypto.randomBytes(16);
        const passwordHash = await scrypt(password, salt, 64);
        let userId;
        let verificationToken;
        try {
            const createAccount = db.transaction(() => {
                const result = db.prepare(`
                    INSERT INTO users (
                        username, password_salt, password_hash, created_at, email_required_verification
                    ) VALUES (?, ?, ?, ?, 1)
                `).run(username, salt.toString('hex'), passwordHash.toString('hex'), Date.now());
                userId = Number(result.lastInsertRowid);
                verificationToken = createEmailVerification(userId, email);
            });
            createAccount();
        } catch (error) {
            if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
                return res.status(409).json({ error: 'That name or email is already in use.' });
            }
            throw error;
        }

        try {
            await sendVerificationEmail(email, verificationToken);
        } catch (error) {
            db.prepare('DELETE FROM users WHERE id = ?').run(userId);
            return res.status(503).json({ error: error.message });
        }

        return res.status(202).json({
            message: 'Verification email sent. Verify your address before signing in.',
        });
    });

    app.post('/api/auth/login', requireSameOrigin, authRateLimit, async (req, res) => {
        const username = typeof req.body?.username === 'string'
            ? req.body.username.normalize('NFKC').trim()
            : '';
        const password = req.body?.password;
        if (typeof password !== 'string' || password.length > 128) {
            return res.status(401).json({ error: 'Name or password is incorrect.' });
        }

        const user = db.prepare(`
            SELECT id, username, password_salt, password_hash, email_verified, email_required_verification
            FROM users
            WHERE username = ?
        `).get(username);
        if (!user) {
            await scrypt(password, Buffer.alloc(16), 64);
            return res.status(401).json({ error: 'Name or password is incorrect.' });
        }

        const salt = Buffer.from(user.password_salt, 'hex');
        const storedHash = Buffer.from(user.password_hash, 'hex');
        const candidateHash = await scrypt(password, salt, storedHash.length);
        if (!crypto.timingSafeEqual(candidateHash, storedHash)) {
            return res.status(401).json({ error: 'Name or password is incorrect.' });
        }
        if (user.email_required_verification && !user.email_verified) {
            return res.status(403).json({ error: 'Verify your email before signing in.' });
        }

        startSession(user.id, res);
        return res.json({ user: getAccountInfo(user.id) });
    });

    app.post('/api/auth/resend-verification', requireSameOrigin, authRateLimit, async (req, res) => {
        const username = typeof req.body?.username === 'string'
            ? req.body.username.normalize('NFKC').trim()
            : '';
        const password = req.body?.password;
        const user = typeof password === 'string' && password.length <= 128
            ? db.prepare(`
                SELECT id, password_salt, password_hash, email_verified, email_required_verification
                FROM users WHERE username = ?
            `).get(username)
            : null;

        if (user) {
            const salt = Buffer.from(user.password_salt, 'hex');
            const storedHash = Buffer.from(user.password_hash, 'hex');
            const candidateHash = await scrypt(password, salt, storedHash.length);
            if (
                crypto.timingSafeEqual(candidateHash, storedHash) &&
                user.email_required_verification &&
                !user.email_verified
            ) {
                const pending = db.prepare(`
                    SELECT email FROM email_verifications WHERE user_id = ?
                `).get(user.id);
                if (pending) {
                    try {
                        const token = createEmailVerification(user.id, pending.email);
                        await sendVerificationEmail(pending.email, token);
                    } catch (error) {
                        console.error('Verification email resend failed:', error.message);
                    }
                }
            }
        } else if (typeof password === 'string' && password.length <= 128) {
            await scrypt(password, Buffer.alloc(16), 64);
        }

        return res.json({
            message: 'If that account needs verification, a new verification email has been sent.',
        });
    });

    app.post('/api/auth/email', requireSameOrigin, authRateLimit, async (req, res) => {
        const user = findSessionUser(req);
        if (!user) return res.status(401).json({ error: 'Sign in before adding a recovery email.' });

        const email = normalizeEmail(req.body?.email);
        if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });

        const account = getAccountInfo(user.id);
        if (account.emailVerified && account.email === email && !account.pendingEmail) {
            return res.json({ user: account, message: 'That email is already verified.' });
        }
        const existingAccount = db.prepare(`
            SELECT id FROM users WHERE email = ? AND id != ?
        `).get(email, user.id);
        const existingRequest = db.prepare(`
            SELECT user_id FROM email_verifications WHERE email = ? AND user_id != ?
        `).get(email, user.id);
        if (existingAccount || existingRequest) {
            return res.status(409).json({ error: 'That email is already in use.' });
        }

        let token;
        try {
            createEmailLink(appUrl, 'verify-email', 'configuration-check');
            token = createEmailVerification(user.id, email);
        } catch (error) {
            if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
                return res.status(409).json({ error: 'That email is already in use.' });
            }
            return res.status(503).json({ error: error.message });
        }
        try {
            await sendVerificationEmail(email, token);
        } catch (error) {
            db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(user.id);
            return res.status(503).json({ error: error.message });
        }
        return res.json({
            user: getAccountInfo(user.id),
            message: 'Verification email sent. Open its link to confirm the address.',
        });
    });

    app.post('/api/auth/verify-email', requireSameOrigin, (req, res) => {
        const token = req.body?.token;
        if (typeof token !== 'string' || token.length > 128) {
            return res.status(400).json({ error: 'Invalid or expired verification link.' });
        }
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const verification = db.prepare(`
            SELECT user_id, email, expires_at
            FROM email_verifications
            WHERE token_hash = ?
        `).get(tokenHash);
        if (!verification || verification.expires_at <= Date.now()) {
            if (verification) {
                db.prepare('DELETE FROM email_verifications WHERE token_hash = ?').run(tokenHash);
            }
            return res.status(400).json({ error: 'Invalid or expired verification link.' });
        }

        try {
            const verifyEmail = db.transaction(() => {
                db.prepare(`
                    UPDATE users
                    SET email = ?, email_verified = 1, email_required_verification = 0
                    WHERE id = ?
                `).run(verification.email, verification.user_id);
                db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(verification.user_id);
            });
            verifyEmail();
        } catch (error) {
            if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
                return res.status(409).json({ error: 'That email has already been linked to another account.' });
            }
            throw error;
        }

        return res.json({ user: getAccountInfo(verification.user_id) });
    });

    app.post('/api/auth/forgot-password', requireSameOrigin, authRateLimit, async (req, res) => {
        const email = normalizeEmail(req.body?.email);
        if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
        try {
            createEmailLink(appUrl, 'reset-password', 'configuration-check');
            if (sendEmail === sendConfiguredEmail && (
                !process.env.SMTP_HOST || !process.env.SMTP_PORT || !process.env.SMTP_USER ||
                !process.env.SMTP_PASS || !process.env.SMTP_FROM
            )) {
                throw new Error('Email delivery is not configured on this server.');
            }
        } catch (error) {
            return res.status(503).json({ error: error.message });
        }

        const user = db.prepare(`
            SELECT id FROM users WHERE email = ? AND email_verified = 1
        `).get(email);
        if (user) {
            db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(user.id);
            const { token, hash } = createToken();
            db.prepare(`
                INSERT INTO password_reset_tokens (token_hash, user_id, expires_at)
                VALUES (?, ?, ?)
            `).run(hash, user.id, Date.now() + PASSWORD_RESET_MS);
            const link = createEmailLink(appUrl, 'reset-password', token);
            try {
                await sendEmail({
                    to: email,
                    subject: 'Reset your LCL password',
                    text: `Reset your LCL password within 30 minutes by opening this link:\n\n${link}\n\nIf you did not request this, you can ignore this email.`,
                });
            } catch (error) {
                db.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').run(hash);
                console.error('Password reset email delivery failed:', error.message);
            }
        }
        return res.json({
            message: 'If a verified account uses that email, a recovery link has been sent.',
        });
    });

    app.post('/api/auth/reset-password', requireSameOrigin, async (req, res) => {
        const token = req.body?.token;
        const password = req.body?.password;
        if (typeof token !== 'string' || token.length > 128) {
            return res.status(400).json({ error: 'Invalid or expired recovery link.' });
        }
        if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
            return res.status(400).json({ error: 'Password must be 8–128 characters.' });
        }

        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const reset = db.prepare(`
            SELECT user_id, expires_at FROM password_reset_tokens WHERE token_hash = ?
        `).get(tokenHash);
        if (!reset || reset.expires_at <= Date.now()) {
            if (reset) db.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').run(tokenHash);
            return res.status(400).json({ error: 'Invalid or expired recovery link.' });
        }

        const salt = crypto.randomBytes(16);
        const passwordHash = await scrypt(password, salt, 64);
        const resetPassword = db.transaction(() => {
            db.prepare(`
                UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?
            `).run(salt.toString('hex'), passwordHash.toString('hex'), reset.user_id);
            db.prepare('DELETE FROM sessions WHERE user_id = ?').run(reset.user_id);
            db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(reset.user_id);
        });
        resetPassword();
        return res.json({ success: true });
    });

    app.get('/api/auth/me', (req, res) => {
        const user = findSessionUser(req);
        if (!user) return res.status(401).json({ error: 'Not signed in.' });
        return res.json({ user: getAccountInfo(user.id) });
    });

    app.post('/api/auth/logout', requireSameOrigin, (req, res) => {
        const token = getSessionToken(req);
        if (token) {
            const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
            db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
        }
        setSessionCookie(res, '', 0);
        return res.json({ success: true });
    });

    app.use('/api', (req, res) => res.status(404).json({ error: 'Account endpoint not found.' }));
    app.get('/', (req, res) => res.sendFile(path.join(ROOT, 'index.html')));
    app.get('/list_icon.png', (req, res) => res.sendFile(path.join(ROOT, 'list_icon.png')));
    for (const directory of ['assets', 'css', 'data', 'js']) {
        app.use(`/${directory}`, express.static(path.join(ROOT, directory)));
    }
    app.use((req, res) => res.status(404).type('text').send('Not found.'));
    app.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
            return res.status(400).json({ error: 'Request body must be valid JSON.' });
        }
        console.error(error);
        return res.status(500).json({ error: 'The account service encountered an internal error.' });
    });

    return { app, close: () => db.close() };
}

if (require.main === module) {
    const { app } = createApp();
    const port = Number(process.env.PORT) || 3000;
    app.listen(port, '0.0.0.0', () => {
        console.log(`LCL is listening on port ${port}.`);
    });
}

module.exports = { createApp };
