const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { once } = require('node:events');
const Database = require('better-sqlite3');
const { test } = require('node:test');
const { createApp } = require('../server.js');

const scrypt = promisify(crypto.scrypt);

async function startTestServer(t, options = {}) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lcl-auth-'));
    const emails = [];
    const { app, close } = createApp({
        databasePath: path.join(directory, 'accounts.sqlite'),
        appUrl: 'http://localhost:3000',
        secureCookies: false,
        sendEmail: async (message) => emails.push(message),
        ...options,
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
        await new Promise((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
        });
        close();
        fs.rmSync(directory, { recursive: true, force: true });
    });
    return {
        databasePath: path.join(directory, 'accounts.sqlite'),
        emails,
        origin: `http://127.0.0.1:${server.address().port}`,
    };
}

function tokenFromEmail(email, route) {
    const match = email.text.match(new RegExp(`#/${route}\\?token=([A-Za-z0-9_-]+)`));
    assert.ok(match, `Expected ${route} link in email`);
    return match[1];
}

async function postJson(origin, route, body, headers = {}) {
    return fetch(`${origin}${route}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Origin: origin,
            ...headers,
        },
        body: JSON.stringify(body),
    });
}

test('registers, verifies email, resets password, and signs out', async (t) => {
    const { origin, emails } = await startTestServer(t);

    const home = await fetch(origin);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /auth-modal/);

    const register = await postJson(origin, '/api/auth/register', {
        username: 'ChallengeUser',
        email: 'Player@example.com',
        password: 'safe-password-123',
    });
    assert.equal(register.status, 202);
    assert.match((await register.json()).message, /Verify your address/);
    assert.equal(register.headers.get('set-cookie'), null);

    const prematureLogin = await postJson(origin, '/api/auth/login', {
        username: 'ChallengeUser',
        password: 'safe-password-123',
    });
    assert.equal(prematureLogin.status, 403);

    const resend = await postJson(origin, '/api/auth/resend-verification', {
        username: 'ChallengeUser',
        password: 'safe-password-123',
    });
    assert.equal(resend.status, 200);
    assert.equal(emails.length, 2);

    const verify = await postJson(
        origin,
        '/api/auth/verify-email',
        { token: tokenFromEmail(emails[1], 'verify-email') },
    );
    assert.equal(verify.status, 200);
    assert.deepEqual((await verify.json()).user, {
        username: 'ChallengeUser',
        email: 'player@example.com',
        emailVerified: true,
        pendingEmail: null,
    });

    const wrongPassword = await postJson(origin, '/api/auth/login', {
        username: 'ChallengeUser',
        password: 'wrong-password',
    });
    assert.equal(wrongPassword.status, 401);

    const initialLogin = await postJson(origin, '/api/auth/login', {
        username: 'ChallengeUser',
        password: 'safe-password-123',
    });
    assert.equal(initialLogin.status, 200);
    const cookie = initialLogin.headers.get('set-cookie').split(';')[0];
    assert.match(initialLogin.headers.get('set-cookie'), /HttpOnly/);
    assert.match(initialLogin.headers.get('set-cookie'), /SameSite=Lax/);
    const currentUser = await fetch(`${origin}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.equal(currentUser.status, 200);
    assert.equal((await currentUser.json()).user.emailVerified, true);

    const duplicate = await postJson(origin, '/api/auth/register', {
        username: 'challengeuser',
        email: 'other@example.com',
        password: 'safe-password-123',
    });
    assert.equal(duplicate.status, 409);

    const changeEmail = await postJson(
        origin,
        '/api/auth/email',
        { email: 'new@example.com' },
        { Cookie: cookie },
    );
    assert.equal(changeEmail.status, 200);
    assert.equal((await changeEmail.json()).user.email, 'player@example.com');
    assert.equal(emails.length, 3);

    const verifyNewEmail = await postJson(
        origin,
        '/api/auth/verify-email',
        { token: tokenFromEmail(emails[2], 'verify-email') },
    );
    assert.equal(verifyNewEmail.status, 200);
    assert.equal((await verifyNewEmail.json()).user.email, 'new@example.com');

    const forgot = await postJson(origin, '/api/auth/forgot-password', {
        email: 'NEW@example.com',
    });
    assert.equal(forgot.status, 200);
    assert.match((await forgot.json()).message, /If a verified account/);
    const reset = await postJson(origin, '/api/auth/reset-password', {
        token: tokenFromEmail(emails[3], 'reset-password'),
        password: 'new-safe-password-456',
    });
    assert.equal(reset.status, 200);
    assert.equal((await fetch(`${origin}/api/auth/me`, { headers: { Cookie: cookie } })).status, 401);

    const login = await postJson(origin, '/api/auth/login', {
        username: 'ChallengeUser',
        password: 'new-safe-password-456',
    });
    assert.equal(login.status, 200);
    const newCookie = login.headers.get('set-cookie').split(';')[0];
    const logout = await postJson(
        origin,
        '/api/auth/logout',
        {},
        { Cookie: newCookie },
    );
    assert.equal(logout.status, 200);
    assert.equal((await fetch(`${origin}/api/auth/me`, { headers: { Cookie: newCookie } })).status, 401);
});

test('migrates existing accounts so signed-in users can add recovery email', async (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lcl-auth-migration-'));
    const databasePath = path.join(directory, 'accounts.sqlite');
    const db = new Database(databasePath);
    db.exec(`
        CREATE TABLE users (
            id INTEGER PRIMARY KEY,
            username TEXT NOT NULL COLLATE NOCASE UNIQUE,
            password_salt TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
    `);
    const salt = crypto.randomBytes(16);
    const hash = await scrypt('existing-password-123', salt, 64);
    db.prepare(`
        INSERT INTO users (username, password_salt, password_hash, created_at)
        VALUES (?, ?, ?, ?)
    `).run('ExistingUser', salt.toString('hex'), hash.toString('hex'), Date.now());
    db.close();

    const emails = [];
    const { app, close } = createApp({
        databasePath,
        appUrl: 'http://localhost:3000',
        secureCookies: false,
        sendEmail: async (message) => emails.push(message),
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => {
        await new Promise((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
        });
        close();
        fs.rmSync(directory, { recursive: true, force: true });
    });

    const login = await postJson(origin, '/api/auth/login', {
        username: 'ExistingUser',
        password: 'existing-password-123',
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await login.json()).user.emailVerified, false);

    const addEmail = await postJson(
        origin,
        '/api/auth/email',
        { email: 'existing@example.com' },
        { Cookie: cookie },
    );
    assert.equal(addEmail.status, 200);
    assert.equal((await addEmail.json()).user.pendingEmail, 'existing@example.com');

    const verify = await postJson(origin, '/api/auth/verify-email', {
        token: tokenFromEmail(emails[0], 'verify-email'),
    });
    assert.equal(verify.status, 200);
    assert.equal((await verify.json()).user.emailVerified, true);
});
