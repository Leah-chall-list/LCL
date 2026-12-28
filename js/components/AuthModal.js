export default {
    props: {
        open: Boolean,
        user: Object,
        serviceError: String,
        dark: Boolean,
    },
    template: `
        <div
            v-if="open"
            class="auth-overlay"
            :class="{ dark }"
            @click.self="$emit('close')"
        >
            <section
                class="auth-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="auth-title"
            >
                <div class="auth-heading">
                    <h2 id="auth-title">{{ title }}</h2>
                    <button class="auth-close" type="button" aria-label="Close" @click="$emit('close')">×</button>
                </div>
                <template v-if="user">
                    <p class="auth-signed-in">Signed in as <strong>{{ user.username }}</strong></p>
                    <p v-if="user.emailVerified" class="auth-email-status">
                        Verified recovery email: <strong>{{ user.email }}</strong>
                    </p>
                    <p v-else-if="user.pendingEmail" class="auth-email-status">
                        Verification pending for <strong>{{ user.pendingEmail }}</strong>
                    </p>
                    <p v-else class="auth-email-status">No recovery email is set.</p>
                    <p v-if="user.emailVerified && user.pendingEmail" class="auth-hint">
                        Current recovery email remains {{ user.email }} until the new address is verified.
                    </p>
                    <form class="auth-form" @submit.prevent="updateEmail">
                        <label>
                            Recovery email
                            <input
                                v-model="email"
                                type="email"
                                name="email"
                                autocomplete="email"
                                maxlength="254"
                                required
                            >
                        </label>
                        <p v-if="message" class="auth-error" role="alert">{{ message }}</p>
                        <p v-if="success" class="auth-success" role="status">{{ success }}</p>
                        <button class="auth-primary" type="submit" :disabled="loading">
                            {{ loading ? 'Please wait…' : emailActionLabel }}
                        </button>
                    </form>
                    <button
                        class="auth-switch auth-profile-link"
                        type="button"
                        @click="goToProfile"
                    >
                        Go to profile
                    </button>
                    <button
                        class="auth-switch"
                        type="button"
                        :disabled="loading"
                        @click="logout"
                    >
                        {{ loading ? 'Signing out…' : 'Log out' }}
                    </button>
                </template>
                <form v-else-if="mode === 'forgot'" class="auth-form" @submit.prevent="submit">
                    <p>Enter your verified recovery email. If it belongs to an account, we’ll send a reset link.</p>
                    <label>
                        Recovery email
                        <input
                            v-model="email"
                            type="email"
                            name="email"
                            autocomplete="email"
                            maxlength="254"
                            required
                        >
                    </label>
                    <p v-if="message" class="auth-error" role="alert">{{ message }}</p>
                    <p v-if="success" class="auth-success" role="status">{{ success }}</p>
                    <button class="auth-primary" type="submit" :disabled="loading">
                        {{ loading ? 'Please wait…' : 'Send recovery link' }}
                    </button>
                    <button class="auth-switch" type="button" :disabled="loading" @click="setMode('login')">
                        Back to login
                    </button>
                </form>
                <form v-else class="auth-form" @submit.prevent="submit">
                    <label>
                        Name
                        <input
                            v-model="username"
                            type="text"
                            name="username"
                            autocomplete="username"
                            minlength="3"
                            maxlength="24"
                            pattern="[A-Za-z0-9_]+"
                            required
                        >
                    </label>
                    <p class="auth-hint">Use 3–24 letters, numbers, or underscores.</p>
                    <p class="auth-hint">Use the same name as your submitted records to match your profile.</p>
                    <label v-if="mode === 'register'">
                        Recovery email
                        <input
                            v-model="email"
                            type="email"
                            name="email"
                            autocomplete="email"
                            maxlength="254"
                            required
                        >
                    </label>
                    <label>
                        Password
                        <input
                            v-model="password"
                            type="password"
                            name="password"
                            :autocomplete="mode === 'register' ? 'new-password' : 'current-password'"
                            minlength="8"
                            maxlength="128"
                            required
                        >
                    </label>
                    <p class="auth-hint">At least 8 characters.</p>
                    <p v-if="message" class="auth-error" role="alert">{{ message }}</p>
                    <p v-if="success" class="auth-success" role="status">{{ success }}</p>
                    <button class="auth-primary" type="submit" :disabled="loading">
                        {{ loading ? 'Please wait…' : primaryActionLabel }}
                    </button>
                    <button
                        v-if="mode === 'login'"
                        class="auth-switch"
                        type="button"
                        :disabled="loading"
                        @click="setMode('forgot')"
                    >
                        Forgot password?
                    </button>
                    <button
                        v-if="verificationPending"
                        class="auth-switch"
                        type="button"
                        :disabled="loading"
                        @click="setMode('resend')"
                    >
                        Resend verification email
                    </button>
                    <button
                        class="auth-switch"
                        type="button"
                        :disabled="loading"
                        @click="toggleMode"
                    >
                        {{ mode === 'register' ? 'Already have an account? Login' : (mode === 'resend' ? 'Back to login' : 'Need an account? Create one') }}
                    </button>
                </form>
            </section>
        </div>
    `,
    data: () => ({
        mode: 'login',
        username: '',
        email: '',
        password: '',
        loading: false,
        error: '',
        success: '',
    }),
    computed: {
        title() {
            if (this.user) return 'Your account';
            if (this.mode === 'register') return 'Create account';
            if (this.mode === 'forgot') return 'Recover account';
            if (this.mode === 'resend') return 'Resend verification';
            return 'Login';
        },
        message() {
            return this.error || this.serviceError;
        },
        emailActionLabel() {
            const pendingAddress = this.user?.pendingEmail?.toLowerCase();
            if (pendingAddress && this.email.trim().toLowerCase() === pendingAddress) {
                return 'Resend verification email';
            }
            return this.user?.emailVerified ? 'Change recovery email' : 'Send verification email';
        },
        verificationPending() {
            return this.mode === 'login' && this.error.toLowerCase().includes('verify your email');
        },
        primaryActionLabel() {
            if (this.mode === 'register') return 'Create account';
            if (this.mode === 'resend') return 'Resend verification';
            return 'Login';
        },
    },
    watch: {
        open(value) {
            if (value) {
                this.error = '';
                this.success = '';
                this.password = '';
                this.email = this.user?.pendingEmail || '';
            }
        },
    },
    methods: {
        setMode(mode) {
            this.mode = mode;
            this.error = '';
            this.success = '';
            this.password = '';
        },
        toggleMode() {
            this.setMode(this.mode === 'login' ? 'register' : 'login');
        },
        goToProfile() {
            this.$router.push({
                path: '/leaderboard',
                query: { user: this.user.username },
            });
            this.$emit('close');
        },
        async submit() {
            this.loading = true;
            this.error = '';
            this.success = '';
            this.$emit('clear-error');

            try {
                if (this.mode === 'forgot') {
                    const result = await this.request('/api/auth/forgot-password', { email: this.email });
                    this.success = result.message;
                    return;
                }

                const credentials = {
                    username: this.username,
                    password: this.password,
                };
                if (this.mode === 'register') {
                    credentials.email = this.email;
                    const result = await this.request('/api/auth/register', credentials);
                    this.mode = 'login';
                    this.password = '';
                    this.success = result.message;
                    return;
                }
                if (this.mode === 'resend') {
                    const result = await this.request('/api/auth/resend-verification', credentials);
                    this.password = '';
                    this.success = result.message;
                    return;
                }
                const result = await this.request('/api/auth/login', credentials);
                this.$emit('authenticated', result.user);
                this.password = '';
                this.$emit('close');
            } catch (error) {
                this.error = error.message;
            } finally {
                this.loading = false;
            }
        },
        async updateEmail() {
            this.loading = true;
            this.error = '';
            this.success = '';
            try {
                const result = await this.request('/api/auth/email', { email: this.email });
                this.$emit('account-updated', result.user);
                this.email = result.user.pendingEmail || '';
                this.success = result.message;
            } catch (error) {
                this.error = error.message;
            } finally {
                this.loading = false;
            }
        },
        async logout() {
            this.loading = true;
            this.error = '';
            try {
                await this.request('/api/auth/logout', undefined, 'POST');
                this.$emit('signed-out');
                this.$emit('close');
            } catch (error) {
                this.error = error.message;
            } finally {
                this.loading = false;
            }
        },
        async request(path, body, method = 'POST') {
            let response;
            try {
                response = await fetch(path, {
                    method,
                    headers: body ? { 'Content-Type': 'application/json' } : {},
                    body: body ? JSON.stringify(body) : undefined,
                });
            } catch {
                throw new Error('Could not connect to the account service. Start the site with npm start.');
            }

            let result;
            try {
                result = await response.json();
            } catch {
                throw new Error('The account service returned an invalid response. Start the site with npm start.');
            }
            if (!response.ok) {
                throw new Error(result.error || 'The account request failed.');
            }
            return result;
        },
    },
};
